package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"memo-studio/backend/database"
	"memo-studio/backend/models"
	"memo-studio/backend/utils"

	"github.com/gin-gonic/gin"
)

func resourceFixture(t *testing.T) (*gin.Engine, int, string, string, *models.Resource) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	dir := t.TempDir()
	t.Setenv("MEMO_DB_PATH", filepath.Join(dir, "test.db"))
	t.Setenv("MEMO_STORAGE_DIR", filepath.Join(dir, "storage"))
	t.Setenv("MEMO_ADMIN_PASSWORD", "AdminPass123!")
	t.Setenv("GIN_MODE", "release")
	if err := database.Init(); err != nil {
		t.Fatal(err)
	}
	db := database.DB
	t.Cleanup(func() { db.Close() })
	var owner int
	if err := db.QueryRow(`SELECT id FROM users WHERE username='admin'`).Scan(&owner); err != nil {
		t.Fatal(err)
	}
	token, err := utils.GenerateToken(owner, "admin", true)
	if err != nil {
		t.Fatal(err)
	}
	storage := filepath.Join(dir, "storage")
	if err := os.MkdirAll(filepath.Join(storage, "u1"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(storage, "u1", "private.txt"), []byte("private attachment"), 0600); err != nil {
		t.Fatal(err)
	}
	res, err := models.CreateResource(&owner, "我的附件.txt", "u1/private.txt", "image/png", 18, "")
	if err != nil {
		t.Fatal(err)
	}
	return newRouter(), owner, "Bearer " + token, storage, res
}

func requestResource(r http.Handler, method, path, auth string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, nil)
	if auth != "" {
		req.Header.Set("Authorization", auth)
	}
	rr := httptest.NewRecorder()
	r.ServeHTTP(rr, req)
	return rr
}

func TestResourceContentAndLegacyUploadsRequireOwner(t *testing.T) {
	r, _, auth, storage, res := resourceFixture(t)
	other, err := models.CreateUser("other", "OtherPass123!", "")
	if err != nil {
		t.Fatal(err)
	}
	token, err := utils.GenerateToken(other.ID, other.Username, false)
	if err != nil {
		t.Fatal(err)
	}
	for _, route := range []string{fmt.Sprintf("/api/resources/%d/content", res.ID), "/uploads/" + res.StoragePath} {
		for _, tc := range []struct {
			name, auth, suffix string
			want               int
		}{
			{"anonymous", "", "", 401}, {"query token", "", "?token=" + strings.TrimPrefix(auth, "Bearer "), 401},
			{"other", "Bearer " + token, "", 404}, {"owner", auth, "", 200},
		} {
			t.Run(route+tc.name, func(t *testing.T) {
				rr := requestResource(r, "GET", route+tc.suffix, tc.auth)
				if rr.Code != tc.want {
					t.Errorf("status=%d want=%d body=%s", rr.Code, tc.want, rr.Body.String())
				}
				if tc.want == 200 {
					if rr.Body.String() != "private attachment" || !strings.HasPrefix(rr.Header().Get("Content-Type"), "text/plain") {
						t.Errorf("content/type mismatch: %s %s", rr.Header(), rr.Body.String())
					}
					if !strings.Contains(rr.Header().Get("Content-Disposition"), "attachment") || rr.Header().Get("Content-Security-Policy") != "sandbox" || !strings.Contains(rr.Header().Get("Cache-Control"), "no-store") {
						t.Errorf("unsafe response headers: %s", rr.Header())
					}
				}
			})
		}
	}
	if err := os.Remove(filepath.Join(storage, res.StoragePath)); err != nil {
		t.Fatal(err)
	}
	rr := requestResource(r, "GET", fmt.Sprintf("/api/resources/%d/content", res.ID), auth)
	if rr.Code != 404 || strings.Contains(rr.Body.String(), storage) {
		t.Errorf("missing file leaked path: %d %s", rr.Code, rr.Body.String())
	}
}

