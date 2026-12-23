package api

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/devloom1024/refolio/studio/internal/config"
	"github.com/devloom1024/refolio/studio/internal/credentials"
	"github.com/devloom1024/refolio/studio/internal/exportzip"
	"github.com/devloom1024/refolio/studio/internal/sitepublish"
	"github.com/devloom1024/refolio/studio/internal/workspace"
)

const maxAssetUploadBytes = 50 << 20 // 50 MiB per asset

type Handler struct {
	assetMaintenance sync.RWMutex
	wsMu             sync.RWMutex
	cfg              config.Config
	instanceID       string
	port             int
	creds            *credentials.Store
	ws               *workspace.Store
	wsUnsub          func()
	pairs            *PairManager
	mux              *http.ServeMux
	onChanged        func(kind string)
	subsMu           sync.RWMutex
	nextSubID        int
	subs             map[int]func(workspace.WorkspaceEvent)
}

func NewHandler(
	cfg config.Config,
	creds *credentials.Store,
	ws *workspace.Store,
	port int,
	onPairRequest func(PairRequest),
) (*Handler, error) {
	if creds == nil || ws == nil {
		return nil, errors.New("credentials store and workspace store are required")
	}
	h := &Handler{
		cfg:        cfg,
		instanceID: creds.GetOrCreateInstanceID(),
		port:       port,
		creds:      creds,
		ws:         ws,
		pairs:      NewPairManager(5*time.Minute, onPairRequest),
		mux:        http.NewServeMux(),
		subs:       make(map[int]func(workspace.WorkspaceEvent)),
	}
	h.bindWorkspaceLocked(ws)
	h.registerRoutes()
	return h, nil
}

func (h *Handler) bindWorkspaceLocked(ws *workspace.Store) {
	if h.wsUnsub != nil {
		h.wsUnsub()
		h.wsUnsub = nil
	}
	h.ws = ws
	if ws != nil {
		h.wsUnsub = ws.Subscribe(func(ev workspace.WorkspaceEvent) {
			h.broadcastEvent(ev)
		})
	}
}

func (h *Handler) Workspace() *workspace.Store {
	h.wsMu.RLock()
	defer h.wsMu.RUnlock()
	return h.ws
}

func (h *Handler) subscribeEvents(fn func(workspace.WorkspaceEvent)) func() {
	h.subsMu.Lock()
	id := h.nextSubID
	h.nextSubID++
	h.subs[id] = fn
	h.subsMu.Unlock()
	return func() {
		h.subsMu.Lock()
		delete(h.subs, id)
		h.subsMu.Unlock()
	}
}

func (h *Handler) broadcastEvent(ev workspace.WorkspaceEvent) {
	h.subsMu.RLock()
	fns := make([]func(workspace.WorkspaceEvent), 0, len(h.subs))
	for _, fn := range h.subs {
		fns = append(fns, fn)
	}
	h.subsMu.RUnlock()
	for _, fn := range fns {
		fn(ev)
	}
}

func (h *Handler) SetPort(port int) {
	h.port = port
}

func (h *Handler) SetOnChanged(fn func(kind string)) {
	h.onChanged = fn
}

func (h *Handler) Pairs() *PairManager {
	return h.pairs
}

func (h *Handler) PublishedDir() string {
	if h.cfg.Mode == config.ModeRemote && h.cfg.DataDir != "" {
		return filepath.Join(h.cfg.DataDir, "published")
	}
	ws := h.Workspace()
	if ws == nil {
		return ""
	}
	return filepath.Join(ws.Root(), ".refolio", "published")
}

func (h *Handler) ApprovePair(id string) (PairRequest, error) {
	pending := h.pairs.ListPending()
	clientName := "Chrome Extension"
	for _, p := range pending {
		if p.ID == id {
			clientName = p.ClientName
			break
		}
	}
	plainToken, _, err := h.creds.CreateToken(clientName, "full")
	if err != nil {
		return PairRequest{}, err
	}
	return h.pairs.Approve(id, plainToken)
}

func (h *Handler) RejectPair(id string) (PairRequest, error) {
	return h.pairs.Reject(id)
}

