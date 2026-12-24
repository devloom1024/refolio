package api

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/devloom1024/refolio/studio/internal/config"
	"github.com/devloom1024/refolio/studio/internal/credentials"
	"github.com/devloom1024/refolio/studio/internal/workspace"
)

func newTestHandler(t *testing.T, mode config.Mode, staticTokens ...string) (*Handler, *workspace.Store, *credentials.Store) {
	t.Helper()
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "machine-config")
	wsDir := filepath.Join(tmp, "my-workspace")

	creds, err := credentials.Open(filepath.Join(dataDir, "credentials.json"))
	if err != nil {
		t.Fatalf("open credentials: %v", err)
	}
	ws, err := workspace.Open(wsDir)
	if err != nil {
		t.Fatalf("open workspace: %v", err)
	}
	t.Cleanup(func() { _ = ws.Close() })

	cfg := config.Config{
		Mode:         mode,
		Host:         "127.0.0.1",
		Port:         18475,
		DataDir:      dataDir,
		WorkspaceDir: wsDir,
		Version:      "0.8.0",
		StaticTokens: staticTokens,
	}
	if mode != config.ModeRemote {
		cfg.LocalSessionToken = "rfl_local_test_token"
	}

	h, err := NewHandler(cfg, creds, ws, 18475, nil)
	if err != nil {
		t.Fatalf("NewHandler: %v", err)
	}
	return h, ws, creds
}

func doJSONReq(t *testing.T, h http.Handler, method, path, token string, body any, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	var reader io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			t.Fatalf("marshal body: %v", err)
		}
		reader = bytes.NewReader(b)
	}
	req := httptest.NewRequest(method, path, reader)
	req.Host = "127.0.0.1:18475"
	req.RemoteAddr = "127.0.0.1:54321"
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestHealthAndSecurityGuards(t *testing.T) {
	h, ws, _ := newTestHandler(t, config.ModeLocal)

	// Health returns workspaceDir
	rec := doJSONReq(t, h, http.MethodGet, "/api/health", "", nil, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("health status = %d", rec.Code)
	}
	var health map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &health)
	if health["workspaceDir"] != ws.Root() {
		t.Fatalf("expected workspaceDir=%q, got %v", ws.Root(), health["workspaceDir"])
	}

	// DNS rebinding guard blocks non-local Host
	badHostReq := httptest.NewRequest(http.MethodGet, "/api/health", nil)
	badHostReq.Host = "evil.attacker.com"
	badHostRec := httptest.NewRecorder()
	h.ServeHTTP(badHostRec, badHostReq)
	if badHostRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for evil Host, got %d", badHostRec.Code)
	}

	// Local session blocked for chrome-extension origin
	extRec := doJSONReq(t, h, http.MethodGet, "/api/session/local", "", nil, map[string]string{
		"Origin": "chrome-extension://abcdefghijklmnop",
	})
	if extRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for chrome-extension local session bootstrap, got %d", extRec.Code)
	}

	// Protected route rejects missing token
	unauthRec := doJSONReq(t, h, http.MethodGet, "/api/workspace/projects", "", nil, nil)
	if unauthRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", unauthRec.Code)
	}
}

