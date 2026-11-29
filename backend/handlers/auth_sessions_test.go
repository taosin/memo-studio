package handlers_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
	"memo-studio/backend/database"
	"memo-studio/backend/middleware"
	"memo-studio/backend/models"
)

func loginForSessionTest(t *testing.T, r http.Handler, username, password string) string {
	t.Helper()
	rr := doJSON(t, r, http.MethodPost, "/api/auth/login", "", map[string]string{"username": username, "password": password})
	if rr.Code != http.StatusOK {
		t.Fatalf("login status=%d body=%s", rr.Code, rr.Body.String())
	}
	var response struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(rr.Body.Bytes(), &response); err != nil || response.Token == "" {
		t.Fatalf("invalid login response: %s (%v)", rr.Body.String(), err)
	}
	return "Bearer " + response.Token
}

func TestAuthUsesCurrentUserAndRole(t *testing.T) {
	for _, action := range []string{"demote", "delete", "forged role", "rename", "promote"} {
		t.Run(action, func(t *testing.T) {
			r, adminID, _ := setup(t)
			r.GET("/session-context", middleware.AuthMiddleware(), func(c *gin.Context) {
				c.JSON(http.StatusOK, gin.H{"username": c.GetString("username")})
			})
			user, err := models.AdminCreateUser(models.CreateUserInput{Username: "sessionuser", Password: "sessionpass", IsAdmin: action != "promote" && action != "forged role"})
			if err != nil {
				t.Fatal(err)
			}
			auth := authHeader(t, user.ID, user.Username, action != "promote")
			adminAuth := authHeader(t, adminID, "admin", true)
			wantStatus := http.StatusOK
			switch action {
			case "demote", "promote", "rename":
				newName := user.Username
				if action == "rename" {
					newName = "renameduser"
				}
				rr := doJSON(t, r, http.MethodPut, "/api/users/"+itoa(user.ID), adminAuth, map[string]any{"username": newName, "is_admin": action != "demote"})
				if rr.Code != http.StatusOK {
					t.Fatalf("change user: %d %s", rr.Code, rr.Body.String())
				}
				if action == "demote" {
					wantStatus = http.StatusForbidden
				}
			case "delete":
				rr := doJSON(t, r, http.MethodDelete, "/api/users/"+itoa(user.ID), adminAuth, nil)
				if rr.Code != http.StatusOK {
					t.Fatalf("delete user: %d %s", rr.Code, rr.Body.String())
				}
				wantStatus = http.StatusUnauthorized
			case "forged role":
				wantStatus = http.StatusForbidden
			}
			rr := doJSON(t, r, http.MethodGet, "/api/users", auth, nil)
			if rr.Code != wantStatus {
				t.Errorf("admin access status=%d want=%d body=%s", rr.Code, wantStatus, rr.Body.String())
			}
			rr = doJSON(t, r, http.MethodGet, "/session-context", auth, nil)
			if action == "delete" {
				if rr.Code != http.StatusUnauthorized {
					t.Errorf("deleted user still authorized: %d", rr.Code)
				}
			} else if rr.Code != http.StatusOK {
				t.Errorf("existing user lost regular access: %d", rr.Code)
			} else if action == "rename" {
				var context map[string]string
				if err := json.Unmarshal(rr.Body.Bytes(), &context); err != nil {
					t.Fatal(err)
				}
				if context["username"] != "renameduser" {
					t.Errorf("stale username in context: %v", context)
				}
			}
		})
	}
}

func TestPasswordChangeRevokesOnlyThatUsersSessions(t *testing.T) {
	r, adminID, _ := setup(t)
	user, err := models.CreateUser("sessionuser", "oldpass123", "")
	if err != nil {
		t.Fatal(err)
	}
	auth := loginForSessionTest(t, r, user.Username, "oldpass123")
	legacyAuth := authHeader(t, user.ID, user.Username, false)
	otherAuth := authHeader(t, adminID, "admin", true)
	rr := doJSON(t, r, http.MethodPut, "/api/users/me/password", auth, map[string]string{"old_password": "wrong", "new_password": "newpass123"})
	if rr.Code != http.StatusBadRequest {
		t.Fatalf("wrong password accepted: %d", rr.Code)
	}
	if rr := doJSON(t, r, http.MethodGet, "/api/users/me", auth, nil); rr.Code != http.StatusOK {
		t.Fatal("failed password change revoked valid session")
	}
	rr = doJSON(t, r, http.MethodPut, "/api/users/me/password", auth, map[string]string{"old_password": "oldpass123", "new_password": "newpass123"})
	if rr.Code != http.StatusOK {
		t.Fatalf("change password: %d %s", rr.Code, rr.Body.String())
	}
	for _, stale := range []string{auth, legacyAuth} {
		if rr := doJSON(t, r, http.MethodGet, "/api/users/me", stale, nil); rr.Code != http.StatusUnauthorized {
			t.Errorf("old session survives password change: %d", rr.Code)
		}
	}
	if rr := doJSON(t, r, http.MethodGet, "/api/users/me", otherAuth, nil); rr.Code != http.StatusOK {
		t.Errorf("other user's session revoked: %d", rr.Code)
	}
	if rr := doJSON(t, r, http.MethodPost, "/api/auth/login", "", map[string]string{"username": user.Username, "password": "oldpass123"}); rr.Code != http.StatusUnauthorized {
		t.Errorf("old password still works: %d", rr.Code)
	}
	newAuth := loginForSessionTest(t, r, user.Username, "newpass123")
	if rr := doJSON(t, r, http.MethodGet, "/api/users/me", newAuth, nil); rr.Code != http.StatusOK {
		t.Errorf("new session rejected: %d", rr.Code)
	}
	// A second immediate change must revoke the just-issued session too.
	rr = doJSON(t, r, http.MethodPut, "/api/users/me/password", newAuth, map[string]string{"old_password": "newpass123", "new_password": "newpass456"})
	if rr.Code != http.StatusOK {
		t.Fatalf("second password change: %d %s", rr.Code, rr.Body.String())
	}
	if rr := doJSON(t, r, http.MethodGet, "/api/users/me", newAuth, nil); rr.Code != http.StatusUnauthorized {
		t.Errorf("second password change did not revoke session: %d", rr.Code)
	}
	finalAuth := loginForSessionTest(t, r, user.Username, "newpass456")
	if rr := doJSON(t, r, http.MethodGet, "/api/users/me", finalAuth, nil); rr.Code != http.StatusOK {
		t.Errorf("final session rejected: %d", rr.Code)
	}
}

func TestPasswordResetRevokesExistingSession(t *testing.T) {
	r, _, _ := setup(t)
	user, err := models.CreateUser("resetuser", "oldpass123", "")
	if err != nil {
		t.Fatal(err)
	}
	auth := loginForSessionTest(t, r, user.Username, "oldpass123")
	resetHash, err := bcrypt.GenerateFromPassword([]byte("resetpass123"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := database.DB.Exec("UPDATE users SET password = ? WHERE id = ?", string(resetHash), user.ID); err != nil {
		t.Fatal(err)
	}
	if rr := doJSON(t, r, http.MethodGet, "/api/users/me", auth, nil); rr.Code != http.StatusUnauthorized {
		t.Errorf("old session survives password reset: %d", rr.Code)
	}
	newAuth := loginForSessionTest(t, r, user.Username, "resetpass123")
	if rr := doJSON(t, r, http.MethodGet, "/api/users/me", newAuth, nil); rr.Code != http.StatusOK {
		t.Errorf("reset credentials cannot start session: %d", rr.Code)
	}
}
