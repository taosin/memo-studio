package models

import (
	"database/sql"
	"errors"
	"fmt"
	"memo-studio/backend/database"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type Resource struct {
	ID          int       `json:"id"`
	UserID      *int      `json:"user_id,omitempty"`
	Filename    string    `json:"filename"`
	StoragePath string    `json:"storage_path"`
	URL         string    `json:"url"`
	MimeType    string    `json:"mime_type"`
	Size        int64     `json:"size"`
	Sha256      string    `json:"sha256"`
	CreatedAt   time.Time `json:"created_at"`
}

func normalizeStoragePath(p string) string {
	p = strings.TrimSpace(p)
	p = strings.TrimPrefix(p, "/")
	return p
}

func resourceURL(id int) string {
	return fmt.Sprintf("/api/resources/%d/content", id)
}

func CreateResource(userID *int, filename, storagePath, mimeType string, size int64, sha256 string) (*Resource, error) {
	var userParam interface{} = nil
	if userID != nil {
		userParam = *userID
	}
	storagePath = normalizeStoragePath(storagePath)

	res, err := database.DB.Exec(
		`INSERT INTO resources (user_id, filename, storage_path, mime_type, size, sha256)
		 VALUES (?, ?, ?, ?, ?, ?)`,
		userParam, filename, storagePath, mimeType, size, sha256,
	)
	if err != nil {
		return nil, err
	}
	id64, err := res.LastInsertId()
	if err != nil {
		return nil, err
	}
	return GetResource(int(id64))
}

func GetResource(id int) (*Resource, error) {
	var r Resource
	var user sql.NullInt64
	err := database.DB.QueryRow(
		`SELECT id, user_id, filename, storage_path, mime_type, size, sha256, created_at
		 FROM resources WHERE id = ?`,
		id,
	).Scan(&r.ID, &user, &r.Filename, &r.StoragePath, &r.MimeType, &r.Size, &r.Sha256, &r.CreatedAt)
	if err != nil {
		return nil, err
	}
	if user.Valid {
		v := int(user.Int64)
		r.UserID = &v
	}
	r.StoragePath = normalizeStoragePath(r.StoragePath)
	r.URL = resourceURL(r.ID)
	return &r, nil
}

func GetResourcesByNoteID(noteID int) ([]Resource, error) {
	rows, err := database.DB.Query(
		`SELECT r.id, r.user_id, r.filename, r.storage_path, r.mime_type, r.size, r.sha256, r.created_at
		 FROM note_resources nr
		 JOIN resources r ON r.id = nr.resource_id
		 WHERE nr.note_id = ?
		 ORDER BY r.created_at ASC, r.id ASC`,
		noteID,
	)
	if err != nil {
		// 兼容：如果旧库没创建 resources 表，这里会报错；上层会返回 500。
		return nil, err
	}
	defer rows.Close()

	var list []Resource
	for rows.Next() {
		var r Resource
		var user sql.NullInt64
		if err := rows.Scan(&r.ID, &user, &r.Filename, &r.StoragePath, &r.MimeType, &r.Size, &r.Sha256, &r.CreatedAt); err != nil {
			return nil, err
		}
		if user.Valid {
			v := int(user.Int64)
			r.UserID = &v
		}
		r.StoragePath = normalizeStoragePath(r.StoragePath)
		r.URL = resourceURL(r.ID)
		list = append(list, r)
	}
	return list, rows.Err()
}

// ListResourcesResult 资源列表项（含总数）
type ListResourcesResult struct {
	Items []Resource `json:"items"`
	Total int        `json:"total"`
}

// ListResourcesByUserID 分页列出当前用户的资源
func ListResourcesByUserID(userID int, limit, offset int) (*ListResourcesResult, error) {
	if limit <= 0 {
		limit = 20
	}
	if limit > 100 {
		limit = 100
	}
	if offset < 0 {
		offset = 0
	}

	var total int
	err := database.DB.QueryRow(
		`SELECT COUNT(*) FROM resources WHERE user_id = ?`,
		userID,
	).Scan(&total)
	if err != nil {
		return nil, err
	}

	rows, err := database.DB.Query(
		`SELECT id, user_id, filename, storage_path, mime_type, size, sha256, created_at
		 FROM resources WHERE user_id = ?
		 ORDER BY created_at DESC, id DESC
		 LIMIT ? OFFSET ?`,
		userID, limit, offset,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var list []Resource
	for rows.Next() {
		var r Resource
		var user sql.NullInt64
		if err := rows.Scan(&r.ID, &user, &r.Filename, &r.StoragePath, &r.MimeType, &r.Size, &r.Sha256, &r.CreatedAt); err != nil {
			return nil, err
		}
		if user.Valid {
			v := int(user.Int64)
			r.UserID = &v
		}
		r.StoragePath = normalizeStoragePath(r.StoragePath)
		r.URL = resourceURL(r.ID)
		list = append(list, r)
	}
	if list == nil {
		list = []Resource{}
	}
	return &ListResourcesResult{Items: list, Total: total}, rows.Err()
}

func GetResourceByStoragePath(storagePath string, userID int) (*Resource, error) {
	var id int
	if err := database.DB.QueryRow(`SELECT id FROM resources WHERE storage_path = ? AND user_id = ?`, storagePath, userID).Scan(&id); err != nil {
		return nil, err
	}
	return GetResource(id)
}

// ResourceFilePath rejects traversal and symlinks, including links within storage.
func ResourceFilePath(storageDir, relative string) (string, error) {
	if relative == "" || filepath.IsAbs(relative) || strings.Contains(relative, "\\") {
		return "", errors.New("invalid resource path")
	}
	clean := filepath.Clean(filepath.FromSlash(relative))
	if clean == "." || clean == ".." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) {
		return "", errors.New("invalid resource path")
	}
	base, err := filepath.Abs(storageDir)
	if err != nil {
		return "", err
	}
	current := base
	for _, part := range strings.Split(clean, string(filepath.Separator)) {
		current = filepath.Join(current, part)
		info, err := os.Lstat(current)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return "", err
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return "", errors.New("invalid resource path")
		}
	}
	return current, nil
}

