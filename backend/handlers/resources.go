package handlers

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"memo-studio/backend/models"

	"github.com/gin-gonic/gin"
)

func mustUserIDForResource(c *gin.Context) (int, bool) {
	v, ok := c.Get("userID")
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "未认证"})
		return 0, false
	}
	id, ok := v.(int)
	if !ok || id <= 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "无效用户"})
		return 0, false
	}
	return id, true
}

const maxUploadSize = 20 << 20 // 20MB

func storageBaseDir() string {
	if v := strings.TrimSpace(os.Getenv("MEMO_STORAGE_DIR")); v != "" {
		return v
	}
	return "./storage"
}

func randomHex(n int) string {
	if n <= 0 {
		n = 16
	}
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		// 最坏情况下退化为时间戳（仍可用）
		return hex.EncodeToString([]byte(time.Now().Format("20060102150405.000000000")))
	}
	return hex.EncodeToString(b)
}

func ensureDir(p string) error {
	return os.MkdirAll(p, 0o755)
}

func saveMultipartFile(file multipart.File, dst string) (size int64, sha string, err error) {
	h := sha256.New()
	if err := ensureDir(filepath.Dir(dst)); err != nil {
		return 0, "", err
	}
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		return 0, "", err
	}
	defer out.Close()

	w := io.MultiWriter(out, h)
	n, err := io.Copy(w, file)
	if err != nil {
		return 0, "", err
	}
	return n, hex.EncodeToString(h.Sum(nil)), nil
}

// UploadResource 上传附件
// POST /api/resources (multipart/form-data)
// form field: file
func UploadResource(c *gin.Context) {
	owner, ok := mustUserIDForResource(c)
	if !ok {
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxUploadSize)

	fh, err := c.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "请使用 multipart/form-data 并提供 file 字段"})
		return
	}

	if fh.Size <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "文件为空"})
		return
	}

	file, err := fh.Open()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "无法读取上传文件"})
		return
	}
	defer file.Close()

	userID := &owner
	userSeg := "u" + strconv.Itoa(owner)
	now := time.Now()
	dateSeg := filepath.Join(
		now.Format("2006"),
		now.Format("01"),
		now.Format("02"),
	)

	ext := strings.ToLower(filepath.Ext(fh.Filename))
	name := strings.TrimSuffix(fh.Filename, filepath.Ext(fh.Filename))
	name = strings.TrimSpace(name)
	if name == "" {
		name = "upload"
	}
	safeName := sanitizeFilename(name)
	filename := safeName + "_" + randomHex(8) + ext

	relPath := filepath.ToSlash(filepath.Join(userSeg, dateSeg, filename))
	dst := filepath.Join(storageBaseDir(), filepath.FromSlash(relPath))

	size, sha, err := saveMultipartFile(file, dst)
	if err != nil {
		_ = os.Remove(dst)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "保存文件失败，请稍后重试"})
		return
	}

	if _, err := file.Seek(0, io.SeekStart); err != nil {
		_ = os.Remove(dst)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "无法读取上传内容"})
		return
	}
	sample := make([]byte, 512)
	n, err := file.Read(sample)
	if err != nil && err != io.EOF {
		_ = os.Remove(dst)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "无法读取上传内容"})
		return
	}
	mimeType := http.DetectContentType(sample[:n])
	res, err := models.CreateResource(userID, fh.Filename, relPath, mimeType, size, sha)
	if err != nil {
		// DB 写入失败：尽量清理文件
		_ = os.Remove(dst)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "写入资源记录失败，请稍后重试"})
		return
	}

	c.JSON(http.StatusCreated, res)
}

// ListResources 获取当前用户的资源列表（分页）
// GET /api/resources?limit=20&offset=0
func ListResources(c *gin.Context) {
	userID, ok := mustUserIDForResource(c)
	if !ok {
		return
	}
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "20"))
	offset, _ := strconv.Atoi(c.DefaultQuery("offset", "0"))
	result, err := models.ListResourcesByUserID(userID, limit, offset)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "获取资源列表失败: " + err.Error()})
		return
	}
	c.JSON(http.StatusOK, result)
}