func (h *Handler) registerRoutes() {
	// Health, auth, local session bootstrap & Chrome extension pairing
	h.mux.HandleFunc("GET /api/health", h.handleHealth)
	h.mux.HandleFunc("GET /api/auth/verify", h.requireAuth(h.handleAuthVerify))
	h.mux.HandleFunc("GET /api/session/local", h.handleLocalSession)

	h.mux.HandleFunc("POST /api/pair/request", h.handlePairRequest)
	h.mux.HandleFunc("GET /api/pair/status/{id}", h.handlePairStatus)
	h.mux.HandleFunc("GET /api/pair/pending", h.requireAuth(h.handlePairPending))
	h.mux.HandleFunc("POST /api/pair/approve/{id}", h.requireAuth(h.handlePairApprove))
	h.mux.HandleFunc("POST /api/pair/reject/{id}", h.requireAuth(h.handlePairReject))

	// Out-of-repo API token management (~/.refolio/credentials.json)
	h.mux.HandleFunc("GET /api/tokens", h.requireAuth(h.handleListTokens))
	h.mux.HandleFunc("POST /api/tokens", h.requireAuth(h.handleCreateToken))
	h.mux.HandleFunc("DELETE /api/tokens/{id}", h.requireAuth(h.handleRevokeToken))

	// Workspace v1 info, switch/create, native folder picker, live fsnotify SSE, index & GC
	h.mux.HandleFunc("GET /api/workspace/info", h.requireAuth(h.handleWorkspaceInfo))
	h.mux.HandleFunc("POST /api/workspace/switch", h.requireAuth(h.handleSwitchWorkspace))
	h.mux.HandleFunc("POST /api/workspace/pick-directory", h.requireAuth(h.handlePickWorkspaceDirectory))
	h.mux.HandleFunc("GET /api/workspace/events", h.requireAuth(h.handleWorkspaceEvents))
	h.mux.HandleFunc("POST /api/workspace/reindex", h.requireAuth(h.handleWorkspaceReindex))
	h.mux.HandleFunc("POST /api/workspace/gc", h.requireAuth(h.handleWorkspaceGC))

	// Workspace Git quick operations (status, init, remote, commit, push)
	h.mux.HandleFunc("GET /api/workspace/git/status", h.requireAuth(h.handleGitStatus))
	h.mux.HandleFunc("POST /api/workspace/git/init", h.requireAuth(h.handleGitInit))
	h.mux.HandleFunc("PUT /api/workspace/git/remote", h.requireAuth(h.handleGitSetRemote))
	h.mux.HandleFunc("POST /api/workspace/git/commit", h.requireAuth(h.handleGitCommit))
	h.mux.HandleFunc("POST /api/workspace/git/push", h.requireAuth(h.handleGitPush))

	// Workspace site config (refolio.yaml)
	h.mux.HandleFunc("GET /api/workspace/site-config", h.requireAuth(h.handleGetSiteConfig))
	h.mux.HandleFunc("PUT /api/workspace/site-config", h.requireAuth(h.handleSetSiteConfig))
	h.mux.HandleFunc("GET /api/site/config", h.requireAuth(h.handleGetSiteConfig))
	h.mux.HandleFunc("PUT /api/site/config", h.requireAuth(h.handleSetSiteConfig))

	// Workspace projects (project.yaml), MDX pages (*.mdx), and DIL widgets (widgets/*.dil.json)
	h.mux.HandleFunc("GET /api/workspace/projects", h.requireAuth(h.handleListProjects))
	h.mux.HandleFunc("GET /api/workspace/projects/{slug}", h.requireAuth(h.handleGetProject))
	h.mux.HandleFunc("PUT /api/workspace/projects/{slug}", h.requireAuth(h.handleSaveProject))
	h.mux.HandleFunc("DELETE /api/workspace/projects/{slug}", h.requireAuth(h.handleDeleteProject))

	h.mux.HandleFunc("GET /api/workspace/projects/{slug}/pages/{pageSlug}", h.requireAuth(h.handleGetPage))
	h.mux.HandleFunc("PUT /api/workspace/projects/{slug}/pages/{pageSlug}", h.requireAuth(h.handlePutPage))
	h.mux.HandleFunc("DELETE /api/workspace/projects/{slug}/pages/{pageSlug}", h.requireAuth(h.handleDeletePage))

	h.mux.HandleFunc("GET /api/workspace/projects/{slug}/widgets/{widgetId}", h.requireAuth(h.handleGetWidget))
	h.mux.HandleFunc("PUT /api/workspace/projects/{slug}/widgets/{widgetId}", h.requireAuth(h.handlePutWidget))
	h.mux.HandleFunc("DELETE /api/workspace/projects/{slug}/widgets/{widgetId}", h.requireAuth(h.handleDeleteWidget))

	// Sources (sources/<id>.json + FTS5) — directly compatible with Chrome plugin ingest
	h.mux.HandleFunc("GET /api/sources", h.requireAuth(h.handleListSources))
	h.mux.HandleFunc("GET /api/sources/{id}", h.requireAuth(h.handleGetSource))
	h.mux.HandleFunc("POST /api/sources/check-assets", h.requireAuth(h.handleCheckAssets))
	h.mux.HandleFunc("POST /api/sources", h.requireAuth(h.handleUpsertSources))
	h.mux.HandleFunc("DELETE /api/sources/{id}", h.requireAuth(h.handleDeleteSource))

	// Global shared assets (assets/<sha256_16>.<ext>)
	h.mux.HandleFunc("PUT /api/assets/{hash}", h.requireAuth(h.handlePutAsset))
	h.mux.HandleFunc("GET /api/assets/{hash}", h.handleGetAsset)
	h.mux.HandleFunc("GET /api/workspace/assets/{hash}", h.handleGetAsset)
	h.mux.HandleFunc("POST /api/assets/prune", h.requireAuth(h.handleWorkspaceGC))

	// Local UI preference, streaming ZIP packager, and static site publish
	h.mux.HandleFunc("PUT /api/state/last-active-project", h.requireAuth(h.handleSetLastActiveProject))
	h.mux.HandleFunc("POST /api/export/zip", h.requireAuth(h.handleExportZip))
	h.mux.HandleFunc("GET /api/site/status", h.requireAuth(h.handleGetSiteStatus))
	h.mux.HandleFunc("POST /api/site/publish", h.requireAuth(h.handlePublishSite))
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if h.cfg.Mode != config.ModeRemote && !isAllowedLocalHost(r.Host) {
		writeJSONError(w, http.StatusForbidden, "FORBIDDEN_HOST", "host not allowed")
		return
	}

	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if origin != "" {
		if !h.isAllowedOrigin(origin, r.Host) {
			writeJSONError(w, http.StatusForbidden, "FORBIDDEN_ORIGIN", "origin not allowed")
			return
		}
		w.Header().Set("Access-Control-Allow-Origin", origin)
		w.Header().Set("Vary", "Origin")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, If-Match, X-Asset-Mime, X-Asset-Kind, X-Asset-Source-Url")
		w.Header().Set("Access-Control-Max-Age", "600")
	}

	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}

	h.mux.ServeHTTP(w, r)
}

