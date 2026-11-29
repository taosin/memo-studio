package models

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"fmt"
	"path/filepath"
	"sync/atomic"
	"testing"

	"github.com/mattn/go-sqlite3"
	"memo-studio/backend/database"
)

var testDriverSequence atomic.Int64

type countingDriver struct{ queries *atomic.Int64 }

func (d countingDriver) Open(name string) (driver.Conn, error) {
	c, err := (&sqlite3.SQLiteDriver{}).Open(name)
	if err != nil {
		return nil, err
	}
	return countingConnection{Conn: c, queries: d.queries}, nil
}

type countingConnection struct {
	driver.Conn
	queries *atomic.Int64
}

func (c countingConnection) QueryContext(ctx context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	c.queries.Add(1)
	return c.Conn.(driver.QueryerContext).QueryContext(ctx, query, args)
}
func (c countingConnection) ExecContext(ctx context.Context, query string, args []driver.NamedValue) (driver.Result, error) {
	return c.Conn.(driver.ExecerContext).ExecContext(ctx, query, args)
}

func hydrateFixture(tb testing.TB, count int, countQueries bool) (int, int, *atomic.Int64) {
	tb.Helper()
	dbPath := filepath.Join(tb.TempDir(), "notes.db")
	tb.Setenv("MEMO_DB_PATH", dbPath)
	tb.Setenv("MEMO_ADMIN_PASSWORD", "TestPassword123!")
	if err := database.Init(); err != nil {
		tb.Fatal(err)
	}
	queries := &atomic.Int64{}
	if countQueries {
		if err := database.DB.Close(); err != nil {
			tb.Fatal(err)
		}
		name := fmt.Sprintf("hydrate-count-%d", testDriverSequence.Add(1))
		sql.Register(name, countingDriver{queries: queries})
		var err error
		database.DB, err = sql.Open(name, dbPath)
		if err != nil {
			tb.Fatal(err)
		}
	}
	db := database.DB
	tb.Cleanup(func() { db.Close() })
	var owner int
	if err := db.QueryRow("SELECT id FROM users WHERE username='admin'").Scan(&owner); err != nil {
		tb.Fatal(err)
	}
	tx, err := db.Begin()
	if err != nil {
		tb.Fatal(err)
	}
	defer tx.Rollback()
	for _, statement := range []string{
		"INSERT INTO tags (id,user_id,name,color) VALUES (1,?, 'own-tag','#123456')",
		"INSERT INTO resources (id,user_id,filename,storage_path,mime_type,size,sha256) VALUES (1,?,'memo.txt','memo.txt','text/plain',17,'abc')",
		"INSERT INTO notebooks (id,user_id,name,color) VALUES (1,?,'own-notebook','#654321')",
	} {
		if _, err := tx.Exec(statement, owner); err != nil {
			tb.Fatal(err)
		}
	}
	for i := 1; i <= count; i++ {
		if _, err := tx.Exec("INSERT INTO notes (id,user_id,title,content) VALUES (?,?,'title','body')", i, owner); err != nil {
			tb.Fatal(err)
		}
		for _, table := range []struct{ name, column string }{{"note_tags", "tag_id"}, {"note_resources", "resource_id"}, {"note_notebooks", "notebook_id"}} {
			if _, err := tx.Exec("INSERT INTO "+table.name+" (note_id,"+table.column+") VALUES (?,1)", i); err != nil {
				tb.Fatal(err)
			}
		}
	}
	if err := tx.Commit(); err != nil {
		tb.Fatal(err)
	}
	queries.Store(0)
	return owner, 1, queries
}

func TestHydrationKeepsLargeMetadataAndBoundsQueries(t *testing.T) {
	owner, notebook, queries := hydrateFixture(t, 2000, true)
	for _, tc := range []struct {
		name             string
		want, maxQueries int
		load             func() ([]Note, error)
	}{
		{"list", 50, 10, func() ([]Note, error) { return ListMemos(MemoQuery{Limit: 50, UserID: &owner}) }},
		{"export", 2000, 30, func() ([]Note, error) { return ListNotesForExport(owner, 2000) }},
		{"notebook", 50, 10, func() ([]Note, error) { return ListNotesByNotebookID(notebook, owner, 50, 0) }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			queries.Store(0)
			notes, err := tc.load()
			if err != nil {
				t.Fatal(err)
			}
			if len(notes) != tc.want {
				t.Fatalf("notes=%d want=%d", len(notes), tc.want)
			}
			for _, note := range notes {
				if note.UserID == nil || *note.UserID != owner || len(note.Tags) != 1 || note.Tags[0].Name != "own-tag" || len(note.Resources) != 1 || note.Resources[0].Filename != "memo.txt" || note.Resources[0].Size != 17 || note.Resources[0].URL != "/api/resources/1/content" || len(note.NotebookIDs) != 1 || note.NotebookIDs[0] != notebook {
					t.Fatalf("lost metadata: %+v", note)
				}
			}
			if got := queries.Load(); got > int64(tc.maxQueries) {
				t.Errorf("queries=%d exceeds batch budget=%d", got, tc.maxQueries)
			}
			t.Logf("%d notes hydrated in %d queries", len(notes), queries.Load())
		})
	}
}

