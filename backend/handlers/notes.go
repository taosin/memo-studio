package handlers

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"

	"memo-studio/backend/database"
	"memo-studio/backend/models"

	"github.com/gin-gonic/gin"
)

// normalizeString 将 interface{} 转换为字符串，处理各种类型
func normalizeString(v interface{}) string {
	if v == nil {
		return ""
	}

	switch val := v.(type) {
	case string:
		// 检查是否是错误的 "[object Object]" 字符串（完全匹配）
		if val == "[object Object]" || val == "[object object]" {
			return ""
		}
		// 正常字符串直接返回
		return val
	case []byte:
		str := string(val)
		if str == "[object Object]" || str == "[object object]" {
			return ""
		}
		return str
	case map[string]interface{}:
		// 如果是对象，尝试提取常见字段（允许空字符串）
		if content, ok := val["content"].(string); ok {
			if content != "[object Object]" && content != "[object object]" {
				return content
			}
		}
		if text, ok := val["text"].(string); ok {
			if text != "[object Object]" && text != "[object object]" {
				return text
			}
		}
		if value, ok := val["value"].(string); ok {
			if value != "[object Object]" && value != "[object object]" {
				return value
			}
		}
		// 如果对象中没有这些字段，尝试转换为 JSON 字符串
		jsonBytes, err := json.Marshal(val)
		if err == nil {
			jsonStr := string(jsonBytes)
			// 如果转换后的 JSON 是 "[object Object]"，返回空
			if jsonStr == `"[object Object]"` || jsonStr == `"[object object]"` {
				return ""
			}
			return jsonStr
		}
		return ""
	default:
		// 其他类型，尝试转换为字符串
		// 对于实现了 Stringer 接口的类型
		if str, ok := val.(fmt.Stringer); ok {
			result := str.String()
			if result == "[object Object]" || result == "[object object]" {
				return ""
			}
			return result
		}
		// 尝试 JSON 序列化
		jsonBytes, err := json.Marshal(val)
		if err == nil {
			jsonStr := string(jsonBytes)
			// 移除 JSON 字符串的引号（如果是字符串类型）
			if len(jsonStr) > 2 && jsonStr[0] == '"' && jsonStr[len(jsonStr)-1] == '"' {
				jsonStr = jsonStr[1 : len(jsonStr)-1]
			}
			if jsonStr == "[object Object]" || jsonStr == "[object object]" {
				return ""
			}
			return jsonStr
		}
		// 如果都失败了，使用 fmt.Sprintf 作为最后手段
		result := fmt.Sprintf("%v", val)
		if result == "[object Object]" || result == "[object object]" {
			return ""
		}
		return result
	}
}

type BatchDeleteRequest struct {
	IDs []int `json:"ids" binding:"required"`
}

type UpdateTagRequest struct {
	Name  string `json:"name" binding:"required"`
	Color string `json:"color"`
}

type MergeTagsRequest struct {
	SourceID int `json:"sourceId" binding:"required"`
	TargetID int `json:"targetId" binding:"required"`
}

type CreateTagRequest struct {
	Name  string `json:"name" binding:"required"`
	Color string `json:"color"`
}

func mustUserID(c *gin.Context) (int, bool) {
	uidAny, ok := c.Get("userID")
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "未认证"})
		return 0, false
	}
	uid, ok := uidAny.(int)
	if !ok || uid <= 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "未认证"})
		return 0, false
	}
	return uid, true
}

func ensureNoteOwned(c *gin.Context, noteID int, userID int) bool {
	var owner sql.NullInt64
	err := database.DB.QueryRow("SELECT user_id FROM notes WHERE id = ?", noteID).Scan(&owner)
	if err != nil {
		if err == sql.ErrNoRows {
			c.JSON(http.StatusNotFound, gin.H{"error": "笔记不存在"})
			return false
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "查询失败: " + err.Error()})
		return false
	}
	if !owner.Valid || int(owner.Int64) != userID {
		c.JSON(http.StatusNotFound, gin.H{"error": "笔记不存在"})
		return false
	}
	return true
}

// GetNotes 获取所有笔记
func GetNotes(c *gin.Context) {
	userID, ok := mustUserID(c)
	if !ok {
		return
	}
	notes, err := models.ListMemos(models.MemoQuery{
		Limit:  200,
		Offset: 0,
		UserID: &userID,
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "获取笔记列表失败: " + err.Error()})
		return
	}

	// 确保返回数组（即使为空）
	if notes == nil {
		notes = []models.Note{}
	}

	c.JSON(http.StatusOK, notes)
}

// GetNote 获取单个笔记
func GetNote(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "无效的笔记ID"})
		return
	}
	userID, ok := mustUserID(c)
	if !ok {
		return
	}
	if !ensureNoteOwned(c, id, userID) {
		return
	}

	note, err := models.GetNote(id)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "笔记不存在"})
		return
	}

	c.JSON(http.StatusOK, note)
}

// normalizeLegacyMemoRequest preserves the legacy object-valued text fields while
// leaving omitted metadata and all other fields for the current memo handlers.
func normalizeLegacyMemoRequest(c *gin.Context) bool {
	var req map[string]json.RawMessage
	if err := c.ShouldBindJSON(&req); err != nil || req == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "请求参数错误"})
		return false
	}
	for _, field := range []string{"title", "content"} {
		raw, exists := req[field]
		if !exists || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
			continue
		}
		var value interface{}
		if err := json.Unmarshal(raw, &value); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "请求参数错误"})
			return false
		}
		req[field], _ = json.Marshal(normalizeString(value))
	}
	body, err := json.Marshal(req)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "请求参数错误"})
		return false
	}
	c.Request.Body = io.NopCloser(bytes.NewReader(body))
	c.Request.ContentLength = int64(len(body))
	return true
}