func isAllowedLocalHost(hostHeader string) bool {
	if hostHeader == "" {
		return true
	}
	host := hostHeader
	if h, _, err := net.SplitHostPort(hostHeader); err == nil {
		host = h
	}
	host = strings.ToLower(strings.Trim(host, "[]"))
	return host == "127.0.0.1" || host == "localhost" || host == "::1" || host == "wails.localhost"
}

func isLocalUIOrigin(origin string, reqHost string) bool {
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	scheme := strings.ToLower(u.Scheme)
	host := strings.ToLower(u.Hostname())
	if scheme == "wails" && host == "wails.localhost" {
		return true
	}
	if (scheme == "http" || scheme == "https") && (host == "127.0.0.1" || host == "localhost" || host == "wails.localhost") {
		return true
	}
	if reqHost != "" && strings.EqualFold(u.Host, reqHost) {
		return true
	}
	return false
}

func (h *Handler) isAllowedOrigin(origin string, reqHost string) bool {
	if strings.HasPrefix(origin, "chrome-extension://") || strings.HasPrefix(origin, "moz-extension://") {
		return true
	}
	if h.cfg.Mode != config.ModeRemote && isLocalUIOrigin(origin, reqHost) {
		return true
	}
	if reqHost != "" {
		if u, err := url.Parse(origin); err == nil && strings.EqualFold(u.Host, reqHost) {
			return true
		}
	}
	for _, allowed := range h.cfg.AllowedOrigins {
		if allowed == "*" || strings.EqualFold(allowed, origin) {
			return true
		}
	}
	return false
}

func isLoopbackRemote(remoteAddr string) bool {
	if remoteAddr == "" {
		return true
	}
	host, _, err := net.SplitHostPort(remoteAddr)
	if err != nil {
		host = remoteAddr
	}
	ip := net.ParseIP(strings.Trim(host, "[]"))
	if ip == nil {
		return host == "localhost"
	}
	return ip.IsLoopback()
}

func extractBearer(r *http.Request) string {
	auth := strings.TrimSpace(r.Header.Get("Authorization"))
	if len(auth) > 7 && strings.EqualFold(auth[:7], "Bearer ") {
		return strings.TrimSpace(auth[7:])
	}
	// EventSource (SSE) cannot set custom Authorization headers; allow query token strictly on SSE endpoint.
	if r.URL.Path == "/api/workspace/events" {
		if q := strings.TrimSpace(r.URL.Query().Get("token")); q != "" {
			return q
		}
	}
	return ""
}

func (h *Handler) validateAuthToken(token string) bool {
	if token == "" {
		return false
	}
	if h.cfg.LocalSessionToken != "" && subtle.ConstantTimeCompare([]byte(token), []byte(h.cfg.LocalSessionToken)) == 1 {
		return true
	}
	for _, st := range h.cfg.StaticTokens {
		if subtle.ConstantTimeCompare([]byte(token), []byte(st)) == 1 {
			return true
		}
	}
	_, ok, err := h.creds.ValidateToken(token)
	return err == nil && ok
}

func (h *Handler) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !h.validateAuthToken(extractBearer(r)) {
			writeJSONError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing or invalid bearer token")
			return
		}
		next(w, r)
	}
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeJSONError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]any{
		"ok":      false,
		"code":    code,
		"message": message,
	})
}

func (h *Handler) notifyChanged(kind string) {
	if h.onChanged != nil {
		h.onChanged(kind)
	}
}

// ---------- Health / Session / Pairing / Tokens ----------

func (h *Handler) handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"app":          config.AppID,
		"version":      h.cfg.Version,
		"mode":         h.cfg.Mode,
		"instanceId":   h.instanceID,
		"port":         h.port,
		"workspaceDir": h.Workspace().Root(),
		"authRequired": true,
	})
}

func (h *Handler) handleAuthVerify(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":         true,
		"app":        config.AppID,
		"version":    h.cfg.Version,
		"mode":       h.cfg.Mode,
		"instanceId": h.instanceID,
	})
}

func (h *Handler) handleLocalSession(w http.ResponseWriter, r *http.Request) {
	if h.cfg.Mode == config.ModeRemote || h.cfg.LocalSessionToken == "" {
		writeJSONError(w, http.StatusForbidden, "LOCAL_ONLY", "local session bootstrap disabled in remote mode")
		return
	}
	if !isLoopbackRemote(r.RemoteAddr) {
		writeJSONError(w, http.StatusForbidden, "LOCAL_ONLY", "loopback requests only")
		return
	}
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if origin != "" && !isLocalUIOrigin(origin, r.Host) {
		writeJSONError(w, http.StatusForbidden, "FORBIDDEN_ORIGIN", "extension origins must pair via /api/pair/request")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"token":        h.cfg.LocalSessionToken,
		"mode":         h.cfg.Mode,
		"version":      h.cfg.Version,
		"instanceId":   h.instanceID,
		"workspaceDir": h.Workspace().Root(),
	})
}

