package main

import (
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"

	studio "github.com/devloom1024/refolio/studio"
	"github.com/devloom1024/refolio/studio/internal/api"
	"github.com/devloom1024/refolio/studio/internal/config"
	"github.com/devloom1024/refolio/studio/internal/dockicon"
	"github.com/devloom1024/refolio/studio/internal/server"
)

const (
	maxDesktopSaveBytes = 256 << 20 // 256 MiB
	maxLogFileBytes     = 5 << 20   // 5 MiB
	desktopBundleID     = "io.github.devloom1024.refolio"
)

//go:embed assets/appicon.png
var appIconPNG []byte

//go:embed assets/tray-template.png
var trayTemplatePNG []byte

func main() {
	cfg := config.DefaultLocalConfig()
	cfg.Mode = config.ModeDesktop

	var (
		port         = flag.Int("port", cfg.Port, "preferred local API port (auto-fallbacks across 18475-18479)")
		dataDir      = flag.String("data", cfg.DataDir, "machine-local config directory (credentials.json, logs)")
		workspaceDir = flag.String("workspace", cfg.WorkspaceDir, "Refolio Workspace Git directory")
		verbose      = flag.Bool("verbose", false, "also mirror logs to stderr")
	)
	flag.Parse()

	cfg.Host = config.DefaultHost
	cfg.Port = *port
	cfg.DataDir = *dataDir
	if strings.TrimSpace(*workspaceDir) != "" {
		cfg.WorkspaceDir = *workspaceDir
	}

	logFile := setupDesktopLogger(cfg.DataDir, *verbose)
	if logFile != nil {
		defer logFile.Close()
	}

	frontendFS := studio.FrontendFS()

	var mainWindow *application.WebviewWindow
	var app *application.App
	var srv *server.StudioServer

	showMainWindow := func() {
		if mainWindow == nil {
			return
		}
		mainWindow.Show()
		mainWindow.Focus()
	}

	var assetHandler http.Handler
	if frontendFS != nil || strings.TrimSpace(os.Getenv("FRONTEND_DEVSERVER_URL")) != "" {
		assetHandler = application.AssetFileServerFS(frontendFS)
	} else {
		assetHandler = http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = w.Write([]byte(`<!doctype html><meta charset="utf-8"><body style="font-family:system-ui;padding:32px"><h2>Refolio</h2><p>未找到前端构建产物（<code>studio/frontend/dist</code>），请先运行 <code>npm run build:studio</code> 或使用 <code>FRONTEND_DEVSERVER_URL=http://127.0.0.1:4175</code> 启动开发模式。</p></body>`))
		})
	}

	// Initialize Wails Application first so SingleInstance can notify an existing
	// running Refolio.app instance and exit cleanly before touching SQLite or TCP ports.
	app = application.New(application.Options{
		Name:        "Refolio",
		Description: "Local-first multi-source content studio for curating and publishing offline rich documents.",
		Icon:        applicationIcon(),
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: false,
		},
		SingleInstance: &application.SingleInstanceOptions{
			UniqueID: singleInstanceUniqueID(cfg.DataDir),
			OnSecondInstanceLaunch: func(_ application.SecondInstanceData) {
				log.Printf("Second Refolio launch detected; focusing existing window")
				showMainWindow()
			},
			ExitCode: 0,
		},
		Assets: application.AssetOptions{
			Handler: assetHandler,
			Middleware: func(next http.Handler) http.Handler {
				return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					// Requests arriving through Wails Assets.Middleware come strictly from the
					// in-process desktop WebView (unreachable over TCP), so we trust them directly
					// without requiring token bootstrap or showing any remote connection UI.
					if r.Method == http.MethodPost && r.URL.Path == "/api/desktop/save-file" {
						handleDesktopSaveFile(w, r, app, mainWindow)
						return
					}
					if r.Method == http.MethodPost && r.URL.Path == "/api/desktop/open-url" {
						handleDesktopOpenURL(w, r, app, srv)
						return
					}
					if r.Method == http.MethodPost && r.URL.Path == "/api/desktop/pick-directory" {
						handleDesktopPickDirectory(w, app, mainWindow)
						return
					}
					if (strings.HasPrefix(r.URL.Path, "/api/") || r.URL.Path == "/api") && srv != nil {
						r2 := r.Clone(r.Context())
						r2.Host = fmt.Sprintf("127.0.0.1:%d", srv.Port())
						r2.RemoteAddr = "127.0.0.1:0"
						r2.Header.Set("Authorization", "Bearer "+srv.LocalSessionToken())
						srv.API().ServeHTTP(w, r2)
						return
					}
					next.ServeHTTP(w, r)
				})
			},
		},
	})

	instanceLock, err := config.AcquireInstanceLock(cfg.DataDir)
	if err != nil {
		if errors.Is(err, config.ErrAlreadyRunning) {
			log.Fatalf("另一个 Refolio 实例正在使用数据目录 %s。请直接切换至已运行窗口，或先彻底退出旧实例后再启动。", cfg.DataDir)
		}
		log.Fatalf("failed to acquire refolio instance lock: %v", err)
	}
	defer instanceLock.Release()

	srv, err = server.New(server.Options{
		Config:   cfg,
		StaticFS: frontendFS,
		OnPairRequest: func(req api.PairRequest) {
			log.Printf("Extension pairing requested: client=%s code=%s", req.ClientName, req.Code)
			showMainWindow()
		},
	})
	if err != nil {
		log.Fatalf("failed to start refolio backend: %v", err)
	}

	// Start local HTTP server so browser extensions and local CLI collectors can auto-discover Refolio.
	srv.StartBackground()
	log.Printf("Refolio Desktop v%s API listening on %s (data: %s)", cfg.Version, srv.BaseURL(), cfg.DataDir)

	// Keep the native traffic lights within the 80px navigation rail.
	titleBar := application.MacTitleBarHiddenInset
	titleBar.ToolbarStyle = application.MacToolbarStyleUnifiedCompact
	mainWindow = app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:      "main",
		Title:     "Refolio",
		Width:     1280,
		Height:    840,
		MinWidth:  960,
		MinHeight: 640,
		URL:       "/",
		Mac: application.MacWindow{
			TitleBar: titleBar,
		},
	})

	configureWindowAppearance(app, mainWindow)

	// Hide window to tray on close so background local API stays reachable.
	var quitting bool
	mainWindow.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if quitting {
			return
		}
		e.Cancel()
		mainWindow.Hide()
	})

	// Clicking the macOS Dock icon restores the hidden main window cleanly.
	app.Event.OnApplicationEvent(events.Mac.ApplicationShouldHandleReopen, func(_ *application.ApplicationEvent) {
		showMainWindow()
	})

	// System Tray for background availability
	tray := app.SystemTray.New()
	if runtime.GOOS == "darwin" {
		tray.SetTemplateIcon(trayTemplatePNG)
	} else {
		tray.SetIcon(appIconPNG)
		tray.SetLabel("Refolio")
	}
	tray.SetTooltip(fmt.Sprintf("Refolio (%s)", srv.BaseURL()))

	trayMenu := app.NewMenu()
	trayMenu.Add("打开 Refolio").OnClick(func(_ *application.Context) {
		showMainWindow()
	})
	trayMenu.Add(fmt.Sprintf("本地接口: 127.0.0.1:%d", srv.Port())).SetEnabled(false)
	trayMenu.Add("打开数据目录").OnClick(func(_ *application.Context) {
		if err := openDirectoryInOS(cfg.DataDir); err != nil {
			log.Printf("failed to open data directory %s: %v", cfg.DataDir, err)
		}
	})
	trayMenu.AddSeparator()
	trayMenu.Add("退出 Refolio").OnClick(func(_ *application.Context) {
		quitting = true
		app.Quit()
	})
	tray.SetMenu(trayMenu)

	app.OnShutdown(func() {
		quitting = true
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := srv.Close(ctx); err != nil {
			log.Printf("refolio backend shutdown error: %v", err)
		}
	})

	if err := app.Run(); err != nil {
		log.Fatalf("desktop app exited with error: %v", err)
	}
}

