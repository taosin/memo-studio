package handlers_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"memo-studio/backend/database"
	"memo-studio/backend/handlers"
	"memo-studio/backend/middleware"
	"memo-studio/backend/models"

	"github.com/gin-gonic/gin"
)

func setupTransfer(t *testing.T) (*gin.Engine, int, string) {
	t.Helper()
	r, userID, _ := setup(t)
	db := database.DB
	t.Cleanup(func() { db.Close() })
	api := r.Group("/api", middleware.AuthMiddleware())
	api.GET("/export", handlers.ExportNotes)
	api.POST("/import", handlers.ImportNotes)
	return r, userID, authHeader(t, userID, "admin", true)
}

func TestExportHonorsLimitAndOwnership(t *testing.T) {
	r, userID, auth := setupTransfer(t)
	other, err := models.CreateUser("other", "OtherPass123!", "")
	if err != nil {
		t.Fatal(err)
	}
	tx, err := database.DB.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	for i := 0; i < 2005; i++ {
		if _, err := tx.Exec(`INSERT INTO notes (user_id, title, content) VALUES (?, ?, '正文')`, userID, fmt.Sprintf("我的笔记 %d", i)); err != nil {
			t.Fatal(err)
		}
	}
	for _, owner := range []any{other.ID, nil} {
		if _, err := tx.Exec(`INSERT INTO notes (user_id, title, content, pinned) VALUES (?, '不可导出', '私密', 1)`, owner); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		query string
		want  int
	}{{"", 500}, {"?limit=347", 347}, {"?limit=2000", 2000}, {"?limit=3000", 2000}, {"?limit=-1", 500}} {
		t.Run(tc.query, func(t *testing.T) {
			rr := doJSON(t, r, "GET", "/api/export"+tc.query, auth, nil)
			var result struct {
				Count int           `json:"count"`
				Notes []models.Note `json:"notes"`
			}
			if rr.Code != http.StatusOK || json.Unmarshal(rr.Body.Bytes(), &result) != nil {
				t.Fatalf("export status=%d body=%s", rr.Code, rr.Body.String())
			}
			if result.Count != tc.want || len(result.Notes) != tc.want {
				t.Errorf("export count=%d notes=%d, want %d", result.Count, len(result.Notes), tc.want)
			}
			seen := map[int]bool{}
			for _, note := range result.Notes {
				if note.UserID == nil || *note.UserID != userID || seen[note.ID] {
					t.Fatalf("export leaked or duplicated note: %+v", note)
				}
				seen[note.ID] = true
			}
		})
	}
	rr := doJSON(t, r, "GET", "/api/export?format=markdown&limit=347", auth, nil)
	if rr.Code != http.StatusOK || strings.Count(rr.Body.String(), "\n## ") != 347 || strings.Contains(rr.Body.String(), "不可导出") {
		t.Errorf("markdown export status=%d, note count=%d", rr.Code, strings.Count(rr.Body.String(), "\n## "))
	}
	// The export allowance must not widen the ordinary list endpoint.
	rr = doJSON(t, r, "GET", "/api/memos?limit=500", auth, nil)
	var listed []models.Note
	if rr.Code != http.StatusOK || json.Unmarshal(rr.Body.Bytes(), &listed) != nil || len(listed) > 200 {
		t.Errorf("ordinary list exceeded its cap: status=%d count=%d", rr.Code, len(listed))
	}
}