func (h *Handler) handlePairRequest(w http.ResponseWriter, r *http.Request) {
	if h.cfg.Mode == config.ModeRemote {
		writeJSONError(w, http.StatusForbidden, "PAIRING_LOCAL_ONLY", "remote instances use pre-provisioned API tokens")
		return
	}
	if !isLoopbackRemote(r.RemoteAddr) {
		writeJSONError(w, http.StatusForbidden, "PAIRING_LOCAL_ONLY", "pairing requires localhost connection")
		return
	}
	var body struct {
		ClientName string `json:"clientName"`
	}
	_ = json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&body)
	req := h.pairs.Create(body.ClientName, r.Header.Get("Origin"))
	writeJSON(w, http.StatusOK, map[string]any{
		"id":         req.ID,
		"code":       req.Code,
		"status":     req.Status,
		"expiresAt":  req.ExpiresAt,
		"instanceId": h.instanceID,
	})
}

func (h *Handler) handlePairStatus(w http.ResponseWriter, r *http.Request) {
	if h.cfg.Mode == config.ModeRemote || !isLoopbackRemote(r.RemoteAddr) {
		writeJSONError(w, http.StatusForbidden, "PAIRING_LOCAL_ONLY", "pairing status is local only")
		return
	}
	id := r.PathValue("id")
	req, token, ok := h.pairs.Poll(id)
	if !ok {
		writeJSONError(w, http.StatusNotFound, "PAIR_NOT_FOUND", "pair request not found")
		return
	}
	resp := map[string]any{
		"id":         req.ID,
		"status":     req.Status,
		"expiresAt":  req.ExpiresAt,
		"instanceId": h.instanceID,
	}
	if token != "" {
		resp["token"] = token
	}
	writeJSON(w, http.StatusOK, resp)
}

func (h *Handler) handlePairPending(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"requests": h.pairs.ListPending(),
	})
}

func (h *Handler) handlePairApprove(w http.ResponseWriter, r *http.Request) {
	req, err := h.ApprovePair(r.PathValue("id"))
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "PAIR_APPROVE_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "request": req})
}

func (h *Handler) handlePairReject(w http.ResponseWriter, r *http.Request) {
	req, err := h.RejectPair(r.PathValue("id"))
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "PAIR_REJECT_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "request": req})
}

func (h *Handler) handleListTokens(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"tokens": h.creds.ListTokens()})
}

func (h *Handler) handleCreateToken(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name  string `json:"name"`
		Scope string `json:"scope"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&body); err != nil {
		writeJSONError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON")
		return
	}
	plain, rec, err := h.creds.CreateToken(body.Name, body.Scope)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "TOKEN_CREATE_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"token":  plain,
		"record": rec,
	})
}

func (h *Handler) handleRevokeToken(w http.ResponseWriter, r *http.Request) {
	if err := h.creds.RevokeToken(r.PathValue("id")); err != nil {
		if errors.Is(err, credentials.ErrNotFound) {
			writeJSONError(w, http.StatusNotFound, "NOT_FOUND", "token not found")
			return
		}
		writeJSONError(w, http.StatusInternalServerError, "TOKEN_REVOKE_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// ---------- Workspace Info / Events / Reindex / GC ----------

func (h *Handler) handleWorkspaceInfo(w http.ResponseWriter, _ *http.Request) {
	info, err := h.Workspace().Info()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "WORKSPACE_INFO_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"workspaceDir":      info.WorkspaceDir,
		"projectCount":      info.ProjectCount,
		"pageCount":         info.PageCount,
		"sourceCount":       info.SourceCount,
		"assetCount":        info.AssetCount,
		"lastActiveProject": h.creds.GetLastActiveProject(),
		"recentWorkspaces":  h.creds.GetRecentWorkspaces(),
	})
}

func (h *Handler) handleSwitchWorkspace(w http.ResponseWriter, r *http.Request) {
	if h.cfg.Mode == config.ModeRemote {
		writeJSONError(w, http.StatusForbidden, "LOCAL_ONLY", "workspace switching is disabled in remote mode")
		return
	}
	var body struct {
		Path         string `json:"path"`
		InitScaffold bool   `json:"initScaffold"`
		InitGit      bool   `json:"initGit"`
		Title        string `json:"title"`
		RemoteURL    string `json:"remoteUrl"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 16*1024)).Decode(&body); err != nil {
		writeJSONError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON")
		return
	}

	resolvedDir, err := workspace.ExpandAndValidateWorkspaceDir(body.Path)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "INVALID_WORKSPACE_PATH", err.Error())
		return
	}

	h.assetMaintenance.Lock()
	defer h.assetMaintenance.Unlock()

	if body.InitScaffold {
		if err := workspace.ScaffoldWorkspaceDir(resolvedDir, body.Title); err != nil {
			writeJSONError(w, http.StatusInternalServerError, "WORKSPACE_INIT_FAILED", err.Error())
			return
		}
	}

	nextWS, err := workspace.Open(resolvedDir)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "WORKSPACE_OPEN_FAILED", err.Error())
		return
	}

	if body.InitGit {
		if _, gitErr := nextWS.GitInit(body.RemoteURL); gitErr != nil {
			_ = nextWS.Close()
			writeJSONError(w, http.StatusBadRequest, "GIT_INIT_FAILED", gitErr.Error())
			return
		}
	}

	h.wsMu.Lock()
	oldWS := h.ws
	h.bindWorkspaceLocked(nextWS)
	h.wsMu.Unlock()

	if oldWS != nil && oldWS != nextWS {
		_ = oldWS.Close()
	}

	_ = h.creds.SetActiveWorkspace(nextWS.Root())
	_ = h.creds.SetLastActiveProject("")

	h.broadcastEvent(workspace.WorkspaceEvent{
		Kind:      "workspace-switched",
		Paths:     []string{nextWS.Root()},
		Timestamp: time.Now().UTC().Format(time.RFC3339Nano),
	})
	h.notifyChanged("workspace-switched")

	info, _ := nextWS.Info()
	gitStatus, _ := nextWS.GitStatus()
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":               true,
		"workspaceDir":     info.WorkspaceDir,
		"projectCount":     info.ProjectCount,
		"pageCount":        info.PageCount,
		"sourceCount":      info.SourceCount,
		"assetCount":       info.AssetCount,
		"recentWorkspaces": h.creds.GetRecentWorkspaces(),
		"git":              gitStatus,
	})
}

