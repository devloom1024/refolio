package workspace

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestWorkspaceCRUDIndexRebuildGCAndFsnotify(t *testing.T) {
	wsDir := t.TempDir()
	ws, err := Open(wsDir)
	if err != nil {
		t.Fatalf("Open workspace: %v", err)
	}
	defer ws.Close()

	// 1. Site config (refolio.yaml)
	savedCfg, err := ws.WriteSiteConfig(SiteConfig{
		Title:       "我的知识库",
		Description: "MDX + GitHub",
		BasePath:    "/",
		Theme:       "editorial",
	})
	if err != nil || savedCfg.Title != "我的知识库" {
		t.Fatalf("WriteSiteConfig failed: %+v err=%v", savedCfg, err)
	}
	readCfg, _, err := ws.ReadSiteConfig()
	if err != nil || readCfg.Theme != "editorial" {
		t.Fatalf("ReadSiteConfig mismatch: %+v err=%v", readCfg, err)
	}

	// 2. Global shared assets (referenced + orphaned)
	refBytes := []byte("referenced-image-png")
	refSum := sha256.Sum256(refBytes)
	refHash := hex.EncodeToString(refSum[:])
	refInfo, err := ws.PutAsset(refHash, "image/png", bytes.NewReader(refBytes), 1<<20)
	if err != nil {
		t.Fatalf("PutAsset referenced: %v", err)
	}
	orphanBytes := []byte("orphan-image-png")
	orphanSum := sha256.Sum256(orphanBytes)
	orphanHash := hex.EncodeToString(orphanSum[:])
	orphanInfo, err := ws.PutAsset(orphanHash, "image/png", bytes.NewReader(orphanBytes), 1<<20)
	if err != nil {
		t.Fatalf("PutAsset orphan: %v", err)
	}

	// 3. Project + MDX page + Widget
	_, err = ws.SaveProjectConfig("llm-notes", ProjectConfig{
		Title:         "LLM 笔记",
		PublishStatus: "published",
		Sections: []ProjectSection{
			{ID: "basics", Title: "基础", Pages: []string{"attention"}},
		},
	})
	if err != nil {
		t.Fatalf("SaveProjectConfig: %v", err)
	}

	pageMDX := "---\ntitle: 注意力机制\ntags: [llm]\n---\n\n![示意图](../../" + refInfo.Path + ")\n\n<DilWidget src=\"./widgets/demo.dil.json\" title=\"演示\" />\n"
	doc, err := ws.PutPage("llm-notes", "attention", pageMDX)
	if err != nil || doc.Title != "注意力机制" {
		t.Fatalf("PutPage failed: %+v err=%v", doc, err)
	}
	if err := ws.PutWidget("llm-notes", "demo", json.RawMessage(`{"kind":"dil","code":"DIL.render(null)"}`)); err != nil {
		t.Fatalf("PutWidget failed: %v", err)
	}

	if err := os.WriteFile(filepath.Join(wsDir, "projects", "llm-notes", "widgets", "old.json"), []byte("{}"), 0644); err != nil {
		t.Fatal(err)
	}
	if project, err := ws.GetProject("llm-notes"); err != nil || len(project.Widgets) != 1 || project.Widgets[0] != "demo" {
		t.Fatalf("expected only .dil.json widgets, got %v, err=%v", project.Widgets, err)
	}

	// 4. Sources upsert strips fidelity & binary content, and indexes into FTS5
	srcPayload := json.RawMessage(`{
		"id": "src_kv_01",
		"importedAt": "2026-12-12T10:00:00Z",
		"document": {
			"id": "src_kv_01",
			"title": "KV Cache 原理",
			"sourceUrl": "https://chatgpt.com/c/kv",
			"provider": "chatgpt",
			"fidelity": {"messageFragments": {"m1": "<div>giant</div>"}},
			"assets": [{"id": "a1", "kind": "image", "mime": "image/png", "assetHash": "` + refHash + `", "content": "base64-junk"}],
			"messages": [{"id": "m1", "role": "assistant", "blocks": [{"type": "markdown", "value": "Caching Key and Value tensors accelerates decoding."}]}]
		}
	}`)
	ids, err := ws.UpsertSources([]json.RawMessage{srcPayload})
	if err != nil || len(ids) != 1 || ids[0] != "src_kv_01" {
		t.Fatalf("UpsertSources failed: ids=%v err=%v", ids, err)
	}
	diskSrc, err := os.ReadFile(filepath.Join(wsDir, "sources", "src_kv_01.json"))
	if err != nil {
		t.Fatalf("read source file: %v", err)
	}
	if strings.Contains(string(diskSrc), "fidelity") || strings.Contains(string(diskSrc), "base64-junk") {
		t.Fatalf("source JSON should strip fidelity and inline asset content: %s", string(diskSrc))
	}

	ftsMatches, err := ws.ListSources("accelerates", false)
	if err != nil || len(ftsMatches) != 1 || ftsMatches[0].ID != "src_kv_01" {
		t.Fatalf("FTS5 search failed: %+v err=%v", ftsMatches, err)
	}

	// 5. GC finds and deletes only orphaned asset
	dryGC, err := ws.GCAssets(true)
	if err != nil || len(dryGC.OrphanedAssets) != 1 || dryGC.OrphanedAssets[0] != orphanInfo.Path {
		t.Fatalf("GC dry-run mismatch: %+v err=%v", dryGC, err)
	}
	realGC, err := ws.GCAssets(false)
	if err != nil || len(realGC.DeletedAssets) != 1 || realGC.DeletedAssets[0] != orphanInfo.Path {
		t.Fatalf("GC delete mismatch: %+v err=%v", realGC, err)
	}
	if !ws.HasAssets([]string{refHash})[refHash] {
		t.Fatalf("referenced asset should still exist after GC")
	}

	// 6. Delete `.refolio/index.db` completely and verify full rebuild from disk!
	if err := ws.RebuildIndex(); err != nil {
		t.Fatalf("RebuildIndex failed: %v", err)
	}
	projs, err := ws.ListProjects()
	if err != nil || len(projs) != 1 || projs[0].PageCount != 1 {
		t.Fatalf("ListProjects after rebuild mismatch: %+v err=%v", projs, err)
	}

	// 7. External edit directly on disk (simulating VS Code / Git pull) triggers fsnotify & updates API state
	evCh := make(chan WorkspaceEvent, 4)
	unsub := ws.Subscribe(func(ev WorkspaceEvent) {
		if ev.Kind == "fs-change" {
			select {
			case evCh <- ev:
			default:
			}
		}
	})
	defer unsub()

	extPagePath := filepath.Join(wsDir, "projects", "llm-notes", "external-note.mdx")
	if err := os.WriteFile(extPagePath, []byte("---\ntitle: 外部编辑新增页面\n---\n\nHello from VS Code!\n"), 0o644); err != nil {
		t.Fatalf("write external mdx: %v", err)
	}

	select {
	case ev := <-evCh:
		if len(ev.Paths) == 0 {
			t.Fatalf("expected non-empty changed paths in fsnotify event")
		}
	case <-time.After(3 * time.Second):
		t.Fatalf("timed out waiting for fsnotify event on external .mdx edit")
	}

	detail, err := ws.GetProject("llm-notes")
	if err != nil {
		t.Fatalf("GetProject after external edit: %v", err)
	}
	if len(detail.Pages) != 2 {
		t.Fatalf("expected 2 pages after external edit, got %d", len(detail.Pages))
	}
	extDoc, err := ws.GetPage("llm-notes", "external-note")
	if err != nil || extDoc.Title != "外部编辑新增页面" {
		t.Fatalf("GetPage external-note mismatch: %+v err=%v", extDoc, err)
	}
}
