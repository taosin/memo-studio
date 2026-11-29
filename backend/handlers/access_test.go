package handlers_test

import (
	"encoding/json"
	"net/http"
	"reflect"
	"testing"

	"memo-studio/backend/database"
	"memo-studio/backend/handlers"
	"memo-studio/backend/middleware"
	"memo-studio/backend/models"

	"github.com/gin-gonic/gin"
)

func setupAccess(t *testing.T) (*gin.Engine, int) {
	t.Helper()
	r, userID, _ := setup(t)
	api := r.Group("/api", middleware.AuthMiddleware())
	api.PUT("/tags/:id", handlers.UpdateTag)
	api.DELETE("/tags/:id", handlers.DeleteTag)
	api.POST("/tags/merge", handlers.MergeTags)
	api.GET("/notes", handlers.GetNotes)
	api.GET("/notes/:id", handlers.GetNote)
	api.POST("/notes", handlers.CreateNote)
	api.PUT("/notes/:id", handlers.UpdateNote)
	api.DELETE("/notes/:id", handlers.DeleteNote)
	api.DELETE("/notes/batch", handlers.DeleteNotes)
	api.GET("/stats", handlers.GetStats)
	api.GET("/search", handlers.SearchNotes)
	return r, userID
}

func TestTagMutationsRejectOtherOwners(t *testing.T) {
	for _, operation := range []string{"update", "delete", "merge foreign source", "merge foreign target"} {
		t.Run(operation, func(t *testing.T) {
			r, userID := setupAccess(t)
			other, err := models.CreateUser("other-tag-owner", "Password123!", "")
			if err != nil {
				t.Fatal(err)
			}
			own, err := models.CreateTagIfNotExists("own", userID)
			if err != nil {
				t.Fatal(err)
			}
			foreign, err := models.CreateTagIfNotExists("foreign", other.ID)
			if err != nil {
				t.Fatal(err)
			}
			note, err := models.CreateNote("private", "private", []int{foreign.ID}, false, "markdown", nil, &other.ID)
			if err != nil {
				t.Fatal(err)
			}
			before, err := models.GetTagByID(foreign.ID)
			if err != nil {
				t.Fatal(err)
			}
			method, path := http.MethodPut, "/api/tags/"+itoa(foreign.ID)
			body := map[string]any{"name": "stolen", "color": "#ffffff"}
			switch operation {
			case "delete":
				method, body = http.MethodDelete, nil
			case "merge foreign source":
				method, path, body = http.MethodPost, "/api/tags/merge", map[string]any{"sourceId": foreign.ID, "targetId": own.ID}
			case "merge foreign target":
				method, path, body = http.MethodPost, "/api/tags/merge", map[string]any{"sourceId": own.ID, "targetId": foreign.ID}
			}
			rr := doJSON(t, r, method, path, authHeader(t, userID, "admin", true), body)
			if rr.Code != http.StatusNotFound {
				t.Errorf("status=%d want=404 body=%s", rr.Code, rr.Body.String())
			}
			after, err := models.GetTagByID(foreign.ID)
			if err != nil || !reflect.DeepEqual(before, after) {
				t.Errorf("foreign tag changed: before=%+v after=%+v err=%v", before, after, err)
			}
			if _, err := models.GetTagByID(own.ID); err != nil {
				t.Errorf("own tag removed on rejected merge: %v", err)
			}
			updated, err := models.GetNote(note.ID)
			if err != nil {
				t.Fatal(err)
			}
			if len(updated.Tags) != 1 || updated.Tags[0].ID != foreign.ID {
				t.Errorf("foreign note associations changed: %+v", updated.Tags)
			}
		})
	}
}