func TestResourceDeleteRequiresDetachingAndRemovesFile(t *testing.T) {
	r, owner, auth, storage, res := resourceFixture(t)
	note, err := models.CreateNote("附件", "正文", nil, false, "markdown", []int{res.ID}, &owner)
	if err != nil {
		t.Fatal(err)
	}
	route := fmt.Sprintf("/api/resources/%d", res.ID)
	rr := requestResource(r, "DELETE", route, auth)
	if rr.Code != 409 {
		t.Fatalf("referenced delete=%d body=%s", rr.Code, rr.Body.String())
	}
	if _, err := os.Stat(filepath.Join(storage, res.StoragePath)); err != nil {
		t.Fatal("referenced file changed", err)
	}
	if _, err := database.DB.Exec(`DELETE FROM note_resources WHERE note_id = ?`, note.ID); err != nil {
		t.Fatal(err)
	}
	rr = requestResource(r, "DELETE", route, auth)
	if rr.Code != 200 {
		t.Fatalf("delete=%d body=%s", rr.Code, rr.Body.String())
	}
	if _, err := os.Stat(filepath.Join(storage, res.StoragePath)); !os.IsNotExist(err) {
		t.Errorf("physical file remains: %v", err)
	}
	if _, err := models.GetResource(res.ID); err == nil {
		t.Error("resource DB row remains")
	}
	if rr := requestResource(r, "GET", "/uploads/"+res.StoragePath, auth); rr.Code != 404 {
		t.Errorf("deleted content accessible: %d", rr.Code)
	}
}

func TestResourceDeleteRestoresFileOnDatabaseFailure(t *testing.T) {
	r, _, auth, storage, res := resourceFixture(t)
	if _, err := database.DB.Exec(`CREATE TRIGGER reject_delete BEFORE DELETE ON resources BEGIN SELECT RAISE(ABORT, 'failure'); END`); err != nil {
		t.Fatal(err)
	}
	rr := requestResource(r, "DELETE", fmt.Sprintf("/api/resources/%d", res.ID), auth)
	if rr.Code != 500 || strings.Contains(rr.Body.String(), storage) {
		t.Errorf("delete failure=%d %s", rr.Code, rr.Body.String())
	}
	content, err := os.ReadFile(filepath.Join(storage, res.StoragePath))
	if err != nil || string(content) != "private attachment" {
		t.Errorf("original file not restored: %q %v", content, err)
	}
	if _, err := models.GetResource(res.ID); err != nil {
		t.Error("DB row lost", err)
	}
}

