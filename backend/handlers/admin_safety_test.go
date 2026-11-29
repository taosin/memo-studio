package handlers_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"memo-studio/backend/database"
	"memo-studio/backend/models"
)

func TestLastAdministratorCannotBeDemotedOrDeletedAfterRename(t *testing.T) {
	for _, action := range []string{"demote", "delete"} {
		t.Run(action, func(t *testing.T) {
			r, adminID, _ := setup(t)
			auth := authHeader(t, adminID, "admin", true)
			rr := doJSON(t, r, http.MethodPut, "/api/users/"+itoa(adminID), auth, map[string]any{"username": "renamed-admin", "is_admin": true})
			if rr.Code != http.StatusOK {
				t.Fatalf("rename: %d %s", rr.Code, rr.Body.String())
			}
			if action == "demote" {
				rr = doJSON(t, r, http.MethodPut, "/api/users/"+itoa(adminID), auth, map[string]any{"username": "should-not-save", "email": "changed@example.com", "is_admin": false})
			} else {
				rr = doJSON(t, r, http.MethodDelete, "/api/users/"+itoa(adminID), auth, nil)
			}
			if rr.Code != http.StatusConflict {
				t.Errorf("last administrator removal status=%d want=409 body=%s", rr.Code, rr.Body.String())
			}
			if !strings.Contains(rr.Body.String(), "至少保留一位管理员") {
				t.Errorf("missing actionable error: %s", rr.Body.String())
			}
			user, err := models.GetUserByID(adminID)
			if err != nil || !user.IsAdmin || user.Username != "renamed-admin" || user.Email != "" {
				t.Errorf("rejected mutation changed sole administrator: %+v %v", user, err)
			}
			if rr := doJSON(t, r, http.MethodGet, "/api/users", auth, nil); rr.Code != http.StatusOK {
				t.Errorf("last administrator lost access: %d", rr.Code)
			}
		})
	}
}

func TestAdministratorGuardAllowsOrdinaryAndSurplusAdminChanges(t *testing.T) {
	r, adminID, _ := setup(t)
	auth := authHeader(t, adminID, "admin", true)
	ordinary, err := models.CreateUser("ordinary", "Password123!", "")
	if err != nil {
		t.Fatal(err)
	}
	rr := doJSON(t, r, http.MethodPut, "/api/users/"+itoa(ordinary.ID), auth, map[string]any{"username": "ordinary-renamed", "is_admin": false})
	if rr.Code != http.StatusOK {
		t.Fatalf("ordinary update: %d %s", rr.Code, rr.Body.String())
	}
	rr = doJSON(t, r, http.MethodDelete, "/api/users/"+itoa(ordinary.ID), auth, nil)
	if rr.Code != http.StatusOK {
		t.Fatalf("ordinary delete: %d %s", rr.Code, rr.Body.String())
	}
	second, err := models.AdminCreateUser(models.CreateUserInput{Username: "second-admin", Password: "Password123!", IsAdmin: true})
	if err != nil {
		t.Fatal(err)
	}
	rr = doJSON(t, r, http.MethodPut, "/api/users/"+itoa(second.ID), auth, map[string]any{"username": second.Username, "is_admin": false})
	if rr.Code != http.StatusOK {
		t.Fatalf("surplus admin demote: %d %s", rr.Code, rr.Body.String())
	}
	rr = doJSON(t, r, http.MethodPut, "/api/users/"+itoa(second.ID), auth, map[string]any{"username": second.Username, "is_admin": true})
	if rr.Code != http.StatusOK {
		t.Fatalf("promote: %d %s", rr.Code, rr.Body.String())
	}
	secondAuth := authHeader(t, second.ID, second.Username, true)
	// The original name is not a special deletion lock when another administrator exists.
	rr = doJSON(t, r, http.MethodDelete, "/api/users/"+itoa(adminID), secondAuth, nil)
	if rr.Code != http.StatusOK {
		t.Fatalf("surplus original admin delete: %d %s", rr.Code, rr.Body.String())
	}
	rr = doJSON(t, r, http.MethodGet, "/api/users", secondAuth, nil)
	if rr.Code != http.StatusOK {
		t.Fatalf("remaining admin access: %d", rr.Code)
	}
	var users []models.User
	if err := json.Unmarshal(rr.Body.Bytes(), &users); err != nil {
		t.Fatal(err)
	}
	if len(users) != 1 || users[0].ID != second.ID || !users[0].IsAdmin {
		t.Errorf("unexpected remaining users: %+v", users)
	}
}