func TestOwnedTagRenameMergeAndDelete(t *testing.T) {
	r, userID := setupAccess(t)
	auth := authHeader(t, userID, "admin", true)
	source, err := models.CreateTagIfNotExists("source", userID)
	if err != nil {
		t.Fatal(err)
	}
	target, err := models.CreateTagIfNotExists("target", userID)
	if err != nil {
		t.Fatal(err)
	}
	first, err := models.CreateNote("first", "first", []int{source.ID}, false, "markdown", nil, &userID)
	if err != nil {
		t.Fatal(err)
	}
	second, err := models.CreateNote("second", "second", []int{source.ID, target.ID}, false, "markdown", nil, &userID)
	if err != nil {
		t.Fatal(err)
	}
	rr := doJSON(t, r, http.MethodPut, "/api/tags/"+itoa(source.ID), auth, map[string]any{"name": " renamed ", "color": "#ffffff"})
	if rr.Code != http.StatusOK {
		t.Fatalf("rename status=%d body=%s", rr.Code, rr.Body.String())
	}
	var renamed models.Tag
	if err := json.Unmarshal(rr.Body.Bytes(), &renamed); err != nil {
		t.Fatal(err)
	}
	if renamed.Name != "renamed" {
		t.Errorf("name=%q want trimmed name", renamed.Name)
	}
	rr = doJSON(t, r, http.MethodPost, "/api/tags/merge", auth, map[string]any{"sourceId": source.ID, "targetId": target.ID})
	if rr.Code != http.StatusOK {
		t.Fatalf("merge status=%d body=%s", rr.Code, rr.Body.String())
	}
	for _, noteID := range []int{first.ID, second.ID} {
		note, err := models.GetNote(noteID)
		if err != nil {
			t.Fatal(err)
		}
		if len(note.Tags) != 1 || note.Tags[0].ID != target.ID {
			t.Errorf("merge associations=%+v", note.Tags)
		}
	}
	if _, err := models.GetTagByID(source.ID); err == nil {
		t.Error("merged source tag still exists")
	}
	rr = doJSON(t, r, http.MethodDelete, "/api/tags/"+itoa(target.ID), auth, nil)
	if rr.Code != http.StatusOK {
		t.Fatalf("delete status=%d body=%s", rr.Code, rr.Body.String())
	}
	for _, noteID := range []int{first.ID, second.ID} {
		note, err := models.GetNote(noteID)
		if err != nil {
			t.Fatal(err)
		}
		if len(note.Tags) != 0 {
			t.Errorf("deleted tag associations=%+v", note.Tags)
		}
	}
}

func TestLegacyUpdatePreservesOmittedMetadata(t *testing.T) {
	r, userID := setupAccess(t)
	note := seededMemoForUpdate(t, userID)
	auth := authHeader(t, userID, "admin", true)
	rr := doJSON(t, r, http.MethodPut, "/api/notes/"+itoa(note.ID), auth, map[string]any{"content": map[string]any{"text": "edited through legacy"}})
	if rr.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rr.Code, rr.Body.String())
	}
	updated, err := models.GetNote(note.ID)
	if err != nil {
		t.Fatal(err)
	}
	if updated.Content != "edited through legacy" || updated.Title != note.Title || !updated.Pinned || updated.ContentType != note.ContentType || !reflect.DeepEqual(updated.Tags, note.Tags) || !reflect.DeepEqual(updated.Resources, note.Resources) || !reflect.DeepEqual(updated.NotebookIDs, note.NotebookIDs) {
		t.Errorf("legacy update lost metadata: %+v", updated)
	}
	rr = doJSON(t, r, http.MethodPut, "/api/notes/"+itoa(note.ID), auth, map[string]any{"title": "", "pinned": false, "tags": []string{}, "resource_ids": []int{}})
	if rr.Code != http.StatusOK {
		t.Fatalf("explicit clear status=%d body=%s", rr.Code, rr.Body.String())
	}
	updated, err = models.GetNote(note.ID)
	if err != nil {
		t.Fatal(err)
	}
	if updated.Title != "" || updated.Pinned || len(updated.Tags) != 0 || len(updated.Resources) != 0 || updated.Content != "edited through legacy" {
		t.Errorf("legacy explicit clear failed: %+v", updated)
	}
}