func TestPairingSourcesAssetsWorkspaceMdxAndZipExport(t *testing.T) {
	h, ws, creds := newTestHandler(t, config.ModeLocal)

	// 1. Extension pairs with local Studio -> token stored in out-of-repo credentials.json (NOT inside workspaceDir!)
	pairRec := doJSONReq(t, h, http.MethodPost, "/api/pair/request", "", map[string]string{
		"clientName": "Refolio Clipper",
	}, map[string]string{"Origin": "chrome-extension://testext"})
	if pairRec.Code != http.StatusOK {
		t.Fatalf("pair request failed: %d %s", pairRec.Code, pairRec.Body.String())
	}
	var pairResp struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(pairRec.Body.Bytes(), &pairResp)

	approveRec := doJSONReq(t, h, http.MethodPost, "/api/pair/approve/"+pairResp.ID, "rfl_local_test_token", nil, nil)
	if approveRec.Code != http.StatusOK {
		t.Fatalf("pair approve failed: %d", approveRec.Code)
	}

	statusRec := doJSONReq(t, h, http.MethodGet, "/api/pair/status/"+pairResp.ID, "", nil, nil)
	var statusResp struct {
		Token string `json:"token"`
	}
	_ = json.Unmarshal(statusRec.Body.Bytes(), &statusResp)
	if statusResp.Token == "" {
		t.Fatalf("expected token from pair status")
	}

	// Verify credentials.json lives strictly outside workspaceDir
	if strings.HasPrefix(creds.Path(), ws.Root()) {
		t.Fatalf("credentials.json must never be inside workspace repo: %s", creds.Path())
	}

	// 2. Upload global asset + ingest source
	imgBytes := []byte("png-image-binary-data")
	sum := sha256.Sum256(imgBytes)
	imgHash := hex.EncodeToString(sum[:])

	checkRec := doJSONReq(t, h, http.MethodPost, "/api/sources/check-assets", statusResp.Token, map[string]any{
		"hashes": []string{imgHash},
	}, nil)
	if checkRec.Code != http.StatusOK || !strings.Contains(checkRec.Body.String(), imgHash) {
		t.Fatalf("check-assets failed: %d %s", checkRec.Code, checkRec.Body.String())
	}

	putAssetReq := httptest.NewRequest(http.MethodPut, "/api/assets/"+imgHash, bytes.NewReader(imgBytes))
	putAssetReq.Host = "127.0.0.1:18475"
	putAssetReq.Header.Set("Authorization", "Bearer "+statusResp.Token)
	putAssetReq.Header.Set("X-Asset-Mime", "image/png")
	putAssetRec := httptest.NewRecorder()
	h.ServeHTTP(putAssetRec, putAssetReq)
	if putAssetRec.Code != http.StatusOK {
		t.Fatalf("put asset failed: %d %s", putAssetRec.Code, putAssetRec.Body.String())
	}

	srcRec := doJSONReq(t, h, http.MethodPost, "/api/sources", statusResp.Token, map[string]any{
		"sources": []any{
			map[string]any{
				"id":         "src_transformer",
				"importedAt": "2026-12-12T10:00:00Z",
				"document": map[string]any{
					"id":       "src_transformer",
					"title":    "Attention Is All You Need",
					"provider": "chatgpt",
					"assets":   []any{map[string]any{"id": "i1", "kind": "image", "mime": "image/png", "assetHash": imgHash}},
					"messages": []any{map[string]any{"id": "m1", "role": "assistant", "blocks": []any{map[string]any{"type": "markdown", "value": "Scaled Dot-Product Attention formula"}}}},
				},
			},
		},
	}, nil)
	if srcRec.Code != http.StatusOK {
		t.Fatalf("upsert source failed: %d %s", srcRec.Code, srcRec.Body.String())
	}

	// Search sources via derived FTS5 index
	ftsRec := doJSONReq(t, h, http.MethodGet, "/api/sources?q=Dot-Product", statusResp.Token, nil, nil)
	if ftsRec.Code != http.StatusOK || !strings.Contains(ftsRec.Body.String(), "src_transformer") {
		t.Fatalf("source FTS search failed: %d %s", ftsRec.Code, ftsRec.Body.String())
	}

	// 3. Create Workspace project, write MDX page & widget via API
	projRec := doJSONReq(t, h, http.MethodPut, "/api/workspace/projects/transformer-notes", "rfl_local_test_token", map[string]any{
		"title":         "Transformer 笔记",
		"publishStatus": "published",
		"sections": []any{
			map[string]any{"id": "basics", "title": "基础", "pages": []string{"intro"}},
		},
	}, nil)
	if projRec.Code != http.StatusOK {
		t.Fatalf("save project failed: %d %s", projRec.Code, projRec.Body.String())
	}

	pageRec := doJSONReq(t, h, http.MethodPut, "/api/workspace/projects/transformer-notes/pages/intro", "rfl_local_test_token", map[string]any{
		"rawMdx": "---\ntitle: 入门导读\n---\n\n初始正文。\n",
	}, nil)
	if pageRec.Code != http.StatusOK {
		t.Fatalf("put page failed: %d %s", pageRec.Code, pageRec.Body.String())
	}

	// 4. External edit directly on disk is immediately visible via GET /api/workspace/projects/{slug}/pages/{pageSlug}
	diskPagePath := filepath.Join(ws.Root(), "projects", "transformer-notes", "intro.mdx")
	if err := os.WriteFile(diskPagePath, []byte("---\ntitle: 外部编辑器改过的标题\n---\n\n来自 VS Code 的最新正文。\n"), 0o644); err != nil {
		t.Fatalf("external write failed: %v", err)
	}
	getPageRec := doJSONReq(t, h, http.MethodGet, "/api/workspace/projects/transformer-notes/pages/intro", "rfl_local_test_token", nil, nil)
	if getPageRec.Code != http.StatusOK || !strings.Contains(getPageRec.Body.String(), "外部编辑器改过的标题") {
		t.Fatalf("expected external edit visible immediately, got %d %s", getPageRec.Code, getPageRec.Body.String())
	}

	// 5. Streaming ZIP export pulls asset from workspace global assets/
	zipRec := doJSONReq(t, h, http.MethodPost, "/api/export/zip", "rfl_local_test_token", map[string]any{
		"filename": "bundle.zip",
		"files":    []any{map[string]any{"path": "README.md", "content": "# Hello"}},
		"assetRefs": []any{map[string]any{
			"path":      "assets/" + imgHash[:16] + ".png",
			"assetHash": imgHash,
		}},
	}, nil)
	if zipRec.Code != http.StatusOK {
		t.Fatalf("export zip failed: %d", zipRec.Code)
	}
	zr, err := zip.NewReader(bytes.NewReader(zipRec.Body.Bytes()), int64(zipRec.Body.Len()))
	if err != nil || len(zr.File) != 2 {
		t.Fatalf("expected 2 files in zip, err=%v count=%d", err, len(zr.File))
	}
}