func TestImportOwnExportPreservesTextAndMetadataWithoutSourceAssociations(t *testing.T) {
	r, sourceID, sourceAuth := setupTransfer(t)
	target, err := models.CreateUser("target", "TargetPass123!", "")
	if err != nil {
		t.Fatal(err)
	}
	tag, err := models.CreateTagIfNotExists("中文标签", sourceID)
	if err != nil {
		t.Fatal(err)
	}
	resource, err := models.CreateResource(&sourceID, "file.txt", "source/file.txt", "text/plain", 4, "")
	if err != nil {
		t.Fatal(err)
	}
	note, err := models.CreateNote("", "  正文\n"+strings.Repeat("中文", 50)+"\n  ", []int{tag.ID}, true, "markdown", []int{resource.ID}, &sourceID)
	if err != nil {
		t.Fatal(err)
	}
	notebook, err := models.CreateNotebook(sourceID, "源分类", "", 0)
	if err != nil {
		t.Fatal(err)
	}
	if err := models.SetNoteNotebooks(note.ID, []int{notebook.ID}); err != nil {
		t.Fatal(err)
	}
	createdAt := time.Date(2024, 1, 2, 3, 4, 5, 123000000, time.UTC)
	updatedAt := createdAt.Add(48 * time.Hour)
	if _, err := database.DB.Exec(`UPDATE notes SET created_at = ?, updated_at = ? WHERE id = ?`, createdAt, updatedAt, note.ID); err != nil {
		t.Fatal(err)
	}
	rr := doJSON(t, r, "GET", "/api/export", sourceAuth, nil)
	if rr.Code != http.StatusOK {
		t.Fatalf("export: %s", rr.Body.String())
	}
	var bundle map[string]any
	if err := json.Unmarshal(rr.Body.Bytes(), &bundle); err != nil {
		t.Fatal(err)
	}
	// Explicit source IDs must also be ignored, even if a third-party export sends them.
	bundle["notes"].([]any)[0].(map[string]any)["resource_ids"] = []int{resource.ID}
	targetAuth := authHeader(t, target.ID, target.Username, false)
	rr = doJSON(t, r, "POST", "/api/import", targetAuth, bundle)
	var result struct {
		Created  int      `json:"created"`
		Failed   int      `json:"failed"`
		Warnings []string `json:"warnings"`
	}
	if rr.Code != http.StatusOK || json.Unmarshal(rr.Body.Bytes(), &result) != nil || result.Created != 1 || result.Failed != 0 {
		t.Fatalf("import status=%d body=%s", rr.Code, rr.Body.String())
	}
	if len(result.Warnings) == 0 {
		t.Error("missing warning about unsupported attachment and notebook restoration")
	}
	rr = doJSON(t, r, "GET", "/api/export", targetAuth, nil)
	var exported struct {
		Notes []models.Note `json:"notes"`
	}
	if err := json.Unmarshal(rr.Body.Bytes(), &exported); err != nil || len(exported.Notes) != 1 {
		t.Fatalf("target export: %s", rr.Body.String())
	}
	got := exported.Notes[0]
	if got.ID == note.ID || got.UserID == nil || *got.UserID != target.ID || got.Title != "" || got.Content != note.Content || !got.Pinned || got.ContentType != "markdown" || !got.CreatedAt.Equal(createdAt) || !got.UpdatedAt.Equal(updatedAt) {
		t.Errorf("round trip changed text/metadata: %+v", got)
	}
	if len(got.Resources) != 0 || len(got.NotebookIDs) != 0 {
		t.Errorf("source associations restored across accounts: %+v", got)
	}
	if len(got.Tags) != 1 || got.Tags[0].Name != "中文标签" || got.Tags[0].ID == tag.ID || got.Tags[0].UserID == nil || *got.Tags[0].UserID != target.ID {
		t.Errorf("tags not recreated for importing user: %+v", got.Tags)
	}
}

