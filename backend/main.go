package main

import (
	"bytes"
	"context"
	"embed"
	"io/fs"
	"log"
	"memo-studio/backend/database"
	"memo-studio/backend/handlers"
	"memo-studio/backend/middleware"
	"net/http"
	"os"
	"os/signal"
	"path"
	"strings"
	"syscall"
	"time"

	"github.com/gin-contrib/cors"
	"github.com/gin-gonic/gin"
)

// 前端静态文件（SvelteKit adapter-static 产物会被同步到 backend/public）
//
//go:embed public/*
var publicFiles embed.FS

func main() {
	if err := database.Init(); err != nil {
		log.Fatal("数据库初始化失败:", err)
	}
	r := newRouter()
	serve(r)
}

func newRouter() *gin.Engine {
	staticFS, err := fs.Sub(publicFiles, "public")
	if err != nil {
		log.Fatal("静态文件目录初始化失败:", err)
	}
	return newRouterWithStaticFS(staticFS)
}

func newRouterWithStaticFS(staticFS fs.FS) *gin.Engine {
	// 生产默认使用 release（也可通过 GIN_MODE 覆盖）
	if strings.TrimSpace(os.Getenv("GIN_MODE")) == "" && strings.TrimSpace(os.Getenv("MEMO_ENV")) == "production" {
		gin.SetMode(gin.ReleaseMode)
	}

	// 创建 Gin 路由（生产环境禁用控制台颜色与调试）
	r := gin.New()
	r.Use(gin.Recovery())
	if os.Getenv("GIN_MODE") != "release" {
		r.Use(gin.Logger())
	}

	// 安全响应头（线上可用）
	r.Use(func(c *gin.Context) {
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("X-Frame-Options", "SAMEORIGIN")
		c.Header("X-XSS-Protection", "1; mode=block")
		c.Next()
	})

	// 配置 CORS
	// - 生产建议显式设置 MEMO_CORS_ORIGINS（逗号分隔）
	// - 未设置时默认放开（方便自部署），但可按需收紧
	config := cors.DefaultConfig()
	if origins := strings.TrimSpace(os.Getenv("MEMO_CORS_ORIGINS")); origins != "" {
		parts := strings.Split(origins, ",")
		allow := make([]string, 0, len(parts))
		for _, p := range parts {
			p = strings.TrimSpace(p)
			if p != "" {
				allow = append(allow, p)
			}
		}
		if len(allow) > 0 {
			config.AllowOrigins = allow
		} else {
			config.AllowAllOrigins = true
		}
	} else {
		config.AllowAllOrigins = true
	}
	config.AllowMethods = []string{"GET", "POST", "PUT", "DELETE", "OPTIONS"}
	config.AllowHeaders = []string{"Origin", "Content-Type", "Accept", "Authorization"}
	r.Use(cors.New(config))

	// 健康检查端点
	r.GET("/health", func(c *gin.Context) {
		c.JSON(200, gin.H{"status": "ok", "service": "memo-studio-backend"})
	})

	// Legacy attachment URLs use the same authentication and ownership checks.
	r.GET("/uploads/*path", middleware.AuthMiddleware(), handlers.GetLegacyResourceContent)
	r.HEAD("/uploads/*path", middleware.AuthMiddleware(), handlers.GetLegacyResourceContent)

	// 公开路由（仅登录/注册）
	public := r.Group("/api")
	{
		public.POST("/auth/login", handlers.Login)
		public.POST("/auth/register", handlers.Register)
	}

	// 需要认证的路由（保留旧能力）
	api := r.Group("/api")
	api.Use(middleware.AuthMiddleware())
	{
		api.GET("/auth/me", handlers.GetCurrentUser)
		// 用户信息（新接口）
		api.GET("/users/me", handlers.GetMe)
		api.PUT("/users/me", handlers.UpdateMe)
		api.PUT("/users/me/password", handlers.ChangeMyPassword)

		// memos（新接口：需要登录）
		api.GET("/memos", handlers.ListMemos)
		api.POST("/memos", handlers.CreateMemo)
		api.PUT("/memos/:id", handlers.UpdateMemo)
		api.DELETE("/memos/:id", handlers.DeleteMemo)

		// legacy notes/search：保持旧前端可用（需要登录，内部按 user_id 隔离）
		api.GET("/notes", handlers.GetNotes)
		api.POST("/notes", handlers.CreateNote)
		api.GET("/notes/:id", handlers.GetNote)
		api.PUT("/notes/:id", handlers.UpdateNote)
		api.DELETE("/notes/:id", handlers.DeleteNote)
		api.DELETE("/notes/batch", handlers.DeleteNotes)
		api.GET("/search", handlers.SearchNotes)

		// tags（需要登录）
		api.GET("/tags", handlers.GetTags)
		api.POST("/tags", handlers.CreateTag)
		api.PUT("/tags/:id", handlers.UpdateTag)
		api.DELETE("/tags/:id", handlers.DeleteTag)
		api.POST("/tags/merge", handlers.MergeTags)

		// review（需要登录）
		api.GET("/review/random", handlers.RandomReview)

		// resources（附件上传、资源库列表与删除）
		api.GET("/resources", handlers.ListResources)
		api.POST("/resources", handlers.UploadResource)
		api.GET("/resources/:id/content", handlers.GetResourceContent)
		api.HEAD("/resources/:id/content", handlers.GetResourceContent)
		api.DELETE("/resources/:id", handlers.DeleteResourceHandler)

		// notebooks（笔记本分类）
		api.GET("/notebooks", handlers.ListNotebooks)
		api.GET("/notebooks/:id", handlers.GetNotebook)
		api.POST("/notebooks", handlers.CreateNotebook)
		api.PUT("/notebooks/:id", handlers.UpdateNotebook)
		api.DELETE("/notebooks/:id", handlers.DeleteNotebook)
		api.GET("/notebooks/:id/notes", handlers.ListNotebookNotes)

		// 统计与导出导入
		api.GET("/stats", handlers.GetStats)
		api.GET("/export", handlers.ExportNotes)
		api.POST("/import", handlers.ImportNotes)

		// 用户管理（管理员）
		admin := api.Group("/users")
		admin.Use(middleware.AdminOnly())
		{
			admin.GET("", handlers.AdminListUsers)
			admin.POST("", handlers.AdminCreateUser)
			admin.PUT("/:id", handlers.AdminUpdateUser)
			admin.DELETE("/:id", handlers.AdminDeleteUser)
		}
	}

	// Serve files directly: http.FileServer redirects /index.html to ./, which
	// loops forever when an SPA fallback rewrites every request to /index.html.
	serveFile := func(c *gin.Context, name string) bool {
		info, err := fs.Stat(staticFS, name)
		if err != nil || info.IsDir() {
			return false
		}
		content, err := fs.ReadFile(staticFS, name)
		if err != nil {
			return false
		}
		http.ServeContent(c.Writer, c.Request, path.Base(name), info.ModTime(), bytes.NewReader(content))
		c.Abort()
		return true
	}

	// Only document routes fall back to the SPA; missing assets remain 404.
	r.NoRoute(func(c *gin.Context) {
		p := c.Request.URL.Path
		if (c.Request.Method != http.MethodGet && c.Request.Method != http.MethodHead) ||
			p == "/api" || strings.HasPrefix(p, "/api/") || p == "/health" || strings.HasPrefix(p, "/health/") {
			c.JSON(http.StatusNotFound, gin.H{"error": "not found"})
			return
		}

		clean := strings.TrimPrefix(path.Clean("/"+p), "/")
		if clean == "" || clean == "." {
			clean = "index.html"
		}
		if serveFile(c, clean) {
			return
		}
		if clean == "_app" || strings.HasPrefix(clean, "_app/") || path.Ext(clean) != "" {
			c.Status(http.StatusNotFound)
			return
		}
		if serveFile(c, path.Join(clean, "index.html")) || serveFile(c, "index.html") {
			return
		}
		c.Status(http.StatusNotFound)
	})

	return r
}

func serve(r *gin.Engine) {
	// 启动服务器（支持优雅关闭）
	port := strings.TrimSpace(os.Getenv("PORT"))
	if port == "" {
		port = "9000"
	}
	srv := &http.Server{
		Addr:    ":" + port,
		Handler: r,
	}
	go func() {
		log.Println("服务器启动在 :" + port)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatal("服务器启动失败:", err)
		}
	}()

	// 优雅关闭：监听 SIGINT / SIGTERM
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit
	log.Println("正在关闭服务器...")
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(ctx); err != nil {
		log.Fatal("服务器强制关闭:", err)
	}
	log.Println("服务器已退出")
}