func (h *Handler) handlePickWorkspaceDirectory(w http.ResponseWriter, r *http.Request) {
	if h.cfg.Mode == config.ModeRemote || !isLoopbackRemote(r.RemoteAddr) {
		writeJSONError(w, http.StatusForbidden, "LOCAL_ONLY", "directory picker is only available in local/desktop mode")
		return
	}
	res, err := workspace.PickLocalDirectory(r.Context(), "选择或新建 Refolio 工作区文件夹")
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "PICK_DIRECTORY_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":        true,
		"path":      res.Path,
		"cancelled": res.Cancelled,
	})
}

func (h *Handler) handleGitStatus(w http.ResponseWriter, _ *http.Request) {
	status, err := h.Workspace().GitStatus()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "GIT_STATUS_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, status)
}

func (h *Handler) handleGitInit(w http.ResponseWriter, r *http.Request) {
	if h.cfg.Mode == config.ModeRemote {
		writeJSONError(w, http.StatusForbidden, "LOCAL_ONLY", "git operations are disabled in remote mode")
		return
	}
	var body struct {
		RemoteURL string `json:"remoteUrl"`
	}
	_ = json.NewDecoder(io.LimitReader(r.Body, 8*1024)).Decode(&body)
	status, err := h.Workspace().GitInit(body.RemoteURL)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "GIT_INIT_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "status": status})
}

func (h *Handler) handleGitSetRemote(w http.ResponseWriter, r *http.Request) {
	if h.cfg.Mode == config.ModeRemote {
		writeJSONError(w, http.StatusForbidden, "LOCAL_ONLY", "git operations are disabled in remote mode")
		return
	}
	var body struct {
		RemoteURL string `json:"remoteUrl"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 8*1024)).Decode(&body); err != nil {
		writeJSONError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON")
		return
	}
	status, err := h.Workspace().GitSetRemote(body.RemoteURL)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "GIT_REMOTE_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "status": status})
}

func (h *Handler) handleGitCommit(w http.ResponseWriter, r *http.Request) {
	if h.cfg.Mode == config.ModeRemote {
		writeJSONError(w, http.StatusForbidden, "LOCAL_ONLY", "git operations are disabled in remote mode")
		return
	}
	var body struct {
		Message string `json:"message"`
		Push    bool   `json:"push"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 16*1024)).Decode(&body); err != nil {
		writeJSONError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON")
		return
	}
	res, err := h.Workspace().GitCommit(body.Message, body.Push)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{
			"ok":        false,
			"code":      "GIT_COMMIT_FAILED",
			"message":   err.Error(),
			"committed": res.Committed,
			"pushed":    res.Pushed,
			"status":    res.Status,
		})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":        true,
		"committed": res.Committed,
		"pushed":    res.Pushed,
		"commit":    res.Commit,
		"message":   res.Message,
		"status":    res.Status,
	})
}

func (h *Handler) handleGitPush(w http.ResponseWriter, _ *http.Request) {
	if h.cfg.Mode == config.ModeRemote {
		writeJSONError(w, http.StatusForbidden, "LOCAL_ONLY", "git operations are disabled in remote mode")
		return
	}
	res, err := h.Workspace().GitPush()
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "GIT_PUSH_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":     true,
		"pushed": res.Pushed,
		"output": res.Output,
		"status": res.Status,
	})
}

func (h *Handler) handleWorkspaceEvents(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeJSONError(w, http.StatusInternalServerError, "SSE_UNSUPPORTED", "streaming unsupported")
		return
	}
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.WriteHeader(http.StatusOK)

	_, _ = fmt.Fprintf(w, "event: ready\ndata: {\"workspaceDir\":%q}\n\n", h.Workspace().Root())
	flusher.Flush()

	ch := make(chan workspace.WorkspaceEvent, 16)
	unsub := h.subscribeEvents(func(ev workspace.WorkspaceEvent) {
		select {
		case ch <- ev:
		default:
		}
	})
	defer unsub()

	keepalive := time.NewTicker(25 * time.Second)
	defer keepalive.Stop()

	for {
		select {
		case <-r.Context().Done():
			return
		case ev := <-ch:
			payload, _ := json.Marshal(ev)
			_, _ = fmt.Fprintf(w, "event: workspace-changed\ndata: %s\n\n", payload)
			flusher.Flush()
		case <-keepalive.C:
			_, _ = fmt.Fprint(w, ": ping\n\n")
			flusher.Flush()
		}
	}
}

func (h *Handler) handleWorkspaceReindex(w http.ResponseWriter, _ *http.Request) {
	ws := h.Workspace()
	if err := ws.RebuildIndex(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "REINDEX_FAILED", err.Error())
		return
	}
	info, _ := ws.Info()
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "info": info})
}