func TestLegacyCreateAndUpdateValidateResourceOwnership(t *testing.T) {
	for _, method := range []string{http.MethodPost, http.MethodPut} {
		t.Run(method, func(t *testing.T) {
			r, userID := setupAccess(t)
			note := seededMemoForUpdate(t, userID)
			other, err := models.CreateUser("resource-owner", "Password123!", "")
			if err != nil {
				t.Fatal(err)
			}
			resource, err := models.CreateResource(&other.ID, "secret.txt", "secret.txt", "text/plain", 1, "")
			if err != nil {
				t.Fatal(err)
			}
			path := "/api/notes"
			if method == http.MethodPut {
				path += "/" + itoa(note.ID)
			}
			rr := doJSON(t, r, method, path, authHeader(t, userID, "admin", true), map[string]any{"content": "must not save", "resource_ids": []int{resource.ID}, "tags": []string{"must-not-exist"}})
			if rr.Code != http.StatusBadRequest {
				t.Errorf("status=%d want=400 body=%s", rr.Code, rr.Body.String())
			}
			updated, err := models.GetNote(note.ID)
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(updated, note) {
				t.Errorf("rejected legacy update changed note: %+v", updated)
			}
			var count int
			if err := database.DB.QueryRow("SELECT COUNT(*) FROM notes").Scan(&count); err != nil {
				t.Fatal(err)
			}
			if count != 1 {
				t.Errorf("rejected create wrote note: count=%d", count)
			}
			if err := database.DB.QueryRow("SELECT COUNT(*) FROM tags WHERE name='must-not-exist'").Scan(&count); err != nil {
				t.Fatal(err)
			}
			if count != 0 {
				t.Error("rejected request created tag")
			}
		})
	}
}

func TestLegacyCreateNormalizesOldTextAndKeepsOwner(t *testing.T) {
	r, userID := setupAccess(t)
	resource, err := models.CreateResource(&userID, "owned.txt", "owned.txt", "text/plain", 1, "")
	if err != nil {
		t.Fatal(err)
	}
	rr := doJSON(t, r, http.MethodPost, "/api/notes", authHeader(t, userID, "admin", true), map[string]any{"title": map[string]any{"text": "Legacy title"}, "content": map[string]any{"content": "Legacy body"}, "tags": []string{"owned"}, "pinned": true, "resource_ids": []int{resource.ID}})
	if rr.Code != http.StatusCreated {
		t.Fatalf("status=%d body=%s", rr.Code, rr.Body.String())
	}
	var note models.Note
	if err := json.Unmarshal(rr.Body.Bytes(), &note); err != nil {
		t.Fatal(err)
	}
	if note.UserID == nil || *note.UserID != userID || note.Title != "Legacy title" || note.Content != "Legacy body" || !note.Pinned || len(note.Tags) != 1 || len(note.Resources) != 1 || note.Resources[0].ID != resource.ID {
		t.Errorf("legacy create omitted input/owner: %+v", note)
	}
}

func TestNoteEndpointsRejectOtherOwnersAndUnownedNotes(t *testing.T) {
	for _, ownerKind := range []string{"other user", "unowned"} {
		for _, endpoint := range []string{"GET /notes", "PUT /notes", "DELETE /notes", "PUT /memos", "DELETE /memos"} {
			t.Run(ownerKind+"/"+endpoint, func(t *testing.T) {
				r, userID := setupAccess(t)
				var owner *int
				if ownerKind == "other user" {
					other, err := models.CreateUser("note-owner", "Password123!", "")
					if err != nil {
						t.Fatal(err)
					}
					owner = &other.ID
				}
				note, err := models.CreateNote("private", "private", nil, true, "markdown", nil, owner)
				if err != nil {
					t.Fatal(err)
				}
				var method, path string
				switch endpoint {
				case "GET /notes":
					method, path = http.MethodGet, "/api/notes/"
				case "PUT /notes":
					method, path = http.MethodPut, "/api/notes/"
				case "DELETE /notes":
					method, path = http.MethodDelete, "/api/notes/"
				case "PUT /memos":
					method, path = http.MethodPut, "/api/memos/"
				case "DELETE /memos":
					method, path = http.MethodDelete, "/api/memos/"
				}
				rr := doJSON(t, r, method, path+itoa(note.ID), authHeader(t, userID, "admin", true), map[string]any{"content": "changed"})
				if rr.Code != http.StatusNotFound {
					t.Errorf("status=%d want=404 body=%s", rr.Code, rr.Body.String())
				}
				after, err := models.GetNote(note.ID)
				if err != nil || !reflect.DeepEqual(after, note) {
					t.Errorf("private note changed: after=%+v err=%v", after, err)
				}
			})
		}
	}
}

