package server

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"github.com/devloom1024/refolio/studio/internal/api"
	"github.com/devloom1024/refolio/studio/internal/config"
	"github.com/devloom1024/refolio/studio/internal/credentials"
	"github.com/devloom1024/refolio/studio/internal/sitepublish"
	"github.com/devloom1024/refolio/studio/internal/workspace"
)

type StudioServer struct {
	cfg      config.Config
	creds    *credentials.Store
	ws       *workspace.Store
	api      *api.Handler
	httpSrv  *http.Server
	listener net.Listener
	port     int
}

type Options struct {
	Config        config.Config
	StaticFS      fs.FS // Optional compiled frontend dist to serve on non-/api paths
	OnPairRequest func(api.PairRequest)
}

func newLocalSessionToken() string {
	buf := make([]byte, 24)
	_, _ = rand.Read(buf)
	return "rfl_local_" + hex.EncodeToString(buf)
}

func New(opts Options) (*StudioServer, error) {
	cfg := opts.Config
	if cfg.DataDir == "" {
		cfg.DataDir = config.DefaultDataDir()
	}
	if cfg.Host == "" {
		cfg.Host = config.DefaultHost
	}
	if cfg.Version == "" {
		cfg.Version = config.DefaultVersion
	}
	if cfg.Mode == "" {
		cfg.Mode = config.ModeLocal
	}
	if cfg.Mode != config.ModeRemote && cfg.LocalSessionToken == "" {
		cfg.LocalSessionToken = newLocalSessionToken()
	}
	credsPath := filepath.Join(cfg.DataDir, "credentials.json")
	credStore, err := credentials.Open(credsPath)
	if err != nil {
		return nil, err
	}

	// If no explicit workspace directory was requested, reopen the user's last active workspace if it exists.
	if cfg.WorkspaceDir == "" {
		if saved := strings.TrimSpace(credStore.GetActiveWorkspace()); saved != "" {
			if info, statErr := os.Stat(saved); statErr == nil && info.IsDir() {
				cfg.WorkspaceDir = saved
			}
		}
		if cfg.WorkspaceDir == "" {
			cfg.WorkspaceDir = config.DefaultWorkspaceDir(cfg.DataDir)
		}
	}

	wsStore, err := workspace.Open(cfg.WorkspaceDir)
	if err != nil {
		return nil, err
	}
	_ = credStore.SetActiveWorkspace(wsStore.Root())

	listener, actualPort, err := listenWithFallback(cfg)
	if err != nil {
		_ = wsStore.Close()
		return nil, err
	}

	apiHandler, err := api.NewHandler(cfg, credStore, wsStore, actualPort, opts.OnPairRequest)
	if err != nil {
		_ = listener.Close()
		_ = wsStore.Close()
		return nil, err
	}

	rootHandler := buildRootHandler(cfg, apiHandler, opts.StaticFS)
	httpSrv := &http.Server{
		Handler:           rootHandler,
		ReadHeaderTimeout: 15 * time.Second,
	}

	return &StudioServer{
		cfg:      cfg,
		creds:    credStore,
		ws:       wsStore,
		api:      apiHandler,
		httpSrv:  httpSrv,
		listener: listener,
		port:     actualPort,
	}, nil
}

func listenWithFallback(cfg config.Config) (net.Listener, int, error) {
	if cfg.Port > 0 && cfg.Mode == config.ModeRemote {
		ln, err := net.Listen("tcp", fmt.Sprintf("%s:%d", cfg.Host, cfg.Port))
		if err != nil {
			return nil, 0, err
		}
		return ln, ln.Addr().(*net.TCPAddr).Port, nil
	}

	// Local/desktop mode: try requested port first, then fallback across [PortFrom, PortTo].
	candidates := make([]int, 0, 8)
	if cfg.Port > 0 {
		candidates = append(candidates, cfg.Port)
	}
	from := cfg.PortFrom
	to := cfg.PortTo
	if from <= 0 {
		from = config.DefaultPortFrom
	}
	if to < from {
		to = config.DefaultPortTo
	}
	for p := from; p <= to; p++ {
		if p != cfg.Port {
			candidates = append(candidates, p)
		}
	}

	var lastErr error
	for _, p := range candidates {
		ln, err := net.Listen("tcp", fmt.Sprintf("%s:%d", cfg.Host, p))
		if err == nil {
			return ln, ln.Addr().(*net.TCPAddr).Port, nil
		}
		lastErr = err
	}

	// Final fallback: ephemeral port when Port == 0
	if cfg.Port == 0 {
		ln, err := net.Listen("tcp", fmt.Sprintf("%s:0", cfg.Host))
		if err == nil {
			return ln, ln.Addr().(*net.TCPAddr).Port, nil
		}
		lastErr = err
	}
	return nil, 0, fmt.Errorf("listen on %s failed: %w", cfg.Host, lastErr)
}

