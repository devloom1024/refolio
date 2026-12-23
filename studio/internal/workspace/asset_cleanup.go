package workspace

import (
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

const assetCleanupDelay = 2 * time.Second

var (
	managedAssetName = regexp.MustCompile(`^[0-9a-f]{16}\.(png|jpg|webp|gif|avif|svg|woff2?|json|bin)$`)
	// Match both paths and hash-only references, including embedded JSON in DIL.
	assetHashToken = regexp.MustCompile(`(?i)\b[0-9a-f]{16,64}\b`)
)

type assetMaintenance struct {
	readers    sync.RWMutex // streaming exports and site publication
	mu         sync.Mutex   // serializes file mutations with the final scan and removal
	pending    map[string]bool
	candidates map[string]bool
	timer      *time.Timer
	generation uint64
	closed     bool
}

// HoldAssets keeps a multi-file read consistent across a background collection.
func (s *Store) HoldAssets() func() {
	s.assets.readers.RLock()
	return s.assets.readers.RUnlock
}

// Upload and persistence are separate requests. Keep uncommitted assets until
// their first reference is saved, even during a long import or an open dialog.
func (a *assetMaintenance) reserve(hash string) {
	if a.pending == nil {
		a.pending = make(map[string]bool)
	}
	a.pending[hash] = true
}

func (s *Store) ReserveExistingAssets(hashes []string) map[string]bool {
	s.assets.mu.Lock()
	defer s.assets.mu.Unlock()
	existing := s.HasAssets(hashes)
	for hash, found := range existing {
		if found && hexHashRe.MatchString(hash) {
			s.assets.reserve(strings.ToLower(hash[:16]))
		}
	}
	return existing
}

func (s *Store) writeContent(path string, data []byte) error {
	s.assets.mu.Lock()
	defer s.assets.mu.Unlock()
	if err := writeFileAtomic(path, data, 0o644); err != nil {
		return err
	}
	if len(s.assets.pending) > 0 {
		for _, hash := range assetHashToken.FindAll(data, -1) {
			delete(s.assets.pending, strings.ToLower(string(hash[:16])))
		}
	}
	return nil
}

// Read actual files rather than relying on a potentially stale derived index.
// Never treat an inaccessible directory or a symlink as an empty workspace.
func scanAssetOwners(path string, hashes map[string]bool) (bool, error) {
	found := false
	err := filepath.WalkDir(path, func(name string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		if !entry.Type().IsRegular() {
			return fmt.Errorf("cannot verify asset references in %s", name)
		}
		switch strings.ToLower(filepath.Ext(name)) {
		case ".json", ".yaml", ".yml", ".mdx", ".md", ".css", ".html", ".js", ".ts":
		default:
			return nil
		}
		data, err := os.ReadFile(name)
		if err != nil {
			return err
		}
		found = true
		for _, hash := range assetHashToken.FindAll(data, -1) {
			hashes[strings.ToLower(string(hash[:16]))] = true
		}
		return nil
	})
	return found, err
}

func (s *Store) removeContent(path string, recursive bool) error {
	a := &s.assets
	a.mu.Lock()
	defer a.mu.Unlock()

	hashes := make(map[string]bool)
	_, scanErr := scanAssetOwners(path, hashes)
	remove := os.Remove
	if recursive {
		remove = os.RemoveAll
	}
	if err := remove(path); err != nil {
		return err
	}
	if scanErr != nil || a.closed {
		return nil
	}
	if a.candidates == nil {
		a.candidates = make(map[string]bool)
	}
	for hash := range hashes {
		a.candidates[hash] = true
	}
	if a.timer != nil {
		a.timer.Stop()
	}
	a.generation++
	generation := a.generation
	a.timer = time.AfterFunc(assetCleanupDelay, func() {
		s.runAssetCleanup(generation)
	})
	return nil
}

func (s *Store) stopAssetCleanup() {
	a := &s.assets
	a.mu.Lock()
	defer a.mu.Unlock()
	a.closed = true
	if a.timer != nil {
		a.timer.Stop()
		a.timer = nil
	}
}

func (s *Store) runAssetCleanup(generation uint64) {
	a := &s.assets
	var result GCResult
	defer func() { s.notifyAssetCleanup(result) }()
	a.readers.Lock()
	defer a.readers.Unlock()
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.closed || a.timer == nil || a.generation != generation {
		return
	}
	a.timer = nil
	candidates := a.candidates
	a.candidates = nil
	var err error
	result, err = s.collectDeletedAssets(candidates)
	if err != nil {
		log.Printf("workspace: skipped automatic asset cleanup: %v", err)
	}
}

func (s *Store) collectDeletedAssets(candidates map[string]bool) (GCResult, error) {
	referenced := make(map[string]bool)
	empty := true
	for _, dir := range []string{"sources", "projects", "themes"} {
		found, err := scanAssetOwners(filepath.Join(s.root, dir), referenced)
		if err != nil {
			return GCResult{}, err
		}
		if found && dir != "themes" {
			empty = false
		}
	}
	if _, err := scanAssetOwners(filepath.Join(s.root, "refolio.yaml"), referenced); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return GCResult{}, err
	}
	info, err := os.Lstat(filepath.Join(s.root, "assets"))
	if err != nil {
		return GCResult{}, err
	}
	if !info.IsDir() {
		return GCResult{}, errors.New("assets must be a directory")
	}
	// A normal deletion must not sweep unrelated editor history. When the
	// final project and source are gone also recover older managed orphans.
	return s.collectAssets(false, len(referenced), func(name string) bool {
		if !managedAssetName.MatchString(name) {
			return false
		}
		hash := name[:16]
		return (empty || candidates[hash]) && !referenced[hash] && !s.assets.pending[hash]
	})
}
