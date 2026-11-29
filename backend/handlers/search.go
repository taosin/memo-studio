package handlers

import (
	"github.com/gin-gonic/gin"
)

// SearchNotes 全文搜索（兼容旧接口）
// GET /api/search?q=...&limit=50&offset=0
// 注意：现在统一走 /api/memos?q=...，这里保留是为了旧前端不报 404
func SearchNotes(c *gin.Context) {
	ListMemos(c)
}
