package handlers_test

import (
	"encoding/json"
	"net/http"
	"reflect"
	"testing"

	"memo-studio/backend/database"
	"memo-studio/backend/models"
)

func seededMemoForUpdate(t *testing.T, userID int) *models.Note {
	t.Helper()
	tag, err := models.CreateTagIfNotExists("original-tag", userID)
	if err != nil {
		t.Fatal(err)
	}
	resource, err := models.CreateResource(&userID, "original.png", "original.png", "image/png", 1, "")
	if err != nil {
		t.Fatal(err)
	}
	note, err := models.CreateNote("original title", "original content", []int{tag.ID}, true, "markdown", []int{resource.ID}, &userID)
	if err != nil {
		t.Fatal(err)
	}
	notebook, err := models.CreateNotebook(userID, "Original notebook", "", 0)
	if err != nil {
		t.Fatal(err)
	}
	if err := models.SetNoteNotebooks(note.ID, []int{notebook.ID}); err != nil {
		t.Fatal(err)
	}
	note.NotebookIDs = []int{notebook.ID}
	return note
}

func TestUpdateMemoPreservesOmittedFields(t *testing.T) {
	r, userID, _ := setup(t)
	note := seededMemoForUpdate(t, userID)
	rr := doJSON(t, r, http.MethodPut, "/api/memos/"+itoa(note.ID), authHeader(t, userID, "admin", true), map[string]any{
		"content": " edited content ",
	})
	if rr.Code != http.StatusOK {
		t.Fatalf("update status=%d body=%s", rr.Code, rr.Body.String())
	}
	var response models.Note
	if err := json.Unmarshal(rr.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	persisted, err := models.GetNote(note.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, updated := range []*models.Note{&response, persisted} {
		if updated.Content != " edited content " || updated.Title != "original title" || !updated.Pinned || updated.ContentType != "markdown" {
			t.Errorf("omitted scalar fields changed: %+v", updated)
		}
		if !reflect.DeepEqual(updated.Tags, note.Tags) || !reflect.DeepEqual(updated.Resources, note.Resources) || !reflect.DeepEqual(updated.NotebookIDs, note.NotebookIDs) {
			t.Errorf("omitted associations changed: tags=%+v resources=%+v notebooks=%v", updated.Tags, updated.Resources, updated.NotebookIDs)
		}
	}
}

func TestUpdateMemoAppliesExplicitClears(t *testing.T) {
	r, userID, _ := setup(t)
	note := seededMemoForUpdate(t, userID)
	rr := doJSON(t, r, http.MethodPut, "/api/memos/"+itoa(note.ID), authHeader(t, userID, "admin", true), map[string]any{
		"title": "", "pinned": false, "tags": []string{}, "resource_ids": []int{},
	})
	if rr.Code != http.StatusOK {
		t.Fatalf("update status=%d body=%s", rr.Code, rr.Body.String())
	}
	updated, err := models.GetNote(note.ID)
	if err != nil {
		t.Fatal(err)
	}
	if updated.Title != "" || updated.Pinned || len(updated.Tags) != 0 || len(updated.Resources) != 0 {
		t.Errorf("explicit clears ignored: %+v", updated)
	}
	if updated.Content != "original content" || !reflect.DeepEqual(updated.NotebookIDs, note.NotebookIDs) {
		t.Errorf("omitted content or notebooks changed: %+v", updated)
	}
	if _, err := models.GetResource(note.Resources[0].ID); err != nil {
		t.Fatalf("clearing the association deleted the attachment: %v", err)
	}
}

func TestUpdateMemoValidatesMergedText(t *testing.T) {
	tests := []struct {
		name, title, content, wantTitle, wantContent string
		body                                         map[string]any
		status                                       int
	}{
		{"title only", "old", "body", "new", "body", map[string]any{"title": " new "}, http.StatusOK},
		{"clear content with retained title", "title", "body", "title", " ", map[string]any{"content": " "}, http.StatusOK},
		{"metadata only", "", "body", "", "body", map[string]any{"pinned": true}, http.StatusOK},
		{"empty request", "title", "body", "title", "body", map[string]any{}, http.StatusOK},
		{"clear only content", "", "body", "", "body", map[string]any{"content": " "}, http.StatusBadRequest},
		{"clear only title", "title", "", "title", "", map[string]any{"title": " "}, http.StatusBadRequest},
		{"clear both", "title", "body", "title", "body", map[string]any{"title": "", "content": ""}, http.StatusBadRequest},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r, userID, _ := setup(t)
			note, err := models.CreateNote(tt.title, tt.content, nil, false, "markdown", nil, &userID)
			if err != nil {
				t.Fatal(err)
			}
			rr := doJSON(t, r, http.MethodPut, "/api/memos/"+itoa(note.ID), authHeader(t, userID, "admin", true), tt.body)
			if rr.Code != tt.status {
				t.Fatalf("update status=%d want=%d body=%s", rr.Code, tt.status, rr.Body.String())
			}
			updated, err := models.GetNote(note.ID)
			if err != nil {
				t.Fatal(err)
			}
			if updated.Title != tt.wantTitle || updated.Content != tt.wantContent {
				t.Errorf("merged text=(%q, %q), want=(%q, %q)", updated.Title, updated.Content, tt.wantTitle, tt.wantContent)
			}
		})
	}
}