var ErrResourceInUse = errors.New("resource is attached to a note")
var ErrResourceCleanupPending = errors.New("private file cleanup pending")

// Filesystem staging and SQLite transactions must not interleave across deletes.
var resourceDeletionMu sync.Mutex

// DeleteResource stages files privately so a failed database mutation can restore
// the original. A cleanup failure is retryable using the same account and ID.
func DeleteResource(id, userID int, storageDir string) error {
	resourceDeletionMu.Lock()
	defer resourceDeletionMu.Unlock()
	// IDs are AUTOINCREMENT; the owner segment is derived only from authentication.
	staged, err := ResourceFilePath(storageDir, fmt.Sprintf(".deleted/u%d/r%d", userID, id))
	if err != nil {
		return err
	}
	tx, err := database.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var relative string
	err = tx.QueryRow(`SELECT storage_path FROM resources WHERE id = ? AND user_id = ?`, id, userID).Scan(&relative)
	if err == sql.ErrNoRows {
		tx.Rollback()
		info, statErr := os.Lstat(staged)
		if os.IsNotExist(statErr) {
			return sql.ErrNoRows
		}
		if statErr != nil {
			return statErr
		}
		if !info.Mode().IsRegular() {
			return ErrResourceCleanupPending
		}
		if err := os.Remove(staged); err != nil {
			return ErrResourceCleanupPending
		}
		return nil
	}
	if err != nil {
		return err
	}
	var references int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM note_resources WHERE resource_id = ?`, id).Scan(&references); err != nil {
		return err
	}
	if references > 0 {
		return ErrResourceInUse
	}
	original, err := ResourceFilePath(storageDir, relative)
	if err != nil {
		return err
	}
	info, err := os.Lstat(original)
	stagedFile := false
	if err == nil {
		if !info.Mode().IsRegular() {
			return errors.New("invalid resource file")
		}
		if err := os.MkdirAll(filepath.Dir(staged), 0700); err != nil {
			return err
		}
		if _, err := os.Lstat(staged); !os.IsNotExist(err) {
			return ErrResourceCleanupPending
		}
		if err := os.Rename(original, staged); err != nil {
			return err
		}
		stagedFile = true
	} else if os.IsNotExist(err) {
		// Recover a prior attempt whose database rollback succeeded but rename did not.
		if info, err := os.Lstat(staged); err == nil {
			if !info.Mode().IsRegular() {
				return ErrResourceCleanupPending
			}
			stagedFile = true
		} else if !os.IsNotExist(err) {
			return err
		}
	} else {
		return err
	}
	rollbackFile := func() {
		if stagedFile {
			_ = os.Rename(staged, original)
		}
	}
	if _, err := tx.Exec(`DELETE FROM resources WHERE id = ? AND user_id = ?`, id, userID); err != nil {
		rollbackFile()
		return err
	}
	if err := tx.Commit(); err != nil {
		rollbackFile()
		return err
	}
	if stagedFile {
		if err := os.Remove(staged); err != nil {
			return ErrResourceCleanupPending
		}
	}
	return nil
}
