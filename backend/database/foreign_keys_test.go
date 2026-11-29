package database_test

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"testing"

	"memo-studio/backend/database"
	"memo-studio/backend/models"
)

func setupForeignKeyDatabase(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("MEMO_DB_PATH", filepath.Join(dir, "isolated.db"))
	t.Setenv("MEMO_ADMIN_PASSWORD", "TempOnlyPassword123!")
	if err := database.Init(); err != nil {
		t.Fatal(err)
	}
	db := database.DB
	t.Cleanup(func() { db.Close() })
	return dir
}

func holdDatabaseConnection(t *testing.T) *sql.Conn {
	t.Helper()
	conn, err := database.DB.Conn(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	return conn
}

func TestAllPooledConnectionsEnableForeignKeys(t *testing.T) {
	setupForeignKeyDatabase(t)
	for i := 0; i < 3; i++ {
		conn := holdDatabaseConnection(t)
		var enabled int
		if err := conn.QueryRowContext(context.Background(), "PRAGMA foreign_keys").Scan(&enabled); err != nil {
			t.Fatal(err)
		}
		if enabled != 1 {
			t.Errorf("connection %d: foreign_keys=%d want=1", i+1, enabled)
		}
		if _, err := conn.ExecContext(context.Background(), "INSERT INTO note_resources(note_id,resource_id) VALUES (999999,999999)"); err == nil {
			t.Errorf("connection %d accepted orphan association", i+1)
		}
	}
}

func TestPooledConnectionCascadesAndResourceCleanup(t *testing.T) {
	for _, deletion := range []string{"note", "notebook", "resource", "user"} {
		t.Run(deletion, func(t *testing.T) {
			storage := setupForeignKeyDatabase(t)
			user, err := models.CreateUser("cascade-user", "TempOnlyPassword123!", "")
			if err != nil {
				t.Fatal(err)
			}
			tag, err := models.CreateTagIfNotExists("cascade-tag", user.ID)
			if err != nil {
				t.Fatal(err)
			}
			resource, err := models.CreateResource(&user.ID, "attachment.txt", "attachment.txt", "text/plain", 7, "")
			if err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(storage, resource.StoragePath), []byte("content"), 0600); err != nil {
				t.Fatal(err)
			}
			notebook, err := models.CreateNotebook(user.ID, "cascade-notebook", "", 0)
			if err != nil {
				t.Fatal(err)
			}
			note, err := models.CreateNote("title", "body", []int{tag.ID}, false, "markdown", []int{resource.ID}, &user.ID, []int{notebook.ID})
			if err != nil {
				t.Fatal(err)
			}
			// Keep the initialized connection busy so the mutation must open another.
			holdDatabaseConnection(t)
			assertCount := func(query string, want int) {
				t.Helper()
				var got int
				if err := database.DB.QueryRow(query).Scan(&got); err != nil {
					t.Fatal(err)
				}
				if got != want {
					t.Errorf("%s = %d want=%d", query, got, want)
				}
			}
			switch deletion {
			case "note":
				if err := models.DeleteNote(note.ID); err != nil {
					t.Fatal(err)
				}
				assertCount("SELECT COUNT(*) FROM note_resources", 0)
				assertCount("SELECT COUNT(*) FROM note_tags", 0)
				assertCount("SELECT COUNT(*) FROM note_notebooks", 0)
				if err := models.DeleteResource(resource.ID, user.ID, storage); err != nil {
					t.Errorf("attachment remains blocked after deleting its note: %v", err)
				}
				if _, err := os.Stat(filepath.Join(storage, resource.StoragePath)); !os.IsNotExist(err) {
					t.Errorf("attachment file remains after cleanup: %v", err)
				}
			case "notebook":
				if err := models.DeleteNotebook(notebook.ID, user.ID); err != nil {
					t.Fatal(err)
				}
				assertCount("SELECT COUNT(*) FROM note_notebooks", 0)
				assertCount("SELECT COUNT(*) FROM notes", 1)
			case "resource":
				// Test the schema's cascade independently of the API's in-use guard.
				if _, err := database.DB.Exec("DELETE FROM resources WHERE id = ?", resource.ID); err != nil {
					t.Fatal(err)
				}
				assertCount("SELECT COUNT(*) FROM note_resources", 0)
				assertCount("SELECT COUNT(*) FROM notes", 1)
			case "user":
				if err := models.AdminDeleteUser(user.ID); err != nil {
					t.Fatal(err)
				}
				assertCount("SELECT COUNT(*) FROM notebooks", 0)
				assertCount("SELECT COUNT(*) FROM note_notebooks", 0)
				assertCount("SELECT COUNT(*) FROM tags WHERE user_id IS NULL", 1)
				assertCount("SELECT COUNT(*) FROM resources WHERE user_id IS NULL", 1)
			}
		})
	}
}
