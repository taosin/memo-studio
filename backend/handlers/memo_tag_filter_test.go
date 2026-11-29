package handlers_test

import (
	"encoding/json"
	"net/http"
	"net/url"
	"reflect"
	"sort"
	"strings"
	"testing"

	"memo-studio/backend/models"
)

func TestListMemosExactTagPreservesWholeNameAndLegacyFilters(t *testing.T) {
	router, ownerID, _ := setup(t) // setup sets MEMO_DB_PATH to t.TempDir before database.Init.
	auth := authHeader(t, ownerID, "admin", true)
	other, err := models.CreateUser("other-filter-owner", "Password123!", "")
	if err != nil {
		t.Fatal(err)
	}
	create := func(owner int, content string, pinned bool, names ...string) int {
		t.Helper()
		ids := make([]int, 0, len(names))
		for _, name := range names {
			tag, err := models.CreateTagIfNotExists(name, owner)
			if err != nil {
				t.Fatal(err)
			}
			ids = append(ids, tag.ID)
		}
		note, err := models.CreateNote("", content, ids, pinned, "markdown", nil, &owner)
		if err != nil {
			t.Fatal(err)
		}
		return note.ID
	}
	get := func(params url.Values) []int {
		t.Helper()
		response := doJSON(t, router, http.MethodGet, "/api/memos?"+params.Encode(), auth, nil)
		if response.Code != http.StatusOK {
			t.Fatalf("list status=%d body=%s", response.Code, response.Body.String())
		}
		var notes []models.Note
		if err := json.Unmarshal(response.Body.Bytes(), &notes); err != nil {
			t.Fatal(err)
		}
		ids := make([]int, 0, len(notes))
		for _, note := range notes {
			if note.UserID == nil || *note.UserID != ownerID {
				t.Fatalf("foreign note leaked: %+v", note)
			}
			ids = append(ids, note.ID)
		}
		return ids
	}
	foo := create(ownerID, "legacy foo", false, "foo")
	bar := create(ownerID, "legacy bar", false, "bar")
	for _, name := range []string{"foo bar", "foo,bar", "foo，bar;baz", "a&b + c/#?=%", strings.Repeat("中文", 40)} {
		t.Run(name, func(t *testing.T) {
			id := create(ownerID, "exact match", false, name)
			create(other.ID, "exact match", true, name)
			got := get(url.Values{"tag": {name}, "tag_mode": {"exact"}})
			if !reflect.DeepEqual(got, []int{id}) {
				t.Fatalf("exact tag %q got %v, want [%d]", name, got, id)
			}
		})
	}
	for _, params := range []url.Values{
		{"tag": {"foo,bar"}}, {"tags": {"foo,bar"}}, {"tag": {"foo bar"}},
	} {
		got := get(params)
		sort.Ints(got)
		if !reflect.DeepEqual(got, []int{foo, bar}) {
			t.Errorf("legacy params=%v got=%v want=%v", params, got, []int{foo, bar})
		}
	}

	const name = "search, with space"
	first := create(ownerID, "needle", true, name)
	second := create(ownerID, "needle", false, name)
	create(ownerID, "unrelated", false, name)
	create(other.ID, "needle", true, name)
	create(ownerID, "needle", true, "search")
	for _, tc := range []struct {
		offset string
		want   []int
	}{{"0", []int{first}}, {"1", []int{second}}, {"2", []int{}}} {
		got := get(url.Values{"tag": {name}, "tag_mode": {"exact"}, "q": {"needle"}, "limit": {"1"}, "offset": {tc.offset}})
		if !reflect.DeepEqual(got, tc.want) {
			t.Errorf("combined q/exact/owner offset=%s got=%v want=%v", tc.offset, got, tc.want)
		}
	}
}
