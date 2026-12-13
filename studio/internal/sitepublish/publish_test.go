package sitepublish

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"testing"

	"github.com/devloom1024/refolio/studio/internal/exportzip"
	"github.com/devloom1024/refolio/studio/internal/workspace"
)

func TestPublishAtomicAndAssetCopy(t *testing.T) {
	tmp := t.TempDir()
	ws, err := workspace.Open(filepath.Join(tmp, "ws"))
	if err != nil {
		t.Fatalf("open workspace: %v", err)
	}
	defer ws.Close()
	imgBytes := []byte("fake-png-bytes")
	sum := sha256.Sum256(imgBytes)
	imgHash := hex.EncodeToString(sum[:])
	if _, err := ws.PutAsset(imgHash, "image/png", bytes.NewReader(imgBytes), 1<<20); err != nil {
		t.Fatalf("put asset: %v", err)
	}

	targetDir := filepath.Join(tmp, "published")
	req := PublishRequest{
		Files: []exportzip.FileEntry{
			{Path: "index.html", Content: "<h1>Hello Site</h1>"},
			{Path: "site-manifest.json", Content: `{"title":"My Docs","theme":"editorial","publishedAt":"2026-02-01T00:00:00Z","projects":[{"pageCount":3}]}`},
		},
		AssetRefs: []exportzip.AssetRef{
			{Path: "assets/media/" + imgHash + ".png", AssetHash: imgHash},
		},
	}

	res, err := Publish(targetDir, req, ws)
	if err != nil {
		t.Fatalf("Publish failed: %v", err)
	}
	if res.Written != 3 || len(res.Warnings) != 0 {
		t.Fatalf("written=%d warnings=%v, want 3 and empty", res.Written, res.Warnings)
	}

	gotImg, err := os.ReadFile(filepath.Join(targetDir, "assets", "media", imgHash+".png"))
	if err != nil || !bytes.Equal(gotImg, imgBytes) {
		t.Fatalf("copied blob mismatch: err=%v len=%d", err, len(gotImg))
	}

	status := Status(targetDir, "/site/")
	if !status.Published || status.Title != "My Docs" || status.ProjectCount != 1 || status.PageCount != 3 || status.FileCount != 3 {
		t.Fatalf("unexpected status: %+v", status)
	}

	// Missing individual assets should warn and still succeed
	resMissing, err := Publish(targetDir, PublishRequest{
		Files: []exportzip.FileEntry{{Path: "index.html", Content: "<h1>Ok</h1>"}},
		AssetRefs: []exportzip.AssetRef{
			{Path: "assets/media/placeholder.png", AssetHash: "placeholder.png"},
		},
	}, ws)
	if err != nil {
		t.Fatalf("Publish with missing asset should warn, got err: %v", err)
	}
	if resMissing.Written != 1 || len(resMissing.Warnings) != 1 {
		t.Fatalf("unexpected missing-asset publish result: %+v", resMissing)
	}

	// Reject path traversal
	_, err = Publish(targetDir, PublishRequest{
		Files: []exportzip.FileEntry{{Path: "../escape.html", Content: "bad"}},
	}, ws)
	if err == nil {
		t.Fatalf("expected path traversal error")
	}
}
