package models

import (
	"database/sql"
	"strings"

	"memo-studio/backend/database"
)

// hydrateNotes reads associations after the caller has closed its note cursor.
// A batch stays below SQLite's conservative 999-parameter limit and retains the
// original note ordering. Corrupt links cannot disclose another user's metadata.
func hydrateNotes(notes []Note) error {
	const batchSize = 500
	byID := make(map[int]*Note, len(notes))
	for i := range notes {
		notes[i].Tags = nil
		notes[i].Resources = nil
		notes[i].NotebookIDs = nil
		byID[notes[i].ID] = &notes[i]
	}
	for start := 0; start < len(notes); start += batchSize {
		end := start + batchSize
		if end > len(notes) {
			end = len(notes)
		}
		args := make([]any, end-start)
		for i, note := range notes[start:end] {
			args[i] = note.ID
		}
		placeholders := strings.TrimSuffix(strings.Repeat("?,", len(args)), ",")
		if err := readAssociations(`
			SELECT nt.note_id, t.id, t.user_id, t.name, t.color, t.created_at
			FROM note_tags nt JOIN tags t ON t.id = nt.tag_id
			JOIN notes n ON n.id = nt.note_id AND n.user_id = t.user_id
			WHERE nt.note_id IN (`+placeholders+`) ORDER BY nt.note_id, t.id`, args,
			func(rows *sql.Rows) error {
				var noteID int
				var tag Tag
				if err := rows.Scan(&noteID, &tag.ID, &tag.UserID, &tag.Name, &tag.Color, &tag.CreatedAt); err != nil {
					return err
				}
				byID[noteID].Tags = append(byID[noteID].Tags, tag)
				return nil
			}); err != nil {
			return err
		}
		if err := readAssociations(`
			SELECT nr.note_id, r.id, r.user_id, r.filename, r.storage_path, r.mime_type, r.size, r.sha256, r.created_at
			FROM note_resources nr JOIN resources r ON r.id = nr.resource_id
			JOIN notes n ON n.id = nr.note_id AND n.user_id = r.user_id
			WHERE nr.note_id IN (`+placeholders+`) ORDER BY nr.note_id, r.created_at, r.id`, args,
			func(rows *sql.Rows) error {
				var noteID int
				var resource Resource
				if err := rows.Scan(&noteID, &resource.ID, &resource.UserID, &resource.Filename, &resource.StoragePath, &resource.MimeType, &resource.Size, &resource.Sha256, &resource.CreatedAt); err != nil {
					return err
				}
				resource.StoragePath = normalizeStoragePath(resource.StoragePath)
				resource.URL = resourceURL(resource.ID)
				byID[noteID].Resources = append(byID[noteID].Resources, resource)
				return nil
			}); err != nil {
			return err
		}
		if err := readAssociations(`
			SELECT nn.note_id, nb.id FROM note_notebooks nn
			JOIN notebooks nb ON nb.id = nn.notebook_id
			JOIN notes n ON n.id = nn.note_id AND n.user_id = nb.user_id
			WHERE nn.note_id IN (`+placeholders+`) ORDER BY nn.note_id, nb.id`, args,
			func(rows *sql.Rows) error {
				var noteID, notebookID int
				if err := rows.Scan(&noteID, &notebookID); err != nil {
					return err
				}
				byID[noteID].NotebookIDs = append(byID[noteID].NotebookIDs, notebookID)
				return nil
			}); err != nil {
			return err
		}
	}
	return nil
}

func readAssociations(query string, args []any, consume func(*sql.Rows) error) error {
	rows, err := database.DB.Query(query, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		if err := consume(rows); err != nil {
			return err
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	return rows.Close()
}