func TestListsAndStatsExcludeUnownedAndOtherUsersNotes(t *testing.T) {
	r, userID := setupAccess(t)
	other, err := models.CreateUser("list-owner", "Password123!", "")
	if err != nil {
		t.Fatal(err)
	}
	for _, owner := range []*int{&userID, &other.ID, nil} {
		if _, err := models.CreateNote("same needle", "needle", nil, true, "markdown", nil, owner); err != nil {
			t.Fatal(err)
		}
	}
	auth := authHeader(t, userID, "admin", true)
	for _, path := range []string{"/api/notes", "/api/memos", "/api/memos?q=needle", "/api/search?q=needle", "/api/review/random?limit=20"} {
		rr := doJSON(t, r, http.MethodGet, path, auth, nil)
		if rr.Code != http.StatusOK {
			t.Errorf("%s status=%d body=%s", path, rr.Code, rr.Body.String())
			continue
		}
		var notes []models.Note
		if err := json.Unmarshal(rr.Body.Bytes(), &notes); err != nil {
			t.Fatal(err)
		}
		if len(notes) != 1 || notes[0].UserID == nil || *notes[0].UserID != userID {
			t.Errorf("%s leaked notes: %+v", path, notes)
		}
	}
	rr := doJSON(t, r, http.MethodGet, "/api/stats", auth, nil)
	if rr.Code != http.StatusOK {
		t.Fatalf("stats status=%d body=%s", rr.Code, rr.Body.String())
	}
	var stats models.UserStats
	if err := json.Unmarshal(rr.Body.Bytes(), &stats); err != nil {
		t.Fatal(err)
	}
	if stats.NotesCount != 1 || stats.PinnedCount != 1 || stats.NotesCreated7d != 1 || stats.NotesUpdated7d != 1 {
		t.Errorf("stats include other/unowned notes: %+v", stats)
	}
}

func TestBatchDeleteCountsOnlyOwnedNotesActuallyDeleted(t *testing.T) {
	r, userID := setupAccess(t)
	other, err := models.CreateUser("batch-owner", "Password123!", "")
	if err != nil {
		t.Fatal(err)
	}
	own, err := models.CreateNote("own", "own", nil, false, "markdown", nil, &userID)
	if err != nil {
		t.Fatal(err)
	}
	foreign, err := models.CreateNote("foreign", "foreign", nil, false, "markdown", nil, &other.ID)
	if err != nil {
		t.Fatal(err)
	}
	unowned, err := models.CreateNote("unowned", "unowned", nil, false, "markdown", nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	rr := doJSON(t, r, http.MethodDelete, "/api/notes/batch", authHeader(t, userID, "admin", true), map[string]any{"ids": []int{own.ID, foreign.ID, unowned.ID, own.ID, 999999}})
	if rr.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rr.Code, rr.Body.String())
	}
	var result struct {
		Deleted int `json:"deleted"`
	}
	if err := json.Unmarshal(rr.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.Deleted != 1 {
		t.Errorf("deleted=%d want=1", result.Deleted)
	}
	if _, err := models.GetNote(own.ID); err == nil {
		t.Error("owned note was not deleted")
	}
	for _, note := range []*models.Note{foreign, unowned} {
		after, err := models.GetNote(note.ID)
		if err != nil || !reflect.DeepEqual(after, note) {
			t.Errorf("protected note changed: after=%+v err=%v", after, err)
		}
	}
}
