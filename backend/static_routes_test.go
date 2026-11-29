package main

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestProductionStaticEntrypoints(t *testing.T) {
	gin.SetMode(gin.TestMode)
	t.Setenv("GIN_MODE", "release")
	// Router construction does not initialize or access any database. All routes
	// exercised here are public static handlers or unknown API paths.
	r := newRouter()
	for _, method := range []string{http.MethodGet, http.MethodHead} {
		for _, path := range []string{"/", "/index.html", "/notebooks", "/profile", "/admin/users"} {
			t.Run(method+path, func(t *testing.T) {
				rr := httptest.NewRecorder()
				r.ServeHTTP(rr, httptest.NewRequest(method, path, nil))
				if rr.Code != http.StatusOK {
					t.Errorf("status=%d want=200 Location=%q", rr.Code, rr.Header().Get("Location"))
				}
				if !strings.HasPrefix(rr.Header().Get("Content-Type"), "text/html") {
					t.Errorf("Content-Type=%q", rr.Header().Get("Content-Type"))
				}
				if method == http.MethodGet && !strings.Contains(strings.ToLower(rr.Body.String()), "<!doctype html>") {
					t.Errorf("missing HTML document: %q", rr.Body.String())
				}
				if method == http.MethodHead && rr.Body.Len() != 0 {
					t.Errorf("HEAD returned %d body bytes", rr.Body.Len())
				}
			})
		}
	}
}

func TestStaticFilesKeepTheirBytesAndContentTypes(t *testing.T) {
	gin.SetMode(gin.TestMode)
	t.Setenv("GIN_MODE", "release")
	root := t.TempDir()
	files := []struct{ name, content, contentType string }{
		{"index.html", "<!doctype html><html>SPA</html>", "text/html"},
		{"_app/immutable/app.js", "console.log('static asset');", "javascript"},
		{"_app/immutable/app.css", "body { color: green; }", "text/css"},
		{"notebooks/index.html", "<!doctype html><html>Notebook document</html>", "text/html"},
	}
	for _, file := range files {
		filename := filepath.Join(root, filepath.FromSlash(file.name))
		if err := os.MkdirAll(filepath.Dir(filename), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filename, []byte(file.content), 0600); err != nil {
			t.Fatal(err)
		}
	}
	r := newRouterWithStaticFS(os.DirFS(root))
	for _, file := range files {
		for _, method := range []string{http.MethodGet, http.MethodHead} {
			rr := httptest.NewRecorder()
			r.ServeHTTP(rr, httptest.NewRequest(method, "/"+file.name, nil))
			if rr.Code != http.StatusOK || !strings.Contains(rr.Header().Get("Content-Type"), file.contentType) {
				t.Errorf("%s %s status=%d type=%q", method, file.name, rr.Code, rr.Header().Get("Content-Type"))
			}
			if rr.Header().Get("Location") != "" {
				t.Errorf("%s redirected", file.name)
			}
			if method == http.MethodGet && !bytes.Equal(rr.Body.Bytes(), []byte(file.content)) {
				t.Errorf("%s content was replaced", file.name)
			}
			if method == http.MethodHead && rr.Body.Len() != 0 {
				t.Errorf("HEAD %s has body", file.name)
			}
		}
	}
	for _, path := range []string{"/notebooks", "/notebooks/"} {
		rr := httptest.NewRecorder()
		r.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, path, nil))
		if rr.Code != http.StatusOK || !strings.Contains(rr.Body.String(), "Notebook document") {
			t.Errorf("directory index %s status=%d body=%s", path, rr.Code, rr.Body.String())
		}
	}
}

func TestStaticFallbackDoesNotHideMissingAssetsOrAPIs(t *testing.T) {
	gin.SetMode(gin.TestMode)
	t.Setenv("GIN_MODE", "release")
	r := newRouter()
	for _, path := range []string{"/api/missing", "/health/missing", "/_app/missing.js", "/_app/immutable/missing.css", "/missing.js", "/missing.css", "/missing.png"} {
		for _, method := range []string{http.MethodGet, http.MethodHead} {
			rr := httptest.NewRecorder()
			r.ServeHTTP(rr, httptest.NewRequest(method, path, nil))
			if rr.Code != http.StatusNotFound {
				t.Errorf("%s %s status=%d want=404 Location=%q", method, path, rr.Code, rr.Header().Get("Location"))
			}
			if strings.Contains(strings.ToLower(rr.Body.String()), "<!doctype html>") {
				t.Errorf("%s received SPA fallback", path)
			}
		}
	}
	for _, method := range []string{http.MethodPost, http.MethodDelete} {
		rr := httptest.NewRecorder()
		r.ServeHTTP(rr, httptest.NewRequest(method, "/notebooks", nil))
		if rr.Code != http.StatusNotFound {
			t.Errorf("%s route status=%d want=404", method, rr.Code)
		}
	}
}