func TestConcurrentAdministratorRemovalPreservesOneAdministrator(t *testing.T) {
	for _, actions := range [][2]string{{"demote", "demote"}, {"delete", "delete"}, {"demote", "delete"}} {
		t.Run(actions[0]+"-"+actions[1], func(t *testing.T) {
			r, firstID, _ := setup(t)
			first, err := models.AdminUpdateUser(firstID, "first-admin", "", true)
			if err != nil {
				t.Fatal(err)
			}
			second, err := models.AdminCreateUser(models.CreateUserInput{Username: "second-admin", Password: "Password123!", IsAdmin: true})
			if err != nil {
				t.Fatal(err)
			}
			users := []*models.User{first, second}
			auth := []string{authHeader(t, first.ID, first.Username, true), authHeader(t, second.ID, second.Username, true)}
			start := make(chan struct{})
			results := make(chan int, 2)
			for index, action := range actions {
				go func(index int, action string) {
					<-start
					path := "/api/users/" + itoa(users[index].ID)
					if action == "delete" {
						results <- doJSON(t, r, http.MethodDelete, path, auth[index], nil).Code
					} else {
						results <- doJSON(t, r, http.MethodPut, path, auth[index], map[string]any{"username": users[index].Username, "is_admin": false}).Code
					}
				}(index, action)
			}
			close(start)
			statuses := []int{<-results, <-results}
			if !((statuses[0] == http.StatusOK && statuses[1] == http.StatusConflict) || (statuses[1] == http.StatusOK && statuses[0] == http.StatusConflict)) {
				t.Errorf("concurrent removals statuses=%v, want one success and one conflict", statuses)
			}
			var count int
			if err := database.DB.QueryRow("SELECT COUNT(*) FROM users WHERE is_admin = 1").Scan(&count); err != nil {
				t.Fatal(err)
			}
			if count != 1 {
				t.Errorf("remaining administrators=%d want=1", count)
			}
		})
	}
}

func TestAdministratorMutationsRejectMissingUsers(t *testing.T) {
	r, adminID, _ := setup(t)
	auth := authHeader(t, adminID, "admin", true)
	for _, method := range []string{http.MethodPut, http.MethodDelete} {
		rr := doJSON(t, r, method, "/api/users/999999", auth, map[string]any{"username": "missing", "is_admin": false})
		if rr.Code != http.StatusNotFound {
			t.Errorf("%s missing status=%d body=%s", method, rr.Code, rr.Body.String())
		}
	}
}

func TestNonAdministratorCannotMutateUsers(t *testing.T) {
	r, adminID, _ := setup(t)
	user, err := models.CreateUser("ordinary-user", "Password123!", "")
	if err != nil {
		t.Fatal(err)
	}
	auth := authHeader(t, user.ID, user.Username, false)
	for _, method := range []string{http.MethodPut, http.MethodDelete} {
		rr := doJSON(t, r, method, "/api/users/"+itoa(adminID), auth, map[string]any{"username": "changed", "is_admin": false})
		if rr.Code != http.StatusForbidden {
			t.Errorf("non-administrator %s status=%d body=%s", method, rr.Code, rr.Body.String())
		}
	}
	admin, err := models.GetUserByID(adminID)
	if err != nil || !admin.IsAdmin || admin.Username != "admin" {
		t.Errorf("non-administrator changed protected account: %+v %v", admin, err)
	}
}