func TestImportMixedTagsAndUnicodeTitle(t *testing.T) {
	r, _, auth := setupTransfer(t)
	rr := doJSON(t, r, "POST", "/api/import", auth, map[string]any{"notes": []any{
		map[string]any{"content": strings.Repeat("中", 90), "tags": []any{"中文", map[string]any{"id": 999, "name": "中文"}, "第二个"}},
		map[string]any{"title": "  保留标题  ", "content": "\n保留正文\n"},
		map[string]any{"title": "", "content": " "},
		map[string]any{"content": "unsupported", "content_type": "html"},
	}})
	var result struct {
		Created, Failed, Total int
		Errors                 []struct {
			Index   int    `json:"index"`
			Message string `json:"message"`
		} `json:"errors"`
	}
	if rr.Code != http.StatusOK || json.Unmarshal(rr.Body.Bytes(), &result) != nil || result.Created != 2 || result.Failed != 2 || result.Total != 4 {
		t.Fatalf("import status=%d body=%s", rr.Code, rr.Body.String())
	}
	if len(result.Errors) != 2 || result.Errors[0].Index != 3 || result.Errors[1].Index != 4 || result.Errors[0].Message == "" || result.Errors[1].Message == "" {
		t.Errorf("missing indexed errors: %+v", result.Errors)
	}
	rr = doJSON(t, r, "GET", "/api/export", auth, nil)
	var bundle struct{ Notes []models.Note }
	if err := json.Unmarshal(rr.Body.Bytes(), &bundle); err != nil || len(bundle.Notes) != 2 {
		t.Fatalf("export after import: %s", rr.Body.String())
	}
	for _, note := range bundle.Notes {
		if strings.HasPrefix(note.Content, "中") {
			if !utf8.ValidString(note.Title) || note.Title != strings.Repeat("中", 77)+"..." || len(note.Tags) != 2 {
				t.Errorf("generated title/tags incorrect: %+v", note)
			}
		} else if note.Title != "  保留标题  " || note.Content != "\n保留正文\n" {
			t.Errorf("provided text was trimmed: %+v", note)
		}
	}
}

func TestImportSupportsExportCapAndRejectsOversizeBeforeWriting(t *testing.T) {
	r, userID, auth := setupTransfer(t)
	notes := make([]map[string]any, 2001)
	for i := range notes {
		notes[i] = map[string]any{"content": fmt.Sprintf("笔记 %d", i)}
	}
	rr := doJSON(t, r, "POST", "/api/import", auth, map[string]any{"notes": notes})
	if rr.Code != http.StatusBadRequest {
		t.Fatalf("oversize import status=%d body=%s", rr.Code, rr.Body.String())
	}
	var count int
	if err := database.DB.QueryRow(`SELECT COUNT(*) FROM notes WHERE user_id = ?`, userID).Scan(&count); err != nil || count != 0 {
		t.Fatalf("oversize import wrote %d notes: %v", count, err)
	}
	rr = doJSON(t, r, "POST", "/api/import", auth, map[string]any{"notes": notes[:2000]})
	var result struct{ Created, Failed, Total int }
	if rr.Code != http.StatusOK || json.Unmarshal(rr.Body.Bytes(), &result) != nil || result.Created != 2000 || result.Failed != 0 || result.Total != 2000 {
		t.Fatalf("cap import status=%d body=%s", rr.Code, rr.Body.String())
	}
	if err := database.DB.QueryRow(`SELECT COUNT(*) FROM notes WHERE user_id = ?`, userID).Scan(&count); err != nil || count != 2000 {
		t.Fatalf("import persisted %d notes: %v", count, err)
	}
}

func TestImportTagFailureRollsBackTheNote(t *testing.T) {
	r, _, auth := setupTransfer(t)
	if _, err := database.DB.Exec(`CREATE TRIGGER reject_import_tag BEFORE INSERT ON note_tags BEGIN SELECT RAISE(ABORT, 'test failure'); END`); err != nil {
		t.Fatal(err)
	}
	rr := doJSON(t, r, "POST", "/api/import", auth, map[string]any{"notes": []any{map[string]any{"content": "正文", "tags": []string{"不能丢失"}}}})
	var result struct{ Created, Failed int }
	if rr.Code != http.StatusOK || json.Unmarshal(rr.Body.Bytes(), &result) != nil || result.Created != 0 || result.Failed != 1 {
		t.Fatalf("failed import response=%s", rr.Body.String())
	}
	for _, table := range []string{"notes", "tags"} {
		var count int
		if err := database.DB.QueryRow("SELECT COUNT(*) FROM " + table).Scan(&count); err != nil || count != 0 {
			t.Errorf("partial import left %d rows in %s: %v", count, table, err)
		}
	}
}