// CreateNote keeps the old endpoint's text compatibility and shares validation,
// ownership checks and metadata semantics with the current memo API.
func CreateNote(c *gin.Context) {
	if normalizeLegacyMemoRequest(c) {
		CreateMemo(c)
	}
}

func UpdateNote(c *gin.Context) {
	if normalizeLegacyMemoRequest(c) {
		UpdateMemo(c)
	}
}

// DeleteNote 删除笔记
func DeleteNote(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "无效的笔记ID"})
		return
	}
	userID, ok := mustUserID(c)
	if !ok {
		return
	}
	if !ensureNoteOwned(c, id, userID) {
		return
	}

	err = models.DeleteNote(id)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "删除笔记失败: " + err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"success": true, "message": "笔记已删除"})
}

// DeleteNotes 批量删除笔记
func DeleteNotes(c *gin.Context) {
	var req BatchDeleteRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "请求参数错误: " + err.Error()})
		return
	}

	if len(req.IDs) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "请选择要删除的笔记"})
		return
	}
	userID, ok := mustUserID(c)
	if !ok {
		return
	}
	// 按 user_id 过滤删除
	placeholders := strings.Repeat("?,", len(req.IDs))
	placeholders = strings.TrimSuffix(placeholders, ",")
	args := make([]interface{}, 0, len(req.IDs)+1)
	args = append(args, userID)
	for _, id := range req.IDs {
		args = append(args, id)
	}
	result, err := database.DB.Exec("DELETE FROM notes WHERE user_id = ? AND id IN ("+placeholders+")", args...)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "批量删除笔记失败: " + err.Error()})
		return
	}
	deleted, err := result.RowsAffected()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "获取删除数量失败: " + err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "deleted": deleted, "message": "已删除 " + strconv.FormatInt(deleted, 10) + " 条笔记"})
}

// GetTags 获取所有标签
func GetTags(c *gin.Context) {
	uidAny, ok := c.Get("userID")
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "未认证"})
		return
	}
	userID := uidAny.(int)
	// withCount=1 时返回包含计数的标签列表（给侧边栏用）
	if c.Query("withCount") == "1" {
		tags, err := models.GetTagsWithCount(userID)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "获取标签列表失败: " + err.Error()})
			return
		}
		if tags == nil {
			tags = []models.TagWithCount{}
		}
		c.JSON(http.StatusOK, tags)
		return
	}

	tags, err := models.GetAllTags(userID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "获取标签列表失败: " + err.Error()})
		return
	}

	// 确保返回数组（即使为空）
	if tags == nil {
		tags = []models.Tag{}
	}

	c.JSON(http.StatusOK, tags)
}

// CreateTag 创建标签
func CreateTag(c *gin.Context) {
	uidAny, ok := c.Get("userID")
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "未认证"})
		return
	}
	userID := uidAny.(int)
	var req CreateTagRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "请求参数错误: " + err.Error()})
		return
	}
	if strings.TrimSpace(req.Name) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "标签名称不能为空"})
		return
	}

	tag, err := models.CreateTagIfNotExists(strings.TrimSpace(req.Name), userID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "创建标签失败: " + err.Error()})
		return
	}

	// 如果传了 color，则更新一次
	if strings.TrimSpace(req.Color) != "" {
		updated, err := models.UpdateTag(tag.ID, tag.Name, strings.TrimSpace(req.Color), userID)
		if err == nil {
			c.JSON(http.StatusCreated, updated)
			return
		}
	}

	c.JSON(http.StatusCreated, tag)
}

// UpdateTag 更新标签
func UpdateTag(c *gin.Context) {
	userID, ok := mustUserID(c)
	if !ok {
		return
	}
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "无效的标签ID"})
		return
	}
	var req UpdateTagRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "请求参数错误: " + err.Error()})
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "标签名称不能为空"})
		return
	}
	tag, err := models.UpdateTag(id, req.Name, req.Color, userID)
	if err != nil {
		if err == sql.ErrNoRows {
			c.JSON(http.StatusNotFound, gin.H{"error": "标签不存在"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "更新标签失败: " + err.Error()})
		return
	}
	c.JSON(http.StatusOK, tag)
}

// DeleteTag 删除标签
func DeleteTag(c *gin.Context) {
	userID, ok := mustUserID(c)
	if !ok {
		return
	}
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "无效的标签ID"})
		return
	}
	if err := models.DeleteTag(id, userID); err != nil {
		if err == sql.ErrNoRows {
			c.JSON(http.StatusNotFound, gin.H{"error": "标签不存在"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "删除标签失败: " + err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "标签已删除"})
}

// MergeTags 合并标签
func MergeTags(c *gin.Context) {
	userID, ok := mustUserID(c)
	if !ok {
		return
	}
	var req MergeTagsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "请求参数错误: " + err.Error()})
		return
	}
	if req.SourceID <= 0 || req.TargetID <= 0 || req.SourceID == req.TargetID {
		c.JSON(http.StatusBadRequest, gin.H{"error": "请选择两个不同的有效标签"})
		return
	}
	if err := models.MergeTags(req.SourceID, req.TargetID, userID); err != nil {
		if err == sql.ErrNoRows {
			c.JSON(http.StatusNotFound, gin.H{"error": "标签不存在"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "合并标签失败: " + err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "标签合并成功"})
}