func TestResourceStorageCannotEscapeOrServeSymlinks(t *testing.T) {
	r, owner, auth, storage, _ := resourceFixture(t)
	outside := filepath.Join(filepath.Dir(storage), "outside.txt")
	if err := os.WriteFile(outside, []byte("outside secret"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(storage, "escape.txt")); err != nil {
		t.Fatal(err)
	}
	for _, relative := range []string{"../outside.txt", "escape.txt"} {
		res, err := models.CreateResource(&owner, "escape.txt", relative, "text/plain", 14, "")
		if err != nil {
			t.Fatal(err)
		}
		rr := requestResource(r, "GET", fmt.Sprintf("/api/resources/%d/content", res.ID), auth)
		if rr.Code != 404 || strings.Contains(rr.Body.String(), "outside secret") {
			t.Errorf("unsafe path served: %d %s", rr.Code, rr.Body.String())
		}
		rr = requestResource(r, "DELETE", fmt.Sprintf("/api/resources/%d", res.ID), auth)
		if rr.Code != 500 {
			t.Errorf("unsafe path delete=%d", rr.Code)
		}
	}
	if data, err := os.ReadFile(outside); err != nil || string(data) != "outside secret" {
		t.Errorf("outside file modified: %q %v", data, err)
	}
}

func TestResourceDeletionFailureAndPrivateCleanupRetry(t *testing.T) {
	r, owner, auth, storage, res := resourceFixture(t)
	other, err := models.CreateUser("other", "OtherPass123!", "")
	if err != nil {
		t.Fatal(err)
	}
	token, err := utils.GenerateToken(other.ID, other.Username, false)
	if err != nil {
		t.Fatal(err)
	}
	route := fmt.Sprintf("/api/resources/%d", res.ID)
	if rr := requestResource(r, "DELETE", route, "Bearer "+token); rr.Code != 404 {
		t.Errorf("cross-account deletion=%d", rr.Code)
	}
	// A bad staging directory must not lose the original file or its record.
	if err := os.WriteFile(filepath.Join(storage, ".deleted"), []byte("blocked"), 0600); err != nil {
		t.Fatal(err)
	}
	if rr := requestResource(r, "DELETE", route, auth); rr.Code != 500 {
		t.Errorf("staging failure=%d", rr.Code)
	}
	if _, err := models.GetResource(res.ID); err != nil {
		t.Errorf("record lost on file failure: %v", err)
	}
	if data, err := os.ReadFile(filepath.Join(storage, res.StoragePath)); err != nil || string(data) != "private attachment" {
		t.Errorf("file lost on staging failure: %q %v", data, err)
	}
	if err := os.Remove(filepath.Join(storage, ".deleted")); err != nil {
		t.Fatal(err)
	}
	// Reproduce a committed deletion with a pending private-file cleanup.
	staged := filepath.Join(storage, ".deleted", fmt.Sprintf("u%d", owner), fmt.Sprintf("r%d", res.ID))
	if err := os.MkdirAll(filepath.Dir(staged), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(filepath.Join(storage, res.StoragePath), staged); err != nil {
		t.Fatal(err)
	}
	if _, err := database.DB.Exec(`DELETE FROM resources WHERE id = ?`, res.ID); err != nil {
		t.Fatal(err)
	}
	if rr := requestResource(r, "DELETE", route, "Bearer "+token); rr.Code != 404 {
		t.Errorf("other account cleanup=%d", rr.Code)
	}
	if _, err := os.Stat(staged); err != nil {
		t.Errorf("other user removed private staged file: %v", err)
	}
	for _, url := range []string{"/uploads/.deleted/" + fmt.Sprintf("u%d/r%d", owner, res.ID), fmt.Sprintf("/api/resources/%d/content", res.ID)} {
		if rr := requestResource(r, "GET", url, auth); rr.Code != 404 {
			t.Errorf("staged file exposed=%d", rr.Code)
		}
	}
	if rr := requestResource(r, "DELETE", route, auth); rr.Code != 200 {
		t.Errorf("owner cleanup retry=%d %s", rr.Code, rr.Body.String())
	}
	if _, err := os.Stat(staged); !os.IsNotExist(err) {
		t.Errorf("staged file remains: %v", err)
	}
}

func TestResourceMissingFileCanBeDeletedAndActiveContentIsDownloadOnly(t *testing.T) {
	r, _, auth, storage, res := resourceFixture(t)
	path := filepath.Join(storage, res.StoragePath)
	if err := os.WriteFile(path, []byte("<!DOCTYPE html><script>alert(1)</script>"), 0600); err != nil {
		t.Fatal(err)
	}
	rr := requestResource(r, "GET", fmt.Sprintf("/api/resources/%d/content", res.ID), auth)
	if rr.Code != 200 || !strings.HasPrefix(rr.Header().Get("Content-Type"), "text/html") || !strings.HasPrefix(rr.Header().Get("Content-Disposition"), "attachment") || rr.Header().Get("Content-Security-Policy") != "sandbox" {
		t.Errorf("unsafe active content: %d %s", rr.Code, rr.Header())
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	rr = requestResource(r, "DELETE", fmt.Sprintf("/api/resources/%d", res.ID), auth)
	if rr.Code != 200 {
		t.Errorf("missing file cleanup=%d %s", rr.Code, rr.Body.String())
	}
	if _, err := models.GetResource(res.ID); err == nil {
		t.Error("missing file record remains")
	}
}

func TestConcurrentResourceDeleteDoesNotRestoreAnOrphan(t *testing.T) {
	r, _, auth, storage, res := resourceFixture(t)
	// Keep the first transaction in flight while other delete requests arrive.
	if _, err := database.DB.Exec(`CREATE TRIGGER slow_delete BEFORE DELETE ON resources BEGIN
		SELECT sum(x) FROM (WITH RECURSIVE count(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM count WHERE x < 300000) SELECT x FROM count);
	END`); err != nil {
		t.Fatal(err)
	}
	start := make(chan struct{})
	var workers sync.WaitGroup
	for i := 0; i < 12; i++ {
		workers.Add(1)
		go func() {
			defer workers.Done()
			<-start
			rr := requestResource(r, "DELETE", fmt.Sprintf("/api/resources/%d", res.ID), auth)
			if rr.Code != 200 && rr.Code != 404 {
				t.Errorf("concurrent delete=%d %s", rr.Code, rr.Body.String())
			}
		}()
	}
	close(start)
	workers.Wait()
	if _, err := os.Stat(filepath.Join(storage, res.StoragePath)); !os.IsNotExist(err) {
		t.Errorf("orphan restored after deletion: %v", err)
	}
	if _, err := models.GetResource(res.ID); err == nil {
		t.Error("record remains")
	}
}
