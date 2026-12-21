package workspace

import (
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/fsnotify/fsnotify"
)

type workspaceWatcher struct {
	root     string
	watcher  *fsnotify.Watcher
	onChange func(paths []string)
	done     chan struct{}
	once     sync.Once
}

func isIgnoredWatchSegment(name string) bool {
	if name == "" {
		return false
	}
	if strings.HasPrefix(name, ".") {
		return true
	}
	return name == "dist" || name == "node_modules"
}

func isIgnoredWatchRel(rel string) bool {
	cleaned := filepath.ToSlash(rel)
	if cleaned == "" || cleaned == "." {
		return false
	}
	for _, seg := range strings.Split(cleaned, "/") {
		if isIgnoredWatchSegment(seg) {
			return true
		}
	}
	return false
}

func newWorkspaceWatcher(root string, onChange func(paths []string)) (*workspaceWatcher, error) {
	w, err := fsnotify.NewWatcher()
	if err != nil {
		return nil, err
	}
	ww := &workspaceWatcher{
		root:     root,
		watcher:  w,
		onChange: onChange,
		done:     make(chan struct{}),
	}

	_ = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if !d.IsDir() {
			return nil
		}
		if p != root {
			rel, relErr := filepath.Rel(root, p)
			if relErr != nil || isIgnoredWatchRel(rel) {
				return filepath.SkipDir
			}
		}
		_ = w.Add(p)
		return nil
	})

	go ww.loop()
	return ww, nil
}

func (ww *workspaceWatcher) AddDir(dir string) {
	if ww == nil || ww.watcher == nil {
		return
	}
	rel, err := filepath.Rel(ww.root, dir)
	if err != nil || isIgnoredWatchRel(rel) {
		return
	}
	_ = ww.watcher.Add(dir)
}

func (ww *workspaceWatcher) loop() {
	const debounce = 120 * time.Millisecond
	var timer *time.Timer
	var timerCh <-chan time.Time
	pending := make(map[string]struct{})

	flush := func() {
		if len(pending) == 0 {
			return
		}
		paths := make([]string, 0, len(pending))
		for p := range pending {
			paths = append(paths, p)
		}
		sort.Strings(paths)
		pending = make(map[string]struct{})
		if ww.onChange != nil {
			ww.onChange(paths)
		}
	}

	for {
		select {
		case <-ww.done:
			if timer != nil {
				timer.Stop()
			}
			return
		case ev, ok := <-ww.watcher.Events:
			if !ok {
				return
			}
			rel, err := filepath.Rel(ww.root, ev.Name)
			if err != nil || isIgnoredWatchRel(rel) {
				continue
			}
			base := filepath.Base(ev.Name)
			if strings.HasPrefix(base, ".") || strings.HasSuffix(base, "~") {
				continue
			}
			if ev.Op&(fsnotify.Create) != 0 {
				if info, statErr := os.Stat(ev.Name); statErr == nil && info.IsDir() {
					_ = ww.watcher.Add(ev.Name)
				}
			}
			if ev.Op&(fsnotify.Write|fsnotify.Create|fsnotify.Remove|fsnotify.Rename) == 0 {
				continue
			}
			pending[filepath.ToSlash(rel)] = struct{}{}
			if timer == nil {
				timer = time.NewTimer(debounce)
				timerCh = timer.C
			} else {
				if !timer.Stop() {
					select {
					case <-timer.C:
					default:
					}
				}
				timer.Reset(debounce)
			}
		case <-timerCh:
			timer = nil
			timerCh = nil
			flush()
		case _, ok := <-ww.watcher.Errors:
			if !ok {
				return
			}
		}
	}
}

func (ww *workspaceWatcher) Close() error {
	var err error
	ww.once.Do(func() {
		close(ww.done)
		err = ww.watcher.Close()
	})
	return err
}