// DeleteResourceHandler 删除资源
// DELETE /api/resources/:id
func DeleteResourceHandler(c *gin.Context) {
	userID, ok := mustUserIDForResource(c)
	if !ok {
		return
	}
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "无效的资源ID"})
		return
	}
	if id <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "无效的资源ID"})
		return
	}
	if err := models.DeleteResource(id, userID, storageBaseDir()); err != nil {
		if err == sql.ErrNoRows {
			c.JSON(http.StatusNotFound, gin.H{"error": "资源不存在或无权删除"})
			return
		}
		if errors.Is(err, models.ErrResourceInUse) {
			c.JSON(http.StatusConflict, gin.H{"error": "附件仍被笔记引用，请先从笔记中移除附件"})
			return
		}
		if errors.Is(err, models.ErrResourceCleanupPending) {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "私有文件清理未完成，请重试删除", "retryable": true})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "删除失败，文件和记录已保留，请稍后重试"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "已删除"})
}

// GetResourceContent returns bytes only to the owning account.
func GetResourceContent(c *gin.Context) {
	userID, ok := mustUserIDForResource(c)
	if !ok {
		return
	}
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": "附件不存在或无权访问"})
		return
	}
	resource, err := models.GetResource(id)
	if err != nil || resource.UserID == nil || *resource.UserID != userID {
		c.JSON(http.StatusNotFound, gin.H{"error": "附件不存在或无权访问"})
		return
	}
	serveResourceContent(c, resource)
}

// GetLegacyResourceContent protects stored Markdown links using the same policy.
func GetLegacyResourceContent(c *gin.Context) {
	userID, ok := mustUserIDForResource(c)
	if !ok {
		return
	}
	resource, err := models.GetResourceByStoragePath(strings.TrimPrefix(c.Param("path"), "/"), userID)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "附件不存在或无权访问"})
		return
	}
	serveResourceContent(c, resource)
}

func serveResourceContent(c *gin.Context, resource *models.Resource) {
	filePath, err := models.ResourceFilePath(storageBaseDir(), resource.StoragePath)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "附件不存在或无权访问"})
		return
	}
	file, err := os.Open(filePath)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "附件不存在或无权访问"})
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		c.JSON(http.StatusNotFound, gin.H{"error": "附件不存在或无权访问"})
		return
	}
	sample := make([]byte, 512)
	n, err := file.Read(sample)
	if err != nil && err != io.EOF {
		c.JSON(http.StatusNotFound, gin.H{"error": "附件不存在或无权访问"})
		return
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "附件不存在或无权访问"})
		return
	}
	// Do not trust either the upload's extension or the multipart Content-Type.
	c.Header("Content-Type", http.DetectContentType(sample[:n]))
	c.Header("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": resource.Filename}))
	c.Header("Content-Security-Policy", "sandbox")
	c.Header("Cache-Control", "private, no-store")
	c.Header("X-Content-Type-Options", "nosniff")
	http.ServeContent(c.Writer, c.Request, resource.Filename, info.ModTime(), file)
}

func sanitizeFilename(s string) string {
	s = strings.TrimSpace(s)
	// 仅保留常见安全字符，其他转成下划线
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		switch {
		case r >= 'a' && r <= 'z':
			b.WriteRune(r)
		case r >= 'A' && r <= 'Z':
			b.WriteRune(r)
		case r >= '0' && r <= '9':
			b.WriteRune(r)
		case r == '-' || r == '_' || r == '.':
			b.WriteRune(r)
		case r >= 0x4e00 && r <= 0x9fff: // 简单支持中文
			b.WriteRune(r)
		default:
			b.WriteRune('_')
		}
	}
	out := strings.Trim(b.String(), "._-")
	if out == "" {
		return "upload"
	}
	return out
}
