package handlers_test

import (
	"encoding/json"
	"net/http"
	"net/url"
	"reflect"
	"sort"
	"strings"
	"testing"

	"memo-studio/backend/database"
	"memo-studio/backend/models"
)

func TestSearchTreatsInputAsPlainKeywords(t *testing.T) {
	r, owner := setupAccess(t)
	other, err := models.CreateUser("search-other", "Password123!", "")
	if err != nil {
		t.Fatal(err)
	}
	contents := []string{
		"hello-world <Component> 中文笔记 alpha beta",
		"alpha only",
		"beta only",
		"alpha OR beta",
		`quoted "hello" word`,
	}
	for _, content := range contents {
		if _, err := models.CreateNote("", content, nil, false, "markdown", nil, &owner); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := models.CreateNote("", contents[0], nil, false, "markdown", nil, &other.ID); err != nil {
		t.Fatal(err)
	}
	auth := authHeader(t, owner, "admin", true)
	cases := []struct {
		query string
		want  []int
	}{
		{`"`, nil},
		{"hello-world", []int{1}},
		{"<Component>", []int{1}},
		{"中文笔记", []int{1}},
		{"alpha beta", []int{1, 4}},
		{" beta\talpha ", []int{1, 4}},
		{"alpha OR beta", []int{4}},
		{`quoted "hello"`, []int{5}},
		{"(alpha)", []int{1, 2, 4}},
		{"title:alpha", nil},
		{"*", nil},
		{"hello\x00world", []int{1}},
		{" ", []int{1, 2, 3, 4, 5}},
	}
	for _, endpoint := range []string{"/api/memos", "/api/search"} {
		for _, tc := range cases {
			t.Run(endpoint+"/"+tc.query, func(t *testing.T) {
				rr := doJSON(t, r, http.MethodGet, endpoint+"?q="+url.QueryEscape(tc.query), auth, nil)
				if rr.Code != http.StatusOK {
					t.Fatalf("status=%d body=%s", rr.Code, rr.Body.String())
				}
				var notes []models.Note
				if err := json.Unmarshal(rr.Body.Bytes(), &notes); err != nil {
					t.Fatal(err)
				}
				var ids []int
				for _, note := range notes {
					if note.UserID == nil || *note.UserID != owner {
						t.Fatalf("search returned foreign note %d", note.ID)
					}
					ids = append(ids, note.ID)
				}
				sort.Ints(ids)
				if !reflect.DeepEqual(ids, tc.want) {
					t.Errorf("ids=%v want=%v", ids, tc.want)
				}
			})
		}
	}
}

func TestSearchDoesNotExposeDatabaseErrors(t *testing.T) {
	r, owner := setupAccess(t)
	if _, err := database.DB.Exec("DROP TABLE notes_fts"); err != nil {
		t.Fatal(err)
	}
	for _, endpoint := range []string{"/api/memos", "/api/search"} {
		rr := doJSON(t, r, http.MethodGet, endpoint+"?q=needle", authHeader(t, owner, "admin", true), nil)
		if rr.Code != http.StatusInternalServerError {
			t.Errorf("status=%d want=500", rr.Code)
		}
		for _, detail := range []string{"notes_fts", "no such table", "MATCH", "SELECT"} {
			if strings.Contains(rr.Body.String(), detail) {
				t.Errorf("%s exposes database details: %s", endpoint, rr.Body.String())
			}
		}
	}
}