func (h *Handler) handleWorkspaceGC(w http.ResponseWriter, r *http.Request) {
	var body struct {
		DryRun bool `json:"dryRun"`
	}
	_ = json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&body)

	h.assetMaintenance.Lock()
	defer h.assetMaintenance.Unlock()

	res, err := h.Workspace().GCAssets(body.DryRun)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "GC_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":              true,
		"totalAssets":     res.TotalAssets,
		"referencedCount": res.ReferencedCount,
		"orphanedAssets":  res.OrphanedAssets,
		"deletedAssets":   res.DeletedAssets,
		"deletedCount":    len(res.DeletedAssets),
	})
}

// ---------- Site Config (refolio.yaml) ----------

func (h *Handler) handleGetSiteConfig(w http.ResponseWriter, _ *http.Request) {
	cfg, rawYAML, err := h.Workspace().ReadSiteConfig()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "SITE_CONFIG_READ_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"config":  cfg,
		"rawYaml": rawYAML,
	})
}

func (h *Handler) handleSetSiteConfig(w http.ResponseWriter, r *http.Request) {
	rawBody, err := io.ReadAll(io.LimitReader(r.Body, 2<<20))
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "BAD_REQUEST", "failed to read body")
		return
	}
	var envelope struct {
		RawYAML string                `json:"rawYaml"`
		Config  *workspace.SiteConfig `json:"config"`
	}
	if err := json.Unmarshal(rawBody, &envelope); err != nil {
		writeJSONError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON")
		return
	}

	ws := h.Workspace()
	var saved workspace.SiteConfig
	if strings.TrimSpace(envelope.RawYAML) != "" {
		saved, err = ws.WriteSiteConfigYAML(envelope.RawYAML)
	} else if envelope.Config != nil {
		saved, err = ws.WriteSiteConfig(*envelope.Config)
	} else {
		var direct workspace.SiteConfig
		if err := json.Unmarshal(rawBody, &direct); err != nil {
			writeJSONError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid site config")
			return
		}
		saved, err = ws.WriteSiteConfig(direct)
	}
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "SITE_CONFIG_WRITE_FAILED", err.Error())
		return
	}
	h.notifyChanged("site-config")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "config": saved})
}

// ---------- Projects / Pages / Widgets ----------

func (h *Handler) handleListProjects(w http.ResponseWriter, _ *http.Request) {
	projects, err := h.Workspace().ListProjects()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "PROJECTS_LIST_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"projects": projects})
}

