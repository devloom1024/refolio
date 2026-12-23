package workspace

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func cleanupWorkspace(t *testing.T) *Store {
	t.Helper()
	ws, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ws.Close() })
	return ws
}

func uploadTestAsset(t *testing.T, ws *Store, content string) AssetInfo {
	t.Helper()
	asset, err := ws.PutAsset("", "image/png", strings.NewReader(content), 0)
	if err != nil {
		t.Fatal(err)
	}
	return asset
}

func checkAsset(t *testing.T, ws *Store, path string, want bool) {
	t.Helper()
	_, err := os.Stat(filepath.Join(ws.Root(), path))
	if (want && err != nil) || (!want && !errors.Is(err, os.ErrNotExist)) {
		t.Fatalf("%s: expected exists=%v, stat error=%v", path, want, err)
	}
}

// Trigger the scheduled pass without waiting for a real timer in every test.
func flushAssetCleanup(t *testing.T, ws *Store) {
	t.Helper()
	ws.assets.mu.Lock()
	timer, generation := ws.assets.timer, ws.assets.generation
	ws.assets.mu.Unlock()
	if timer == nil {
		t.Fatal("expected a scheduled cleanup")
	}
	timer.Stop()
	ws.runAssetCleanup(generation)
}

func TestDeleteSourceSchedulesAssetCleanup(t *testing.T) {
	ws := cleanupWorkspace(t)
	image := uploadTestAsset(t, ws, "source")
	raw := json.RawMessage(`{"id":"source","document":{"assets":[{"assetHash":"` + image.Hash + `","mime":"image/png"}]}}`)
	if _, err := ws.UpsertSources([]json.RawMessage{raw}); err != nil {
		t.Fatal(err)
	}
	done := make(chan WorkspaceEvent, 1)
	defer ws.Subscribe(func(event WorkspaceEvent) {
		if event.Kind == "gc" {
			done <- event
		}
	})()
	if err := ws.DeleteSource("source"); err != nil {
		t.Fatal(err)
	}
	checkAsset(t, ws, image.Path, true)
	select {
	case event := <-done:
		if len(event.Paths) != 1 || event.Paths[0] != image.Path {
			t.Fatalf("unexpected event %+v", event)
		}
	case <-time.After(assetCleanupDelay + 3*time.Second):
		t.Fatal("automatic cleanup did not run")
	}
	checkAsset(t, ws, image.Path, false)
}

func TestAssetCleanupAfterBatchedDeletes(t *testing.T) {
	ws := cleanupWorkspace(t)
	image := uploadTestAsset(t, ws, "page")
	logo := uploadTestAsset(t, ws, "logo")
	shared := uploadTestAsset(t, ws, "shared")
	widget := uploadTestAsset(t, ws, "widget")
	edited := uploadTestAsset(t, ws, "removed via edit")
	if _, err := ws.SaveProjectConfig("a", ProjectConfig{Logo: "../../" + logo.Path}); err != nil {
		t.Fatal(err)
	}
	if _, err := ws.PutPage("a", "one", image.Path+" "+logo.Path+" "+widget.Path); err != nil {
		t.Fatal(err)
	}
	if _, err := ws.PutPage("a", "two", shared.Path); err != nil {
		t.Fatal(err)
	}
	if err := ws.PutWidget("a", "chart", json.RawMessage(`{"assetHash":"`+widget.Hash+`"}`)); err != nil {
		t.Fatal(err)
	}
	if _, err := ws.PutPage("b", "other", edited.Path); err != nil {
		t.Fatal(err)
	}
	if _, err := ws.PutPage("b", "other", "edited"); err != nil {
		t.Fatal(err)
	}
	if ws.assets.timer != nil {
		t.Fatal("ordinary edits should not schedule a collection")
	}
	if err := ws.DeletePage("a", "one"); err != nil {
		t.Fatal(err)
	}
	first := ws.assets.generation
	if err := ws.DeletePage("a", "two"); err != nil {
		t.Fatal(err)
	}
	ws.runAssetCleanup(first) // stale callback must not clean either batch
	checkAsset(t, ws, image.Path, true)
	// A newly saved reference from another editor must win over the old index.
	if err := os.WriteFile(filepath.Join(ws.Root(), "projects/b/other.mdx"), []byte("![img](../../"+shared.Path+")"), 0o644); err != nil {
		t.Fatal(err)
	}
	flushAssetCleanup(t, ws)
	checkAsset(t, ws, image.Path, false)
	for _, keep := range []AssetInfo{shared, logo, widget, edited} {
		checkAsset(t, ws, keep.Path, true)
	}
	if err := ws.DeleteProject("a"); err != nil {
		t.Fatal(err)
	}
	flushAssetCleanup(t, ws)
	checkAsset(t, ws, logo.Path, false)
	checkAsset(t, ws, widget.Path, false)
	checkAsset(t, ws, edited.Path, true)
	checkAsset(t, ws, shared.Path, true)
	if err := ws.DeleteProject("b"); err != nil {
		t.Fatal(err)
	}
	flushAssetCleanup(t, ws)
	checkAsset(t, ws, shared.Path, false)
	checkAsset(t, ws, edited.Path, false)
}

func TestAutomaticCleanupProtectsPendingAssetsAndUnmanagedFiles(t *testing.T) {
	ws := cleanupWorkspace(t)
	reused := uploadTestAsset(t, ws, "reused")
	pending := uploadTestAsset(t, ws, "unsaved")
	if _, err := ws.PutPage("demo", "page", reused.Path); err != nil {
		t.Fatal(err)
	}
	if !ws.ReserveExistingAssets([]string{reused.Hash})[reused.Hash] {
		t.Fatal("expected existing asset")
	}
	if err := os.WriteFile(filepath.Join(ws.Root(), "assets/photo.png"), []byte("personal"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := ws.DeleteProject("demo"); err != nil {
		t.Fatal(err)
	}
	flushAssetCleanup(t, ws)
	checkAsset(t, ws, reused.Path, true)
	checkAsset(t, ws, pending.Path, true)
	checkAsset(t, ws, "assets/photo.png", true)
	if _, err := ws.UpsertSources([]json.RawMessage{json.RawMessage(`{"id":"new","document":{"assets":[{"assetHash":"` + reused.Hash + `","mime":"image/png"}]}}`)}); err != nil {
		t.Fatal(err)
	}
	if err := ws.DeleteSource("new"); err != nil {
		t.Fatal(err)
	}
	flushAssetCleanup(t, ws)
	checkAsset(t, ws, reused.Path, false)
	checkAsset(t, ws, pending.Path, true)
}

func TestAutomaticCleanupSkipsIncompleteScanAndClosedStore(t *testing.T) {
	ws := cleanupWorkspace(t)
	image := uploadTestAsset(t, ws, "keep")
	if _, err := ws.PutPage("demo", "page", image.Path); err != nil {
		t.Fatal(err)
	}
	if err := ws.DeletePage("demo", "page"); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(ws.Root(), "sources")); err != nil {
		t.Fatal(err)
	}
	flushAssetCleanup(t, ws)
	checkAsset(t, ws, image.Path, true)
	if err := os.Mkdir(filepath.Join(ws.Root(), "sources"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := ws.DeleteProject("demo"); err != nil {
		t.Fatal(err)
	}
	generation := ws.assets.generation
	ws.stopAssetCleanup()
	ws.runAssetCleanup(generation)
	checkAsset(t, ws, image.Path, true)
}
