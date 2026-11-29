package utils

import (
	"crypto/rand"
	"os"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

var jwtSecret []byte

func init() {
	secret := os.Getenv("MEMO_JWT_SECRET")
	trimmed := strings.TrimSpace(secret)
	production := strings.EqualFold(strings.TrimSpace(os.Getenv("MEMO_ENV")), "production") || strings.EqualFold(strings.TrimSpace(os.Getenv("GIN_MODE")), "release")
	if production && (len(trimmed) < 32 || trimmed == "memo-studio-secret-key-change-in-production") {
		panic("MEMO_JWT_SECRET must be a private random key of at least 32 bytes in production")
	}
	if trimmed != "" {
		jwtSecret = []byte(secret)
		return
	}
	// Development sessions last only for this process unless a persistent key is configured.
	jwtSecret = make([]byte, 32)
	if _, err := rand.Read(jwtSecret); err != nil {
		panic("cannot initialize MEMO_JWT_SECRET: " + err.Error())
	}
}

type Claims struct {
	UserID       int    `json:"user_id"`
	Username     string `json:"username"`
	IsAdmin      bool   `json:"is_admin"`
	TokenVersion int    `json:"token_version"`
	jwt.RegisteredClaims
}

// GenerateToken 生成 JWT token
func GenerateToken(userID int, username string, isAdmin bool) (string, error) {
	return GenerateTokenWithVersion(userID, username, isAdmin, 0)
}

// GenerateTokenWithVersion binds a session to the password version verified at login.
func GenerateTokenWithVersion(userID int, username string, isAdmin bool, tokenVersion int) (string, error) {
	claims := Claims{
		UserID:       userID,
		Username:     username,
		IsAdmin:      isAdmin,
		TokenVersion: tokenVersion,
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(24 * time.Hour)),
			IssuedAt:  jwt.NewNumericDate(time.Now()),
		},
	}

	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	return token.SignedString(jwtSecret)
}

// ParseToken 解析 JWT token
func ParseToken(tokenString string) (*Claims, error) {
	token, err := jwt.ParseWithClaims(tokenString, &Claims{}, func(token *jwt.Token) (interface{}, error) {
		return jwtSecret, nil
	}, jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}), jwt.WithExpirationRequired())

	if err != nil {
		return nil, err
	}

	if claims, ok := token.Claims.(*Claims); ok && token.Valid {
		return claims, nil
	}

	return nil, jwt.ErrSignatureInvalid
}