func TestMemoRejectsUnownedOrInvalidResourcesBeforeMutation(t *testing.T) {
	for _, method := range []string{http.MethodPost, http.MethodPut} {
		for _, kind := range []string{"other user", "unowned", "missing", "zero", "negative"} {
			t.Run(method+"/"+kind, func(t *testing.T) {
				r, userID, _ := setup(t)
				note := seededMemoForUpdate(t, userID)
				resourceID := 999999
				switch kind {
				case "other user", "unowned":
					var owner *int
					if kind == "other user" {
						other, err := models.CreateUser("otheruser", "password123", "other@example.com")
						if err != nil {
							t.Fatal(err)
						}
						owner = &other.ID
					}
					resource, err := models.CreateResource(owner, "private.png", "private.png", "image/png", 1, "")
					if err != nil {
						t.Fatal(err)
					}
					resourceID = resource.ID
				case "zero":
					resourceID = 0
				case "negative":
					resourceID = -1
				}
				path := "/api/memos"
				if method == http.MethodPut {
					path += "/" + itoa(note.ID)
				}
				rr := doJSON(t, r, method, path, authHeader(t, userID, "admin", true), map[string]any{
					"content": "must not be saved", "tags": []string{"must-not-be-created"}, "resource_ids": []int{note.Resources[0].ID, resourceID},
				})
				if rr.Code != http.StatusBadRequest {
					t.Errorf("status=%d want=400 body=%s", rr.Code, rr.Body.String())
				}
				updated, err := models.GetNote(note.ID)
				if err != nil {
					t.Fatal(err)
				}
				if updated.Content != note.Content || !reflect.DeepEqual(updated.Tags, note.Tags) || !reflect.DeepEqual(updated.Resources, note.Resources) {
					t.Error("rejected resource request modified existing memo")
				}
				var noteCount, tagCount int
				if err := database.DB.QueryRow("SELECT COUNT(*) FROM notes").Scan(&noteCount); err != nil {
					t.Fatal(err)
				}
				if err := database.DB.QueryRow("SELECT COUNT(*) FROM tags WHERE name = 'must-not-be-created'").Scan(&tagCount); err != nil {
					t.Fatal(err)
				}
				if noteCount != 1 || tagCount != 0 {
					t.Errorf("rejected request created notes or tags: notes=%d new tags=%d", noteCount, tagCount)
				}
			})
		}
	}
}

func TestUpdateMemoAssociatesOwnedResource(t *testing.T) {
	r, userID, _ := setup(t)
	note := seededMemoForUpdate(t, userID)
	resource, err := models.CreateResource(&userID, "replacement.png", "replacement.png", "image/png", 1, "")
	if err != nil {
		t.Fatal(err)
	}
	rr := doJSON(t, r, http.MethodPut, "/api/memos/"+itoa(note.ID), authHeader(t, userID, "admin", true), map[string]any{
		"resource_ids": []int{resource.ID},
	})
	if rr.Code != http.StatusOK {
		t.Fatalf("update status=%d body=%s", rr.Code, rr.Body.String())
	}
	updated, err := models.GetNote(note.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(updated.Resources) != 1 || updated.Resources[0].ID != resource.ID {
		t.Errorf("wrong resources: %+v", updated.Resources)
	}
	if updated.Content != note.Content || !reflect.DeepEqual(updated.Tags, note.Tags) || !reflect.DeepEqual(updated.NotebookIDs, note.NotebookIDs) {
		t.Errorf("resource-only update changed unrelated fields: %+v", updated)
	}
}
