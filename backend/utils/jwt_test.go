package utils

import (
	"encoding/hex"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

func TestParseTokenAcceptsOnlyHS256WithExpiry(t *testing.T) {
	for _, method := range []jwt.SigningMethod{jwt.SigningMethodHS256, jwt.SigningMethodHS384, jwt.SigningMethodHS512} {
		t.Run(method.Alg(), func(t *testing.T) {
			claims := Claims{UserID: 1, RegisteredClaims: jwt.RegisteredClaims{ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour))}}
			signed, err := jwt.NewWithClaims(method, claims).SignedString(jwtSecret)
			if err != nil {
				t.Fatal(err)
			}
			_, err = ParseToken(signed)
			if method == jwt.SigningMethodHS256 && err != nil {
				t.Errorf("valid token rejected: %v", err)
			}
			if method != jwt.SigningMethodHS256 && err == nil {
				t.Error("unexpected signature algorithm accepted")
			}
		})
	}
	for _, expiry := range []*jwt.NumericDate{nil, jwt.NewNumericDate(time.Now().Add(-time.Hour))} {
		signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, Claims{UserID: 1, RegisteredClaims: jwt.RegisteredClaims{ExpiresAt: expiry}}).SignedString(jwtSecret)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := ParseToken(signed); err == nil {
			t.Errorf("missing or expired expiry accepted: %v", expiry)
		}
	}
}

func TestLegacyTokenDefaultsToInitialPasswordVersion(t *testing.T) {
	signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"user_id": 1, "username": "legacyuser", "exp": time.Now().Add(time.Hour).Unix(),
	}).SignedString(jwtSecret)
	if err != nil {
		t.Fatal(err)
	}
	claims, err := ParseToken(signed)
	if err != nil || claims.TokenVersion != 0 {
		t.Fatalf("legacy token must use initial password version: claims=%+v error=%v", claims, err)
	}
}

func TestJWTStartupConfiguration(t *testing.T) {
	if os.Getenv("MEMO_JWT_CONFIG_CHILD") == "1" {
		fmt.Println("configured-key=" + hex.EncodeToString(jwtSecret))
		return
	}
	base := make([]string, 0)
	for _, entry := range os.Environ() {
		if !strings.HasPrefix(entry, "MEMO_JWT_SECRET=") && !strings.HasPrefix(entry, "MEMO_ENV=") && !strings.HasPrefix(entry, "GIN_MODE=") {
			base = append(base, entry)
		}
	}
	run := func(mode, ginMode, secret string) (string, error) {
		cmd := exec.Command(os.Args[0], "-test.run=^TestJWTStartupConfiguration$")
		cmd.Env = append(append([]string{}, base...), "MEMO_JWT_CONFIG_CHILD=1", "MEMO_ENV="+mode, "GIN_MODE="+ginMode, "MEMO_JWT_SECRET="+secret)
		out, err := cmd.CombinedOutput()
		return string(out), err
	}
	for _, tc := range []struct{ mode, ginMode, secret string }{
		{"production", "", ""}, {"", "release", ""}, {"production", "", "change-me"},
		{"production", "", "memo-studio-secret-key-change-in-production"}, {"production", "", "short-key"},
	} {
		if out, err := run(tc.mode, tc.ginMode, tc.secret); err == nil || !strings.Contains(out, "MEMO_JWT_SECRET") {
			t.Errorf("insecure production config accepted: mode=%q gin=%q output=%s error=%v", tc.mode, tc.ginMode, out, err)
		}
	}
	if out, err := run("production", "release", "a-distinct-test-key-at-least-32-bytes-long"); err != nil {
		t.Errorf("secure production config rejected: %s %v", out, err)
	}
	first, firstErr := run("development", "", "")
	second, secondErr := run("development", "", "")
	if firstErr != nil || secondErr != nil || first == second {
		t.Errorf("development fallback should be random per process: first=%q second=%q errors=%v,%v", first, second, firstErr, secondErr)
	}
}