func TestHydrationGroupsDistinctAssociationsAndKeepsEmptyMetadata(t *testing.T) {
	owner, _, _ := hydrateFixture(t, 3, false)
	for _, statement := range []string{
		"INSERT INTO tags (id,user_id,name,color) VALUES (2,?,'second-tag','#abcdef')",
		"INSERT INTO resources (id,user_id,filename,storage_path,mime_type,size,sha256) VALUES (2,?,'second.txt','second.txt','text/plain',31,'second')",
		"INSERT INTO notebooks (id,user_id,name) VALUES (2,?,'second-notebook')",
	} {
		if _, err := database.DB.Exec(statement, owner); err != nil {
			t.Fatal(err)
		}
	}
	for _, table := range []struct{ name, column string }{{"note_tags", "tag_id"}, {"note_resources", "resource_id"}, {"note_notebooks", "notebook_id"}} {
		if _, err := database.DB.Exec("DELETE FROM " + table.name + " WHERE note_id IN (2,3)"); err != nil {
			t.Fatal(err)
		}
		if _, err := database.DB.Exec("INSERT INTO " + table.name + " (note_id," + table.column + ") VALUES (2,2)"); err != nil {
			t.Fatal(err)
		}
	}
	for _, load := range []func() ([]Note, error){
		func() ([]Note, error) { return ListMemos(MemoQuery{UserID: &owner}) },
		func() ([]Note, error) { return ListNotesForExport(owner, 2000) },
	} {
		notes, err := load()
		if err != nil {
			t.Fatal(err)
		}
		if len(notes) != 3 {
			t.Fatalf("notes=%d want=3", len(notes))
		}
		for _, note := range notes {
			if note.ID == 3 {
				if len(note.Tags) != 0 || len(note.Resources) != 0 || len(note.NotebookIDs) != 0 {
					t.Errorf("empty note inherited associations: %+v", note)
				}
				continue
			}
			if len(note.Tags) != 1 || note.Tags[0].ID != note.ID || len(note.Resources) != 1 || note.Resources[0].ID != note.ID || len(note.NotebookIDs) != 1 || note.NotebookIDs[0] != note.ID {
				t.Errorf("associations assigned to wrong note: %+v", note)
			}
		}
	}
}

func TestHydrationSkipsForeignMetadataAndHandlesEmptyLists(t *testing.T) {
	owner, notebook, _ := hydrateFixture(t, 1, false)
	other, err := CreateUser("foreign-owner", "Password123!", "")
	if err != nil {
		t.Fatal(err)
	}
	for _, statement := range []string{
		"INSERT INTO tags (id,user_id,name,color) VALUES (2,?,'foreign-tag','#000000')",
		"INSERT INTO resources (id,user_id,filename,storage_path,mime_type,size,sha256) VALUES (2,?,'foreign.txt','foreign.txt','text/plain',1,'foreign')",
		"INSERT INTO notebooks (id,user_id,name) VALUES (2,?,'foreign-notebook')",
	} {
		if _, err := database.DB.Exec(statement, other.ID); err != nil {
			t.Fatal(err)
		}
	}
	for _, statement := range []string{
		"INSERT INTO note_tags (note_id,tag_id) VALUES (1,2)",
		"INSERT INTO note_resources (note_id,resource_id) VALUES (1,2)",
		"INSERT INTO note_notebooks (note_id,notebook_id) VALUES (1,2)",
	} {
		if _, err := database.DB.Exec(statement); err != nil {
			t.Fatal(err)
		}
	}
	for _, load := range []func() ([]Note, error){
		func() ([]Note, error) { return ListMemos(MemoQuery{UserID: &owner}) },
		func() ([]Note, error) { return ListNotesForExport(owner, 2000) },
		func() ([]Note, error) { return ListNotesByNotebookID(notebook, owner, 50, 0) },
	} {
		notes, err := load()
		if err != nil {
			t.Fatal(err)
		}
		if len(notes) != 1 || len(notes[0].Tags) != 1 || notes[0].Tags[0].ID != 1 || len(notes[0].Resources) != 1 || notes[0].Resources[0].ID != 1 || len(notes[0].NotebookIDs) != 1 || notes[0].NotebookIDs[0] != 1 {
			t.Errorf("foreign metadata included: %+v", notes)
		}
	}
	for _, load := range []func() ([]Note, error){
		func() ([]Note, error) { return ListMemos(MemoQuery{UserID: &other.ID}) },
		func() ([]Note, error) { return ListNotesForExport(other.ID, 2000) },
	} {
		notes, err := load()
		if err != nil || len(notes) != 0 {
			t.Errorf("empty list=%+v err=%v", notes, err)
		}
	}
}

func BenchmarkMemoMetadata(b *testing.B) {
	for _, size := range []int{50, 2000} {
		b.Run(fmt.Sprintf("%d", size), func(b *testing.B) {
			owner, _, _ := hydrateFixture(b, size, false)
			b.ReportAllocs()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				var notes []Note
				var err error
				if size == 50 {
					notes, err = ListMemos(MemoQuery{Limit: 50, UserID: &owner})
				} else {
					notes, err = ListNotesForExport(owner, 2000)
				}
				if err != nil || len(notes) != size {
					b.Fatalf("notes=%d err=%v", len(notes), err)
				}
			}
		})
	}
}
