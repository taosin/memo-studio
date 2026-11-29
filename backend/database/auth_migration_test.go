package database_test

import (
	"database/sql"
	"path/filepath"
	"testing"

	"memo-studio/backend/database"
)

func TestSessionVersionMigrationPreservesUsersAndRevokesOnPasswordReset(t *testing.T) {
	path := filepath.Join(t.TempDir(), "legacy.db")
	legacy, err := sql.Open("sqlite3", path)
	if err != nil {
		t.Fatal(err)
	}
	_, err = legacy.Exec(`CREATE TABLE users (
		id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL,
		email TEXT, is_admin INTEGER NOT NULL DEFAULT 0, must_change_password INTEGER NOT NULL DEFAULT 0,
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP
	); INSERT INTO users (username, password, email, is_admin) VALUES ('legacyuser', 'existing-hash', 'old@example.com', 1);
	PRAGMA user_version = 8;`)
	if err != nil {
		t.Fatal(err)
	}
	if err := legacy.Close(); err != nil {
		t.Fatal(err)
	}
	t.Setenv("MEMO_DB_PATH", path)
	for pass := 0; pass < 2; pass++ {
		if err := database.Init(); err != nil {
			t.Fatal(err)
		}
		var username, password, email string
		var version, admin int
		err := database.DB.QueryRow("SELECT username, password, email, is_admin, token_version FROM users WHERE id = 1").Scan(&username, &password, &email, &admin, &version)
		if err != nil {
			t.Fatal(err)
		}
		if username != "legacyuser" || password != "existing-hash" || email != "old@example.com" || admin != 1 || version != 0 {
			t.Fatalf("migration changed user: %q %q %q %d %d", username, password, email, admin, version)
		}
		if pass == 0 {
			if err := database.DB.Close(); err != nil {
				t.Fatal(err)
			}
		}
	}
	t.Cleanup(func() { database.DB.Close() })
	for _, password := range []string{"reset-hash", "second-reset-hash"} {
		if _, err := database.DB.Exec("UPDATE users SET password = ? WHERE id = 1", password); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := database.DB.Exec("UPDATE users SET password = password, email = 'new@example.com' WHERE id = 1"); err != nil {
		t.Fatal(err)
	}
	var version int
	if err := database.DB.QueryRow("SELECT token_version FROM users WHERE id = 1").Scan(&version); err != nil {
		t.Fatal(err)
	}
	if version != 2 {
		t.Errorf("password resets should each revoke once, got version %d", version)
	}
}