func (h *Handler) handleGetProject(w http.ResponseWriter, r *http.Request) {
	detail, err := h.Workspace().GetProject(r.PathValue("slug"))
	if err != nil {
		if errors.Is(err, workspace.ErrNotFound) {
			writeJSONError(w, http.StatusNotFound, "NOT_FOUND", "project not found")
			return
		}
		if errors.Is(err, workspace.ErrInvalidPath) {
			writeJSONError(w, http.StatusBadRequest, "INVALID_SLUG", err.Error())
			return
		}
		writeJSONError(w, http.StatusInternalServerError, "PROJECT_READ_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

func (h *Handler) handleSaveProject(w http.ResponseWriter, r *http.Request) {
	var cfg workspace.ProjectConfig
	if err := json.NewDecoder(io.LimitReader(r.Body, 2<<20)).Decode(&cfg); err != nil {
		writeJSONError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid project config JSON")
		return
	}
	detail, err := h.Workspace().SaveProjectConfig(r.PathValue("slug"), cfg)
	if err != nil {
		if errors.Is(err, workspace.ErrInvalidPath) {
			writeJSONError(w, http.StatusBadRequest, "INVALID_SLUG", err.Error())
			return
		}
		writeJSONError(w, http.StatusInternalServerError, "PROJECT_WRITE_FAILED", err.Error())
		return
	}
	h.notifyChanged("project")
	writeJSON(w, http.StatusOK, detail)
}

func (h *Handler) handleDeleteProject(w http.ResponseWriter, r *http.Request) {
	if err := h.Workspace().DeleteProject(r.PathValue("slug")); err != nil {
		if errors.Is(err, workspace.ErrNotFound) {
			writeJSONError(w, http.StatusNotFound, "NOT_FOUND", "project not found")
			return
		}
		if errors.Is(err, workspace.ErrInvalidPath) {
			writeJSONError(w, http.StatusBadRequest, "INVALID_SLUG", err.Error())
			return
		}
		writeJSONError(w, http.StatusInternalServerError, "PROJECT_DELETE_FAILED", err.Error())
		return
	}
	h.notifyChanged("project")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (h *Handler) handleGetPage(w http.ResponseWriter, r *http.Request) {
	doc, err := h.Workspace().GetPage(r.PathValue("slug"), r.PathValue("pageSlug"))
	if err != nil {
		if errors.Is(err, workspace.ErrNotFound) {
			writeJSONError(w, http.StatusNotFound, "NOT_FOUND", "page not found")
			return
		}
		if errors.Is(err, workspace.ErrInvalidPath) {
			writeJSONError(w, http.StatusBadRequest, "INVALID_SLUG", err.Error())
			return
		}
		writeJSONError(w, http.StatusInternalServerError, "PAGE_READ_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, doc)
}

func (h *Handler) handlePutPage(w http.ResponseWriter, r *http.Request) {
	var body struct {
		RawMDX string `json:"rawMdx"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 16<<20)).Decode(&body); err != nil {
		writeJSONError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON")
		return
	}
	doc, err := h.Workspace().PutPage(r.PathValue("slug"), r.PathValue("pageSlug"), body.RawMDX)
	if err != nil {
		if errors.Is(err, workspace.ErrInvalidPath) {
			writeJSONError(w, http.StatusBadRequest, "INVALID_SLUG", err.Error())
			return
		}
		writeJSONError(w, http.StatusInternalServerError, "PAGE_WRITE_FAILED", err.Error())
		return
	}
	h.notifyChanged("page")
	writeJSON(w, http.StatusOK, doc)
}

func (h *Handler) handleDeletePage(w http.ResponseWriter, r *http.Request) {
	if err := h.Workspace().DeletePage(r.PathValue("slug"), r.PathValue("pageSlug")); err != nil {
		if errors.Is(err, workspace.ErrNotFound) {
			writeJSONError(w, http.StatusNotFound, "NOT_FOUND", "page not found")
			return
		}
		if errors.Is(err, workspace.ErrInvalidPath) {
			writeJSONError(w, http.StatusBadRequest, "INVALID_SLUG", err.Error())
			return
		}
		writeJSONError(w, http.StatusInternalServerError, "PAGE_DELETE_FAILED", err.Error())
		return
	}
	h.notifyChanged("page")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (h *Handler) handleGetWidget(w http.ResponseWriter, r *http.Request) {
	raw, err := h.Workspace().GetWidget(r.PathValue("slug"), r.PathValue("widgetId"))
	if err != nil {
		if errors.Is(err, workspace.ErrNotFound) {
			writeJSONError(w, http.StatusNotFound, "NOT_FOUND", "widget not found")
			return
		}
		if errors.Is(err, workspace.ErrInvalidPath) {
			writeJSONError(w, http.StatusBadRequest, "INVALID_ID", err.Error())
			return
		}
		writeJSONError(w, http.StatusInternalServerError, "WIDGET_READ_FAILED", err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(raw)
}

func (h *Handler) handlePutWidget(w http.ResponseWriter, r *http.Request) {
	raw, err := io.ReadAll(io.LimitReader(r.Body, 16<<20))
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "BAD_REQUEST", "failed to read widget body")
		return
	}
	if err := h.Workspace().PutWidget(r.PathValue("slug"), r.PathValue("widgetId"), json.RawMessage(raw)); err != nil {
		if errors.Is(err, workspace.ErrInvalidPath) {
			writeJSONError(w, http.StatusBadRequest, "INVALID_ID", err.Error())
			return
		}
		writeJSONError(w, http.StatusBadRequest, "WIDGET_WRITE_FAILED", err.Error())
		return
	}
	h.notifyChanged("widget")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (h *Handler) handleDeleteWidget(w http.ResponseWriter, r *http.Request) {
	if err := h.Workspace().DeleteWidget(r.PathValue("slug"), r.PathValue("widgetId")); err != nil {
		if errors.Is(err, workspace.ErrNotFound) {
			writeJSONError(w, http.StatusNotFound, "NOT_FOUND", "widget not found")
			return
		}
		writeJSONError(w, http.StatusInternalServerError, "WIDGET_DELETE_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// ---------- Sources & Assets (Chrome Plugin Ingest + Studio) ----------

func (h *Handler) handleListSources(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	includePayload := r.URL.Query().Get("includePayload") == "1" || r.URL.Query().Get("includePayload") == "true"
	sources, err := h.Workspace().ListSources(q, includePayload)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "SOURCES_LIST_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"sources": sources})
}

func (h *Handler) handleGetSource(w http.ResponseWriter, r *http.Request) {
	src, err := h.Workspace().GetSource(r.PathValue("id"))
	if err != nil {
		if errors.Is(err, workspace.ErrNotFound) {
			writeJSONError(w, http.StatusNotFound, "NOT_FOUND", "source not found")
			return
		}
		if errors.Is(err, workspace.ErrInvalidPath) {
			writeJSONError(w, http.StatusBadRequest, "INVALID_ID", err.Error())
			return
		}
		writeJSONError(w, http.StatusInternalServerError, "SOURCE_READ_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, src)
}

func (h *Handler) handleCheckAssets(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Hashes []string `json:"hashes"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil {
		writeJSONError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON")
		return
	}
	existsMap := h.Workspace().ReserveExistingAssets(body.Hashes)
	missing := make([]string, 0)
	existing := make([]string, 0)
	for _, hash := range body.Hashes {
		if existsMap[hash] {
			existing = append(existing, hash)
		} else {
			missing = append(missing, hash)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"existing": existing,
		"missing":  missing,
	})
}

func (h *Handler) handleUpsertSources(w http.ResponseWriter, r *http.Request) {
	h.assetMaintenance.RLock()
	defer h.assetMaintenance.RUnlock()

	rawBody, err := io.ReadAll(io.LimitReader(r.Body, 64<<20))
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "BAD_REQUEST", "failed to read body")
		return
	}

	var envelope struct {
		Sources []json.RawMessage `json:"sources"`
		Source  json.RawMessage   `json:"source"`
	}
	if err := json.Unmarshal(rawBody, &envelope); err != nil {
		writeJSONError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON")
		return
	}

	payloads := envelope.Sources
	if len(payloads) == 0 && len(envelope.Source) > 0 {
		payloads = []json.RawMessage{envelope.Source}
	}
	if len(payloads) == 0 {
		writeJSONError(w, http.StatusBadRequest, "EMPTY_SOURCES", "no sources provided")
		return
	}

	ids, err := h.Workspace().UpsertSources(payloads)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "SOURCES_UPSERT_FAILED", err.Error())
		return
	}
	h.notifyChanged("sources")
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":    true,
		"ids":   ids,
		"count": len(ids),
	})
}

func (h *Handler) handleDeleteSource(w http.ResponseWriter, r *http.Request) {
	if err := h.Workspace().DeleteSource(r.PathValue("id")); err != nil {
		if errors.Is(err, workspace.ErrNotFound) {
			writeJSONError(w, http.StatusNotFound, "NOT_FOUND", "source not found")
			return
		}
		if errors.Is(err, workspace.ErrInvalidPath) {
			writeJSONError(w, http.StatusBadRequest, "INVALID_ID", err.Error())
			return
		}
		writeJSONError(w, http.StatusInternalServerError, "SOURCE_DELETE_FAILED", err.Error())
		return
	}
	h.notifyChanged("sources")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (h *Handler) handlePutAsset(w http.ResponseWriter, r *http.Request) {
	h.assetMaintenance.RLock()
	defer h.assetMaintenance.RUnlock()

	expectedHash := strings.TrimSpace(r.PathValue("hash"))
	mimeType := strings.TrimSpace(r.Header.Get("X-Asset-Mime"))
	if mimeType == "" {
		mimeType = strings.TrimSpace(r.Header.Get("Content-Type"))
	}

	info, err := h.Workspace().PutAsset(expectedHash, mimeType, r.Body, maxAssetUploadBytes)
	if err != nil {
		switch {
		case errors.Is(err, workspace.ErrHashMismatch):
			writeJSONError(w, http.StatusBadRequest, "HASH_MISMATCH", err.Error())
		case errors.Is(err, workspace.ErrTooLarge):
			writeJSONError(w, http.StatusRequestEntityTooLarge, "ASSET_TOO_LARGE", err.Error())
		case errors.Is(err, workspace.ErrInvalidPath):
			writeJSONError(w, http.StatusBadRequest, "INVALID_HASH", err.Error())
		default:
			writeJSONError(w, http.StatusInternalServerError, "ASSET_WRITE_FAILED", err.Error())
		}
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":       true,
		"hash":     info.Hash,
		"filename": info.Filename,
		"path":     info.Path,
		"mime":     info.Mime,
		"size":     info.Size,
	})
}

func (h *Handler) handleGetAsset(w http.ResponseWriter, r *http.Request) {
	if h.cfg.Mode == config.ModeRemote {
		if !h.validateAuthToken(extractBearer(r)) {
			writeJSONError(w, http.StatusUnauthorized, "UNAUTHORIZED", "bearer token required in remote mode")
			return
		}
	}
	reader, size, mimeType, err := h.Workspace().OpenAsset(r.PathValue("hash"))
	if err != nil {
		if errors.Is(err, workspace.ErrNotFound) {
			http.NotFound(w, r)
			return
		}
		writeJSONError(w, http.StatusBadRequest, "INVALID_ASSET", err.Error())
		return
	}
	defer reader.Close()

	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if size >= 0 {
		w.Header().Set("Content-Length", fmt.Sprintf("%d", size))
	}
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, reader)
}