func TestRemoteModeAuthAndIsolation(t *testing.T) {
	h, _, _ := newTestHandler(t, config.ModeRemote, "remote-secret-token")

	// Local session & pairing disabled in remote mode
	if rec := doJSONReq(t, h, http.MethodGet, "/api/session/local", "", nil, nil); rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for local session in remote mode, got %d", rec.Code)
	}
	if rec := doJSONReq(t, h, http.MethodPost, "/api/pair/request", "", nil, nil); rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for pair request in remote mode, got %d", rec.Code)
	}

	// Asset GET requires auth in remote mode
	if rec := doJSONReq(t, h, http.MethodGet, "/api/assets/1234567890abcdef", "", nil, nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for unauthenticated asset GET in remote mode, got %d", rec.Code)
	}

	// Valid static bearer token works
	if rec := doJSONReq(t, h, http.MethodGet, "/api/auth/verify", "remote-secret-token", nil, nil); rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for remote static token, got %d", rec.Code)
	}

	// Workspace switching & Git write actions are blocked in remote mode
	if rec := doJSONReq(t, h, http.MethodPost, "/api/workspace/switch", "remote-secret-token", map[string]any{"path": "/tmp/nope"}, nil); rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for workspace switch in remote mode, got %d", rec.Code)
	}
}

func TestWorkspaceSwitchAndGitEndpoints(t *testing.T) {
	h, _, creds := newTestHandler(t, config.ModeLocal)
	newWsDir := filepath.Join(t.TempDir(), "second-kb")

	swRec := doJSONReq(t, h, http.MethodPost, "/api/workspace/switch", "rfl_local_test_token", map[string]any{
		"path":         newWsDir,
		"initScaffold": true,
		"initGit":      true,
		"title":        "第二个知识库",
	}, nil)
	if swRec.Code != http.StatusOK {
		t.Fatalf("workspace switch failed: %d %s", swRec.Code, swRec.Body.String())
	}

	if creds.GetActiveWorkspace() != newWsDir {
		t.Fatalf("expected activeWorkspace=%q, got %q", newWsDir, creds.GetActiveWorkspace())
	}

	// Starter project created by scaffold is immediately served by API
	projRec := doJSONReq(t, h, http.MethodGet, "/api/workspace/projects", "rfl_local_test_token", nil, nil)
	if projRec.Code != http.StatusOK || !strings.Contains(projRec.Body.String(), "getting-started") {
		t.Fatalf("expected starter project in switched workspace, got %d %s", projRec.Code, projRec.Body.String())
	}

	// Git status reports initialized repo with dirty starter files
	gitRec := doJSONReq(t, h, http.MethodGet, "/api/workspace/git/status", "rfl_local_test_token", nil, nil)
	if gitRec.Code != http.StatusOK || !strings.Contains(gitRec.Body.String(), `"isRepo":true`) {
		t.Fatalf("expected initialized git repo, got %d %s", gitRec.Code, gitRec.Body.String())
	}
}

func TestWorkspaceRequestFormats(t *testing.T) {
	h, _, creds := newTestHandler(t, config.ModeLocal)
	request := func(method, path string, body any, want int) {
		t.Helper()
		rec := doJSONReq(t, h, method, path, "rfl_local_test_token", body, nil)
		if rec.Code != want {
			t.Fatalf("%s %s: got %d, want %d: %s", method, path, rec.Code, want, rec.Body.String())
		}
	}
	request(http.MethodGet, "/api/site/config", nil, http.StatusNotFound)
	request(http.MethodPost, "/api/assets/prune", nil, http.StatusMethodNotAllowed)
	request(http.MethodPost, "/api/sources", map[string]any{"source": map[string]string{"id": "old"}}, http.StatusBadRequest)

	const site = "/api/workspace/site-config"
	request(http.MethodPut, site, map[string]any{"config": map[string]string{"title": "New site"}}, http.StatusOK)
	request(http.MethodPut, site, map[string]string{"title": "Old site"}, http.StatusBadRequest)
	if cfg, _, err := h.Workspace().ReadSiteConfig(); err != nil || cfg.Title != "New site" {
		t.Fatalf("unexpected site config: %+v, %v", cfg, err)
	}
	const recent = "/api/state/last-active-project"
	request(http.MethodPut, recent, map[string]string{"slug": "intro"}, http.StatusOK)
	request(http.MethodPut, recent, map[string]string{"projectId": "old"}, http.StatusBadRequest)
	if got := creds.GetLastActiveProject(); got != "intro" {
		t.Fatalf("unexpected last project: %q", got)
	}
	request(http.MethodPut, recent, map[string]string{"slug": ""}, http.StatusOK)
}
