package handlers_test

import (
	"memo-studio/backend/handlers"
	"memo-studio/backend/middleware"
	"memo-studio/backend/models"
	"net/http"
	"reflect"
	"testing"
)

func TestMemoNotebookLifecycle(t *testing.T) {
	r, uid, _ := setup(t)
	otherUser, err := models.CreateUser("notebook-other", "OtherPass123!", "")
	if err != nil {
		t.Fatal(err)
	}
	owned, _ := models.CreateNotebook(uid, "Owned", "", 0)
	foreign, _ := models.CreateNotebook(otherUser.ID, "Other", "", 0)
	r.PUT("/api/notes/:id", middleware.AuthMiddleware(), handlers.UpdateNote)
	headers := authHeader(t, uid, "admin", true)
	rr := doJSON(t, r, http.MethodPost, "/api/memos", headers, map[string]any{"content": "  indented\n", "notebook_ids": []int{owned.ID}})
	if rr.Code != 201 {
		t.Fatalf("create: %d %s", rr.Code, rr.Body.String())
	}
	notes, _ := models.ListMemos(models.MemoQuery{UserID: &uid})
	if len(notes) != 1 {
		t.Fatalf("notes=%v", notes)
	}
	id := notes[0].ID
	if notes[0].Content != "  indented\n" || !reflect.DeepEqual(notes[0].NotebookIDs, []int{owned.ID}) {
		t.Fatalf("created note lost text or notebooks: %+v", notes[0])
	}
	for _, path := range []string{"/api/memos/", "/api/notes/"} {
		rr = doJSON(t, r, http.MethodPut, path+itoa(id), headers, map[string]any{"content": "  changed\n", "notebook_ids": []int{foreign.ID}})
		if rr.Code != 400 {
			t.Fatalf("foreign notebook: %d %s", rr.Code, rr.Body.String())
		}
		note, _ := models.GetNote(id)
		if note.Content != "  indented\n" || !reflect.DeepEqual(note.NotebookIDs, []int{owned.ID}) {
			t.Fatal("invalid update mutated note")
		}
	}
	rr = doJSON(t, r, http.MethodPut, "/api/memos/"+itoa(id), headers, map[string]any{"content": "  changed\n"})
	note, _ := models.GetNote(id)
	if rr.Code != 200 || note.Content != "  changed\n" || !reflect.DeepEqual(note.NotebookIDs, []int{owned.ID}) {
		t.Fatalf("omitted notebooks lost: %s %+v", rr.Body.String(), note)
	}
	rr = doJSON(t, r, http.MethodPut, "/api/memos/"+itoa(id), headers, map[string]any{"notebook_ids": []int{}})
	note, _ = models.GetNote(id)
	if rr.Code != 200 || len(note.NotebookIDs) != 0 {
		t.Fatalf("explicit clear failed: %s", rr.Body.String())
	}
}