// ---------- Preferences / ZIP Export / Site Publish ----------

func (h *Handler) handleSetLastActiveProject(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ProjectID string `json:"projectId"`
		Slug      string `json:"slug"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&body); err != nil {
		writeJSONError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON")
		return
	}
	target := strings.TrimSpace(body.Slug)
	if target == "" {
		target = strings.TrimSpace(body.ProjectID)
	}
	if err := h.creds.SetLastActiveProject(target); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "STATE_SAVE_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "slug": target})
}

func (h *Handler) handleExportZip(w http.ResponseWriter, r *http.Request) {
	h.assetMaintenance.RLock()
	defer h.assetMaintenance.RUnlock()
	defer h.Workspace().HoldAssets()()

	var req exportzip.PackRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 64<<20)).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid ZIP pack request")
		return
	}
	filename := strings.TrimSpace(req.Filename)
	if filename == "" {
		filename = "refolio-export.zip"
	}
	filename = filepath.Base(filename)
	if !strings.HasSuffix(strings.ToLower(filename), ".zip") {
		filename += ".zip"
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", filename))
	if err := exportzip.WriteZip(w, req, h.Workspace()); err != nil {
		// Headers may already be sent; best-effort error if nothing written yet.
		_ = err
	}
}

func (h *Handler) handleGetSiteStatus(w http.ResponseWriter, _ *http.Request) {
	previewPath := "/site/"
	if h.cfg.Mode == config.ModeRemote {
		previewPath = "/"
	}
	writeJSON(w, http.StatusOK, sitepublish.Status(h.PublishedDir(), previewPath))
}

func (h *Handler) handlePublishSite(w http.ResponseWriter, r *http.Request) {
	h.assetMaintenance.RLock()
	defer h.assetMaintenance.RUnlock()
	defer h.Workspace().HoldAssets()()

	var req sitepublish.PublishRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 128<<20)).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid publish request")
		return
	}
	publishedDir := h.PublishedDir()
	pubRes, err := sitepublish.Publish(publishedDir, req, h.Workspace())
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "PUBLISH_FAILED", err.Error())
		return
	}
	previewPath := "/site/"
	if h.cfg.Mode == config.ModeRemote {
		previewPath = "/"
	}
	status := sitepublish.Status(publishedDir, previewPath)
	h.notifyChanged("site-published")
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":          true,
		"written":     pubRes.Written,
		"warnings":    pubRes.Warnings,
		"status":      status,
		"previewPath": previewPath,
	})
}
