package exportzip

import (
	"archive/zip"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"path"
	"strings"
)

// AssetOpener streams a disk-backed asset by hash or canonical path.
type AssetOpener interface {
	Open(hashOrPath string) (io.ReadCloser, int64, error)
}

// FileEntry represents a frontend-computed file (already rendered as text or base64 bytes).
// The Go backend performs zero content rendering; it strictly archives supplied entries and blobs.
type FileEntry struct {
	Path     string `json:"path"`
	Content  string `json:"content"`
	Encoding string `json:"encoding,omitempty"` // "utf8" (default) or "base64"
}

// AssetRef instructs the backend to stream an existing blob from disk into the ZIP archive.
type AssetRef struct {
	Path      string `json:"path"`
	AssetHash string `json:"assetHash"`
}

type PackRequest struct {
	Filename  string      `json:"filename,omitempty"`
	Files     []FileEntry `json:"files"`
	AssetRefs []AssetRef  `json:"assetRefs,omitempty"`
}

func sanitizeArchivePath(raw string) (string, error) {
	cleaned := strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/")
	cleaned = strings.TrimPrefix(cleaned, "./")
	cleaned = path.Clean(cleaned)
	if cleaned == "" || cleaned == "." || cleaned == ".." || strings.HasPrefix(cleaned, "/") || strings.HasPrefix(cleaned, "../") {
		return "", fmt.Errorf("invalid archive path: %q", raw)
	}
	return cleaned, nil
}

// WriteZip streams all supplied files and disk-backed assets into dst.
func WriteZip(dst io.Writer, req PackRequest, assets AssetOpener) error {
	if len(req.Files) == 0 && len(req.AssetRefs) == 0 {
		return errors.New("empty archive request")
	}

	zw := zip.NewWriter(dst)
	seen := make(map[string]struct{}, len(req.Files)+len(req.AssetRefs))

	for _, f := range req.Files {
		arcPath, err := sanitizeArchivePath(f.Path)
		if err != nil {
			_ = zw.Close()
			return err
		}
		if _, dup := seen[arcPath]; dup {
			continue
		}
		seen[arcPath] = struct{}{}

		var data []byte
		if strings.EqualFold(f.Encoding, "base64") {
			data, err = base64.StdEncoding.DecodeString(f.Content)
			if err != nil {
				_ = zw.Close()
				return fmt.Errorf("decode base64 for %s: %w", arcPath, err)
			}
		} else {
			data = []byte(f.Content)
		}

		w, err := zw.Create(arcPath)
		if err != nil {
			_ = zw.Close()
			return err
		}
		if _, err := w.Write(data); err != nil {
			_ = zw.Close()
			return err
		}
	}

	for _, ref := range req.AssetRefs {
		arcPath, err := sanitizeArchivePath(ref.Path)
		if err != nil {
			_ = zw.Close()
			return err
		}
		if _, dup := seen[arcPath]; dup {
			continue
		}
		seen[arcPath] = struct{}{}

		if assets == nil {
			_ = zw.Close()
			return fmt.Errorf("asset store unavailable for asset %s", ref.AssetHash)
		}
		src, _, err := assets.Open(ref.AssetHash)
		if err != nil {
			_ = zw.Close()
			return fmt.Errorf("open asset %s for %s: %w", ref.AssetHash, arcPath, err)
		}
		w, err := zw.Create(arcPath)
		if err != nil {
			_ = src.Close()
			_ = zw.Close()
			return err
		}
		_, copyErr := io.Copy(w, src)
		_ = src.Close()
		if copyErr != nil {
			_ = zw.Close()
			return copyErr
		}
	}

	return zw.Close()
}