func singleInstanceUniqueID(dataDir string) string {
	cleaned, err := filepath.Abs(dataDir)
	if err != nil {
		cleaned = filepath.Clean(dataDir)
	}
	defaultDir, err := filepath.Abs(config.DefaultDataDir())
	if err == nil && cleaned == defaultDir {
		return desktopBundleID
	}
	sum := sha256.Sum256([]byte(cleaned))
	return fmt.Sprintf("%s.%s", desktopBundleID, hex.EncodeToString(sum[:6]))
}

func applicationIcon() []byte {
	if runtime.GOOS != "darwin" {
		return appIconPNG
	}
	// Leave the bundle's multi-resolution icon in place. Supplying a PNG
	// makes Wails override it with NSApplication.setApplicationIconImage.
	if exe, err := os.Executable(); err == nil && strings.HasSuffix(filepath.Dir(exe), ".app/Contents/MacOS") {
		return nil
	}
	// Standalone binaries (including go run) have no Info.plist or icon.icns.
	icon, err := dockicon.Pad(appIconPNG)
	if err != nil {
		log.Printf("prepare Dock icon: %v", err)
		return appIconPNG
	}
	return icon
}

func setupDesktopLogger(dataDir string, verbose bool) *os.File {
	logsDir := filepath.Join(dataDir, "logs")
	if err := os.MkdirAll(logsDir, 0o755); err != nil {
		return nil
	}
	logPath := filepath.Join(logsDir, "refolio.log")
	if info, err := os.Stat(logPath); err == nil && info.Size() > maxLogFileBytes {
		_ = os.Rename(logPath, logPath+".prev")
	}
	f, err := os.OpenFile(logPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return nil
	}
	if verbose {
		log.SetOutput(io.MultiWriter(os.Stderr, f))
	} else {
		log.SetOutput(f)
	}
	log.SetFlags(log.LstdFlags | log.Lshortfile)
	return f
}

