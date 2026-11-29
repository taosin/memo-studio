package handlers

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"memo-studio/backend/models"

	"github.com/gin-gonic/gin"
)

// ImportNoteItem 单条导入笔记结构
type ImportNoteItem struct {
	Title       *string    `json:"title"`
	Content     string     `json:"content"`
	Tags        ImportTags `json:"tags"`
	Pinned      bool       `json:"pinned"`
	ContentType string     `json:"content_type"`
	CreatedAt   *time.Time `json:"created_at"`
	UpdatedAt   *time.Time `json:"updated_at"`
	// These identify records in the source database, never in the importing account.
	Resources   []json.RawMessage `json:"resources"`
	ResourceIDs []json.RawMessage `json:"resource_ids"`
	NotebookIDs []json.RawMessage `json:"notebook_ids"`
}

// ImportTags accepts both simple text imports and the objects in a JSON export.
type ImportTags []string

func (tags *ImportTags) UnmarshalJSON(data []byte) error {
	var items []json.RawMessage
	if err := json.Unmarshal(data, &items); err != nil {
		return err
	}
	names := make([]string, 0, len(items))
	for _, item := range items {
		var name string
		if len(item) > 0 && item[0] == '"' {
			if err := json.Unmarshal(item, &name); err != nil {
				return err
			}
		} else {
			var tag struct {
				Name *string `json:"name"`
			}
			if err := json.Unmarshal(item, &tag); err != nil || tag.Name == nil {
				return fmt.Errorf("标签必须是字符串或包含 name 的对象")
			}
			name = *tag.Name
		}
		names = append(names, name)
	}
	*tags = names
	return nil
}

// ImportRequest 导入请求体
type ImportRequest struct {
	Notes []ImportNoteItem `json:"notes"`
}

// ImportNotes POST /api/import
func ImportNotes(c *gin.Context) {
	userID, ok := mustUserID(c)
	if !ok {
		return
	}
	var req ImportRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "请求参数错误: " + err.Error()})
		return
	}
	if req.Notes == nil {
		req.Notes = []ImportNoteItem{}
	}
	if len(req.Notes) > 2000 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "单次导入最多 2000 条笔记"})
		return
	}
	created := 0
	failed := 0
	warnings := []string{}
	itemErrors := []gin.H{}
	for index, item := range req.Notes {
		if len(warnings) == 0 && (len(item.Resources) > 0 || len(item.ResourceIDs) > 0 || len(item.NotebookIDs) > 0) {
			warnings = append(warnings, "文本导入不恢复附件文件和笔记本分类，请重新上传附件并整理分类")
		}
		title := ""
		if item.Title != nil {
			title = *item.Title
		}
		if strings.TrimSpace(title) == "" && strings.TrimSpace(item.Content) == "" {
			failed++
			itemErrors = append(itemErrors, gin.H{"index": index + 1, "message": "标题和正文不能同时为空"})
			continue
		}
		if item.Title == nil {
			contentRunes := []rune(strings.TrimSpace(item.Content))
			if len(contentRunes) > 77 {
				title = string(contentRunes[:77]) + "..."
			} else {
				title = string(contentRunes)
			}
		}
		contentType := strings.TrimSpace(item.ContentType)
		if contentType == "" {
			contentType = "markdown"
		}
		if contentType != "markdown" || (item.CreatedAt != nil && item.CreatedAt.IsZero()) || (item.UpdatedAt != nil && item.UpdatedAt.IsZero()) {
			failed++
			itemErrors = append(itemErrors, gin.H{"index": index + 1, "message": "内容类型或时间无效，仅支持 markdown 和有效时间"})
			continue
		}
		err := models.CreateImportedNote(userID, models.NoteImport{
			Title: title, Content: item.Content, Tags: item.Tags,
			Pinned: item.Pinned, ContentType: contentType,
			CreatedAt: item.CreatedAt, UpdatedAt: item.UpdatedAt,
		})
		if err != nil {
			failed++
			itemErrors = append(itemErrors, gin.H{"index": index + 1, "message": "保存失败，请稍后重试该条笔记"})
			continue
		}
		created++
	}
	c.JSON(http.StatusOK, gin.H{
		"created":  created,
		"failed":   failed,
		"total":    len(req.Notes),
		"warnings": warnings,
		"errors":   itemErrors,
	})
}