func serveAdminSPA(w http.ResponseWriter, r *http.Request, staticFS fs.FS, fileServer http.Handler, stripPrefix string) {
	if staticFS == nil {
		http.NotFound(w, r)
		return
	}
	reqPath := r.URL.Path
	if stripPrefix != "" {
		reqPath = strings.TrimPrefix(reqPath, stripPrefix)
	}
	cleanPath := strings.TrimPrefix(reqPath, "/")
	if cleanPath == "" {
		cleanPath = "index.html"
	}
	if cleanPath != "index.html" {
		if f, err := staticFS.Open(cleanPath); err == nil {
			_ = f.Close()
			r2 := r.Clone(r.Context())
			r2.URL.Path = "/" + cleanPath
			fileServer.ServeHTTP(w, r2)
			return
		}
	}
	// SPA fallback to index.html for client-side routes (use "/" so FileServer does not 301-redirect /index.html)
	r2 := r.Clone(r.Context())
	r2.URL.Path = "/"
	fileServer.ServeHTTP(w, r2)
}

func servePublishedSite(w http.ResponseWriter, r *http.Request, publishedDir string, stripPrefix string, adminHref string) {
	if !sitepublish.HasPublishedSite(publishedDir) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = fmt.Fprintf(w, `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Refolio Site</title><style>body{font-family:-apple-system,BlinkMacSystemFont,system-ui,sans-serif;max-width:600px;margin:14vh auto;padding:0 20px;line-height:1.7;color:#0f172a}a{color:#0f172a;font-weight:600}</style></head><body><h1>尚未发布静态教程站</h1><p>请先进入 Refolio Studio 管理端，在右上角点击「发布站点」将教程编译并发布到此处。</p><p><a href="%s">前往管理端 →</a></p></body></html>`, adminHref)
		return
	}

	reqPath := r.URL.Path
	if stripPrefix != "" {
		reqPath = strings.TrimPrefix(reqPath, stripPrefix)
	}
	cleaned := path.Clean("/" + reqPath)
	rel := strings.TrimPrefix(cleaned, "/")
	if rel == "" {
		rel = "index.html"
	}
	fullPath := filepath.Join(publishedDir, filepath.FromSlash(rel))
	if info, err := os.Stat(fullPath); err == nil && info.IsDir() {
		fullPath = filepath.Join(fullPath, "index.html")
	}

	if info, err := os.Stat(fullPath); err == nil && !info.IsDir() {
		http.ServeFile(w, r, fullPath)
		return
	}

	notFoundPage := filepath.Join(publishedDir, "404.html")
	if info, err := os.Stat(notFoundPage); err == nil && !info.IsDir() {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusNotFound)
		if data, readErr := os.ReadFile(notFoundPage); readErr == nil {
			_, _ = w.Write(data)
			return
		}
	}
	http.NotFound(w, r)
}

func buildRootHandler(cfg config.Config, apiHandler *api.Handler, staticFS fs.FS) http.Handler {
	var fileServer http.Handler
	if staticFS != nil {
		fileServer = http.FileServer(http.FS(staticFS))
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") || r.URL.Path == "/api" {
			apiHandler.ServeHTTP(w, r)
			return
		}

		publishedDir := apiHandler.PublishedDir()

		// Local / Desktop mode: Admin UI at "/", published static reader preview at "/site/"
		if cfg.Mode != config.ModeRemote {
			if r.URL.Path == "/site" {
				http.Redirect(w, r, "/site/", http.StatusFound)
				return
			}
			if strings.HasPrefix(r.URL.Path, "/site/") {
				servePublishedSite(w, r, publishedDir, "/site", "/")
				return
			}
			serveAdminSPA(w, r, staticFS, fileServer, "")
			return
		}

		// Remote self-hosted mode: Public static reader site at "/", protected Admin SPA at "/admin/"
		if r.URL.Path == "/admin" {
			http.Redirect(w, r, "/admin/", http.StatusFound)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/admin/") {
			serveAdminSPA(w, r, staticFS, fileServer, "/admin")
			return
		}
		if r.URL.Path == "/site" {
			http.Redirect(w, r, "/", http.StatusFound)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/site/") {
			servePublishedSite(w, r, publishedDir, "/site", "/admin/")
			return
		}
		servePublishedSite(w, r, publishedDir, "", "/admin/")
	})
}

func (s *StudioServer) Port() int {
	return s.port
}

func (s *StudioServer) BaseURL() string {
	host := s.cfg.Host
	if host == "" || host == "0.0.0.0" {
		host = "127.0.0.1"
	}
	return fmt.Sprintf("http://%s:%d", host, s.port)
}

func (s *StudioServer) API() *api.Handler {
	return s.api
}

func (s *StudioServer) Credentials() *credentials.Store {
	return s.creds
}

func (s *StudioServer) Workspace() *workspace.Store {
	if s.api != nil {
		return s.api.Workspace()
	}
	return s.ws
}

func (s *StudioServer) LocalSessionToken() string {
	return s.cfg.LocalSessionToken
}

func (s *StudioServer) Serve() error {
	err := s.httpSrv.Serve(s.listener)
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}

func (s *StudioServer) StartBackground() {
	go func() {
		_ = s.Serve()
	}()
}

func (s *StudioServer) Close(ctx context.Context) error {
	var errs []error
	if s.httpSrv != nil {
		if err := s.httpSrv.Shutdown(ctx); err != nil {
			errs = append(errs, err)
		}
	}
	if ws := s.Workspace(); ws != nil {
		if err := ws.Close(); err != nil {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}