func openDirectoryInOS(dir string) error {
	switch runtime.GOOS {
	case "darwin":
		return exec.Command("open", dir).Start()
	case "windows":
		return exec.Command("explorer", dir).Start()
	default:
		return exec.Command("xdg-open", dir).Start()
	}
}

func openURLInOS(targetURL string) error {
	switch runtime.GOOS {
	case "darwin":
		return exec.Command("open", targetURL).Start()
	case "windows":
		return exec.Command("rundll32", "url.dll,FileProtocolHandler", targetURL).Start()
	default:
		return exec.Command("xdg-open", targetURL).Start()
	}
}

func handleDesktopOpenURL(
	w http.ResponseWriter,
	r *http.Request,
	app *application.App,
	srv *server.StudioServer,
) {
	var body struct {
		URL string `json:"url"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 8192)).Decode(&body); err != nil {
		writeDesktopJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "invalid json"})
		return
	}
	raw := strings.TrimSpace(body.URL)
	if strings.HasPrefix(raw, "/") && srv != nil {
		raw = srv.BaseURL() + raw
	}
	parsed, err := url.Parse(raw)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		writeDesktopJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "only http/https URLs are supported"})
		return
	}
	targetURL := parsed.String()
	if app != nil && app.Browser != nil {
		if err := app.Browser.OpenURL(targetURL); err == nil {
			writeDesktopJSON(w, http.StatusOK, map[string]any{"ok": true, "url": targetURL})
			return
		}
	}
	if err := openURLInOS(targetURL); err != nil {
		log.Printf("failed to open url %s: %v", targetURL, err)
		writeDesktopJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeDesktopJSON(w, http.StatusOK, map[string]any{"ok": true, "url": targetURL})
}

func handleDesktopSaveFile(
	w http.ResponseWriter,
	r *http.Request,
	app *application.App,
	win *application.WebviewWindow,
) {
	filename := filepath.Base(strings.TrimSpace(r.URL.Query().Get("filename")))
	if filename == "" || filename == "." || filename == "/" {
		filename = "refolio-export.zip"
	}

	data, err := io.ReadAll(io.LimitReader(r.Body, maxDesktopSaveBytes))
	if err != nil {
		writeDesktopJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}

	dialog := app.Dialog.SaveFile().
		SetFilename(filename).
		CanCreateDirectories(true)
	if win != nil {
		dialog.AttachToWindow(win)
	}

	ext := strings.ToLower(filepath.Ext(filename))
	switch ext {
	case ".zip":
		dialog.AddFilter("ZIP Archive (*.zip)", "*.zip")
	case ".md":
		dialog.AddFilter("Markdown (*.md)", "*.md")
	case ".html":
		dialog.AddFilter("HTML (*.html)", "*.html")
	}

	chosenPath, err := dialog.PromptForSingleSelection()
	if err != nil {
		writeDesktopJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	if strings.TrimSpace(chosenPath) == "" {
		writeDesktopJSON(w, http.StatusOK, map[string]any{"ok": true, "saved": false, "cancelled": true})
		return
	}

	if err := os.WriteFile(chosenPath, data, 0o644); err != nil {
		writeDesktopJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeDesktopJSON(w, http.StatusOK, map[string]any{"ok": true, "saved": true, "path": chosenPath})
}

func handleDesktopPickDirectory(
	w http.ResponseWriter,
	app *application.App,
	win *application.WebviewWindow,
) {
	dialog := app.Dialog.OpenFile().
		SetTitle("选择或新建 Refolio 工作区目录").
		CanChooseDirectories(true).
		CanChooseFiles(false).
		CanCreateDirectories(true)
	if win != nil {
		dialog.AttachToWindow(win)
	}
	chosenPath, err := dialog.PromptForSingleSelection()
	if err != nil {
		writeDesktopJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	if strings.TrimSpace(chosenPath) == "" {
		writeDesktopJSON(w, http.StatusOK, map[string]any{"ok": true, "cancelled": true})
		return
	}
	writeDesktopJSON(w, http.StatusOK, map[string]any{"ok": true, "path": chosenPath})
}

func writeDesktopJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}
