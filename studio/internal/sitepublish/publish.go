package sitepublish

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"github.com/devloom1024/refolio/studio/internal/exportzip"
)

type PublishRequest struct {
	Files     []exportzip.FileEntry `json:"files"`
	AssetRefs []exportzip.AssetRef  `json:"assetRefs,omitempty"`
}

type StatusInfo struct {
	Published         bool   `json:"published"`
	Title             string `json:"title,omitempty"`
	Theme             string `json:"theme,omitempty"`
	PublishedAt       string `json:"publishedAt,omitempty"`
	ProjectCount      int    `json:"projectCount"`
	PageCount         int    `json:"pageCount"`
	FileCount         int    `json:"fileCount"`
	SingleProjectMode bool   `json:"singleProjectMode,omitempty"`
	PreviewPath       string `json:"previewPath"`
}

type manifestFile struct {
	Title             string `json:"title"`
	Theme             string `json:"theme"`
	PublishedAt       string `json:"publishedAt"`
	SingleProjectMode bool   `json:"singleProjectMode"`
	Projects          []struct {
		PageCount int `json:"pageCount"`
	} `json:"projects"`
}

func sanitizeRelativePath(raw string) (string, error) {
	cleaned := strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/")
	cleaned = strings.TrimPrefix(cleaned, "./")
	cleaned = path.Clean(cleaned)
	if cleaned == "" || cleaned == "." || cleaned == ".." || strings.HasPrefix(cleaned, "/") || strings.HasPrefix(cleaned, "../") {
		return "", fmt.Errorf("invalid site path: %q", raw)
	}
	return cleaned, nil
}

type PublishResult struct {
	Written  int      `json:"written"`
	Warnings []string `json:"warnings,omitempty"`
}

// Publish atomically materializes a compiled static site into targetDir using disk-backed assets.
// Missing or invalid individual asset references are skipped and reported in Warnings rather than aborting the build.
func Publish(targetDir string, req PublishRequest, assets exportzip.AssetOpener) (PublishResult, error) {
	if len(req.Files) == 0 {
		return PublishResult{}, errors.New("empty publish request")
	}

	parentDir := filepath.Dir(targetDir)
	if err := os.MkdirAll(parentDir, 0o755); err != nil {
		return PublishResult{}, fmt.Errorf("create publish parent dir: %w", err)
	}

	stagingDir, err := os.MkdirTemp(parentDir, ".published-staging-*")
	if err != nil {
		return PublishResult{}, fmt.Errorf("create staging dir: %w", err)
	}
	cleanupStaging := true
	defer func() {
		if cleanupStaging {
			_ = os.RemoveAll(stagingDir)
		}
	}()

	seen := make(map[string]struct{}, len(req.Files)+len(req.AssetRefs))
	written := 0
	var warnings []string

	for _, f := range req.Files {
		rel, err := sanitizeRelativePath(f.Path)
		if err != nil {
			return PublishResult{}, err
		}
		if _, dup := seen[rel]; dup {
			continue
		}
		seen[rel] = struct{}{}

		var data []byte
		if strings.EqualFold(f.Encoding, "base64") {
			data, err = base64.StdEncoding.DecodeString(f.Content)
			if err != nil {
				return PublishResult{}, fmt.Errorf("decode base64 for %s: %w", rel, err)
			}
		} else {
			data = []byte(f.Content)
		}

		dstPath := filepath.Join(stagingDir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(dstPath), 0o755); err != nil {
			return PublishResult{}, fmt.Errorf("mkdir for %s: %w", rel, err)
		}
		if err := os.WriteFile(dstPath, data, 0o644); err != nil {
			return PublishResult{}, fmt.Errorf("write %s: %w", rel, err)
		}
		written++
	}

	for _, ref := range req.AssetRefs {
		rel, err := sanitizeRelativePath(ref.Path)
		if err != nil {
			return PublishResult{}, err
		}
		if _, dup := seen[rel]; dup {
			continue
		}
		seen[rel] = struct{}{}

		if assets == nil {
			warnings = append(warnings, fmt.Sprintf("缺失资源：%s（资源存储不可用）", ref.AssetHash))
			continue
		}
		src, _, err := assets.Open(ref.AssetHash)
		if err != nil {
			warnings = append(warnings, fmt.Sprintf("跳过缺失资源：%s", ref.AssetHash))
			continue
		}
		dstPath := filepath.Join(stagingDir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(dstPath), 0o755); err != nil {
			_ = src.Close()
			return PublishResult{}, fmt.Errorf("mkdir for asset %s: %w", rel, err)
		}
		dst, err := os.OpenFile(dstPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
		if err != nil {
			_ = src.Close()
			return PublishResult{}, fmt.Errorf("create asset file %s: %w", rel, err)
		}
		_, copyErr := io.Copy(dst, src)
		closeSrcErr := src.Close()
		closeDstErr := dst.Close()
		if copyErr != nil {
			return PublishResult{}, fmt.Errorf("copy asset %s: %w", rel, copyErr)
		}
		if closeSrcErr != nil {
			return PublishResult{}, closeSrcErr
		}
		if closeDstErr != nil {
			return PublishResult{}, closeDstErr
		}
		written++
	}

	// Atomic directory swap: move previous published dir aside, move staging into place, delete backup.
	backupDir := fmt.Sprintf("%s.prev.%d", targetDir, time.Now().UnixNano())
	hadPrev := false
	if _, err := os.Stat(targetDir); err == nil {
		if err := os.Rename(targetDir, backupDir); err != nil {
			return PublishResult{}, fmt.Errorf("backup previous published dir: %w", err)
		}
		hadPrev = true
	}

	if err := os.Rename(stagingDir, targetDir); err != nil {
		if hadPrev {
			_ = os.Rename(backupDir, targetDir)
		}
		return PublishResult{}, fmt.Errorf("activate published dir: %w", err)
	}
	cleanupStaging = false

	if hadPrev {
		_ = os.RemoveAll(backupDir)
	}
	return PublishResult{Written: written, Warnings: warnings}, nil
}

func HasPublishedSite(targetDir string) bool {
	if targetDir == "" {
		return false
	}
	info, err := os.Stat(filepath.Join(targetDir, "index.html"))
	return err == nil && !info.IsDir()
}

func Status(targetDir, previewPath string) StatusInfo {
	status := StatusInfo{
		Published:   HasPublishedSite(targetDir),
		PreviewPath: previewPath,
	}
	if !status.Published {
		return status
	}

	// Count files
	_ = filepath.WalkDir(targetDir, func(_ string, d os.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			status.FileCount++
		}
		return nil
	})

	raw, err := os.ReadFile(filepath.Join(targetDir, "site-manifest.json"))
	if err != nil {
		return status
	}
	var m manifestFile
	if err := json.Unmarshal(raw, &m); err != nil {
		return status
	}
	status.Title = m.Title
	status.Theme = m.Theme
	status.PublishedAt = m.PublishedAt
	status.SingleProjectMode = m.SingleProjectMode
	status.ProjectCount = len(m.Projects)
	for _, p := range m.Projects {
		status.PageCount += p.PageCount
	}
	return status
}
