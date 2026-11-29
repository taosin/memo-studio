package models

import (
	"strings"
	"time"

	"memo-studio/backend/database"
)

// ListNotesForExport has its own cap so the ordinary memo list stays bounded.
// Only explicitly owned notes belong in an account's export.
func ListNotesForExport(userID, limit int) ([]Note, error) {
	if limit <= 0 {
		limit = 500
	}
	if limit > 2000 {
		limit = 2000
	}
	rows, err := database.DB.Query(`
		SELECT id, user_id, title, content, pinned, content_type, created_at, updated_at
		FROM notes WHERE user_id = ?
		ORDER BY pinned DESC, created_at DESC, id DESC LIMIT ?`, userID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	notes := make([]Note, 0)
	for rows.Next() {
		var note Note
		var owner int
		if err := rows.Scan(&note.ID, &owner, &note.Title, &note.Content, &note.Pinned, &note.ContentType, &note.CreatedAt, &note.UpdatedAt); err != nil {
			return nil, err
		}
		note.UserID = &owner
		notes = append(notes, note)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if err := rows.Close(); err != nil {
		return nil, err
	}
	if err := hydrateNotes(notes); err != nil {
		return nil, err
	}
	return notes, nil
}

// NoteImport contains portable text metadata, never source database IDs.
type NoteImport struct {
	Title       string
	Content     string
	Tags        []string
	Pinned      bool
	ContentType string
	CreatedAt   *time.Time
	UpdatedAt   *time.Time
}

// CreateImportedNote writes a note and its user-owned tags atomically.
func CreateImportedNote(userID int, note NoteImport) error {
	createdAt := time.Now().UTC()
	if note.CreatedAt != nil {
		createdAt = *note.CreatedAt
	}
	updatedAt := createdAt
	if note.UpdatedAt != nil {
		updatedAt = *note.UpdatedAt
	}
	tx, err := database.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	result, err := tx.Exec(`
		INSERT INTO notes (user_id, title, content, pinned, content_type, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)`, userID, note.Title, note.Content, note.Pinned, note.ContentType, createdAt, updatedAt)
	if err != nil {
		return err
	}
	noteID, err := result.LastInsertId()
	if err != nil {
		return err
	}
	seen := map[string]bool{}
	for _, tagName := range note.Tags {
		tagName = strings.TrimSpace(tagName)
		if tagName == "" || seen[tagName] {
			continue
		}
		seen[tagName] = true
		if _, err := tx.Exec(`INSERT INTO tags (user_id, name, color) VALUES (?, ?, '#3b82f6')
			ON CONFLICT(user_id, name) DO NOTHING`, userID, tagName); err != nil {
			return err
		}
		var tagID int
		if err := tx.QueryRow(`SELECT id FROM tags WHERE user_id = ? AND name = ?`, userID, tagName).Scan(&tagID); err != nil {
			return err
		}
		if _, err := tx.Exec(`INSERT INTO note_tags (note_id, tag_id) VALUES (?, ?)`, noteID, tagID); err != nil {
			return err
		}
	}
	return tx.Commit()
}
