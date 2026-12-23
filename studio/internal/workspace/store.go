package workspace

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"gopkg.in/yaml.v3"
)

var (
	ErrNotFound     = errors.New("workspace item not found")
	ErrInvalidPath  = errors.New("invalid workspace identifier or path")
	ErrHashMismatch = errors.New("asset sha256 mismatch")
	ErrTooLarge     = errors.New("payload exceeds size limit")
)

var (
	slugRe       = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)
	safeIDRe     = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$`)
	hexHashRe    = regexp.MustCompile(`^[a-fA-F0-9]{16,64}$`)
	assetRefRe   = regexp.MustCompile(`(?:^|["'(\s/])(?:\.\./|\./|/)*(assets/[a-zA-Z0-9._/-]+)`)
	frontmatterR = regexp.MustCompile(`(?s)^---[ \t]*\r?\n(.*?)(?:\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)`)
	emptyFmRe    = regexp.MustCompile(`^---[ \t]*\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)`)
)

const (
	UngroupedSectionID    = "ungrouped"
	UngroupedSectionTitle = "未分组"
)

type SiteNavLink struct {
	Label string `yaml:"label" json:"label"`
	Href  string `yaml:"href" json:"href"`
}

type SiteConfig struct {
	SchemaVersion         int           `yaml:"schemaVersion" json:"schemaVersion"`
	Title                 string        `yaml:"title" json:"title"`
	Description           string        `yaml:"description" json:"description"`
	SiteURL               string        `yaml:"siteUrl,omitempty" json:"siteUrl,omitempty"`
	BasePath              string        `yaml:"basePath" json:"basePath"`
	Theme                 string        `yaml:"theme" json:"theme"`
	AccentColor           string        `yaml:"accentColor,omitempty" json:"accentColor,omitempty"`
	FooterText            string        `yaml:"footerText,omitempty" json:"footerText,omitempty"`
	ShowSourceAttribution bool          `yaml:"showSourceAttribution" json:"showSourceAttribution"`
	ProjectOrder          []string      `yaml:"projectOrder,omitempty" json:"projectOrder,omitempty"`
	NavLinks              []SiteNavLink `yaml:"navLinks,omitempty" json:"navLinks,omitempty"`
}

type ProjectSection struct {
	ID        string   `yaml:"id" json:"id"`
	Title     string   `yaml:"title" json:"title"`
	Collapsed bool     `yaml:"collapsed,omitempty" json:"collapsed,omitempty"`
	Pages     []string `yaml:"pages" json:"pages"`
}

type ProjectConfig struct {
	Title         string           `yaml:"title" json:"title"`
	Description   string           `yaml:"description,omitempty" json:"description,omitempty"`
	PublishStatus string           `yaml:"publishStatus" json:"publishStatus"`
	Logo          string           `yaml:"logo,omitempty" json:"logo,omitempty"`
	Tags          []string         `yaml:"tags,omitempty" json:"tags,omitempty"`
	EntryPage     string           `yaml:"entryPage,omitempty" json:"entryPage,omitempty"`
	CreatedAt     string           `yaml:"createdAt,omitempty" json:"createdAt,omitempty"`
	UpdatedAt     string           `yaml:"updatedAt,omitempty" json:"updatedAt,omitempty"`
	Sections      []ProjectSection `yaml:"sections" json:"sections"`
}

type PageFrontmatter struct {
	Title     string   `yaml:"title,omitempty" json:"title,omitempty"`
	Summary   string   `yaml:"summary,omitempty" json:"summary,omitempty"`
	Draft     bool     `yaml:"draft,omitempty" json:"draft,omitempty"`
	Slug      string   `yaml:"slug,omitempty" json:"slug,omitempty"`
	Tags      []string `yaml:"tags,omitempty" json:"tags,omitempty"`
	Sources   []string `yaml:"sources,omitempty" json:"sources,omitempty"`
	CreatedAt string   `yaml:"createdAt,omitempty" json:"createdAt,omitempty"`
	UpdatedAt string   `yaml:"updatedAt,omitempty" json:"updatedAt,omitempty"`
}

type PageSummary struct {
	Slug      string   `json:"slug"`
	Title     string   `json:"title"`
	Summary   string   `json:"summary,omitempty"`
	Draft     bool     `json:"draft"`
	Tags      []string `json:"tags,omitempty"`
	Sources   []string `json:"sources,omitempty"`
	UpdatedAt string   `json:"updatedAt,omitempty"`
}

type PageDocument struct {
	ProjectSlug string          `json:"projectSlug"`
	Slug        string          `json:"slug"`
	Title       string          `json:"title"`
	Frontmatter PageFrontmatter `json:"frontmatter"`
	RawMDX      string          `json:"rawMdx"`
	UpdatedAt   string          `json:"updatedAt"`
	Size        int64           `json:"size"`
}

type ProjectSummary struct {
	Slug          string   `json:"slug"`
	Title         string   `json:"title"`
	Description   string   `json:"description,omitempty"`
	PublishStatus string   `json:"publishStatus"`
	Logo          string   `json:"logo,omitempty"`
	Tags          []string `json:"tags,omitempty"`
	PageCount     int      `json:"pageCount"`
	UpdatedAt     string   `json:"updatedAt,omitempty"`
}

type ProjectDetail struct {
	Slug     string           `json:"slug"`
	Config   ProjectConfig    `json:"config"`
	Sections []ProjectSection `json:"sections"`
	Pages    []PageSummary    `json:"pages"`
	Widgets  []string         `json:"widgets"`
	Warnings []string         `json:"warnings,omitempty"`
}

type SourceRecord struct {
	ID           string          `json:"id"`
	Title        string          `json:"title"`
	SourceURL    string          `json:"sourceUrl,omitempty"`
	Provider     string          `json:"provider"`
	ParseSource  string          `json:"parseSource,omitempty"`
	MessageCount int             `json:"messageCount"`
	ImportedAt   string          `json:"importedAt"`
	UpdatedAt    string          `json:"updatedAt"`
	Payload      json.RawMessage `json:"payload,omitempty"`
}

type AssetInfo struct {
	Hash     string `json:"hash"`
	Filename string `json:"filename"`
	Path     string `json:"path"`
	Mime     string `json:"mime"`
	Size     int64  `json:"size"`
}

type GCResult struct {
	TotalAssets     int      `json:"totalAssets"`
	ReferencedCount int      `json:"referencedCount"`
	OrphanedAssets  []string `json:"orphanedAssets"`
	DeletedAssets   []string `json:"deletedAssets"`
}

type WorkspaceInfo struct {
	WorkspaceDir string `json:"workspaceDir"`
	ProjectCount int    `json:"projectCount"`
	PageCount    int    `json:"pageCount"`
	SourceCount  int    `json:"sourceCount"`
	AssetCount   int    `json:"assetCount"`
}

type WorkspaceEvent struct {
	Kind      string   `json:"kind"`
	Paths     []string `json:"paths,omitempty"`
	Timestamp string   `json:"timestamp"`
}

// Store manages a Refolio Workspace v1 directory as the single source of truth,
// paired with a disposable derived SQLite index at `.refolio/index.db` and an fsnotify watcher.
type Store struct {
	root    string
	index   *derivedIndex
	watcher *workspaceWatcher

	assets    assetMaintenance
	subsMu    sync.RWMutex
	nextSubID int
	subs      map[int]func(WorkspaceEvent)
}

func DefaultSiteConfig() SiteConfig {
	return SiteConfig{
		SchemaVersion: 1,
		Title:         "Refolio Tutorials",
		Description:   "精选互动教程与知识库",
		BasePath:      "/",
		Theme:         "minimal",
		FooterText:    "Built with Refolio",
	}
}

func Open(workspaceDir string) (*Store, error) {
	if strings.TrimSpace(workspaceDir) == "" {
		return nil, errors.New("workspace directory is required")
	}
	root, err := filepath.Abs(workspaceDir)
	if err != nil {
		return nil, fmt.Errorf("resolve workspace dir: %w", err)
	}

	for _, sub := range []string{"assets", "projects", "sources", "themes", ".refolio"} {
		if err := os.MkdirAll(filepath.Join(root, sub), 0o755); err != nil {
			return nil, fmt.Errorf("create workspace subdir %s: %w", sub, err)
		}
	}

	idx, err := openDerivedIndex(filepath.Join(root, ".refolio", "index.db"))
	if err != nil {
		return nil, err
	}

	s := &Store{
		root:  root,
		index: idx,
		subs:  make(map[int]func(WorkspaceEvent)),
	}

	if err := s.SyncIndex(); err != nil {
		_ = idx.Close()
		return nil, fmt.Errorf("initial workspace index sync: %w", err)
	}

	w, err := newWorkspaceWatcher(root, func(paths []string) {
		_ = s.SyncIndex()
		s.broadcast(WorkspaceEvent{
			Kind:      "fs-change",
			Paths:     paths,
			Timestamp: time.Now().UTC().Format(time.RFC3339Nano),
		})
	})
	if err == nil {
		s.watcher = w
	}

	return s, nil
}

func (s *Store) Close() error {
	s.stopAssetCleanup()
	var firstErr error
	if s.watcher != nil {
		if err := s.watcher.Close(); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	if s.index != nil {
		if err := s.index.Close(); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	return firstErr
}

func (s *Store) Root() string {
	return s.root
}

func (s *Store) Subscribe(fn func(WorkspaceEvent)) func() {
	s.subsMu.Lock()
	id := s.nextSubID
	s.nextSubID++
	s.subs[id] = fn
	s.subsMu.Unlock()

	return func() {
		s.subsMu.Lock()
		delete(s.subs, id)
		s.subsMu.Unlock()
	}
}

func (s *Store) broadcast(ev WorkspaceEvent) {
	s.subsMu.RLock()
	listeners := make([]func(WorkspaceEvent), 0, len(s.subs))
	for _, fn := range s.subs {
		listeners = append(listeners, fn)
	}
	s.subsMu.RUnlock()

	for _, fn := range listeners {
		fn(ev)
	}
}

func ValidateSlug(slug string) error {
	if !slugRe.MatchString(slug) || len(slug) > 96 {
		return fmt.Errorf("%w: slug %q", ErrInvalidPath, slug)
	}
	return nil
}

func ValidateSafeID(id string) error {
	if !safeIDRe.MatchString(id) || strings.Contains(id, "..") || strings.HasPrefix(id, ".") {
		return fmt.Errorf("%w: id %q", ErrInvalidPath, id)
	}
	return nil
}

func extensionForMime(mimeType, fallbackPath string) string {
	m := strings.ToLower(strings.TrimSpace(strings.Split(mimeType, ";")[0]))
	switch m {
	case "image/png":
		return "png"
	case "image/jpeg", "image/jpg":
		return "jpg"
	case "image/webp":
		return "webp"
	case "image/gif":
		return "gif"
	case "image/avif":
		return "avif"
	case "image/svg+xml":
		return "svg"
	case "font/woff2":
		return "woff2"
	case "font/woff":
		return "woff"
	case "application/json":
		return "json"
	}
	ext := strings.TrimPrefix(strings.ToLower(filepath.Ext(fallbackPath)), ".")
	if ext == "jpeg" {
		return "jpg"
	}
	if len(ext) >= 1 && len(ext) <= 8 {
		return ext
	}
	return "bin"
}

func mimeFromFilename(filename string) string {
	switch strings.ToLower(filepath.Ext(filename)) {
	case ".png":
		return "image/png"
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".webp":
		return "image/webp"
	case ".gif":
		return "image/gif"
	case ".avif":
		return "image/avif"
	case ".svg":
		return "image/svg+xml"
	case ".woff2":
		return "font/woff2"
	case ".woff":
		return "font/woff"
	case ".json":
		return "application/json;charset=utf-8"
	default:
		return "application/octet-stream"
	}
}

func CanonicalAssetFilename(hash, mimeType, fallbackPath string) string {
	cleaned := strings.ToLower(strings.TrimSpace(hash))
	short := cleaned
	if len(short) > 16 {
		short = short[:16]
	}
	if len(short) < 16 {
		sum := sha256.Sum256([]byte(cleaned + fallbackPath))
		short = hex.EncodeToString(sum[:])[:16]
	}
	return short + "." + extensionForMime(mimeType, fallbackPath)
}

func writeFileAtomic(dstPath string, data []byte, perm os.FileMode) error {
	dir := filepath.Dir(dstPath)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".refolio-tmp-*")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := tmp.Chmod(perm); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	if err := os.Rename(tmpPath, dstPath); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	return nil
}

// ---------- Site Config (refolio.yaml) ----------

func (s *Store) ReadSiteConfig() (SiteConfig, string, error) {
	cfgPath := filepath.Join(s.root, "refolio.yaml")
	rawBytes, err := os.ReadFile(cfgPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			def := DefaultSiteConfig()
			out, _ := yaml.Marshal(def)
			return def, string(out), nil
		}
		return SiteConfig{}, "", err
	}
	cfg := DefaultSiteConfig()
	if len(bytes.TrimSpace(rawBytes)) > 0 {
		if err := yaml.Unmarshal(rawBytes, &cfg); err != nil {
			return SiteConfig{}, string(rawBytes), fmt.Errorf("parse refolio.yaml: %w", err)
		}
	}
	if cfg.SchemaVersion == 0 {
		cfg.SchemaVersion = 1
	}
	if strings.TrimSpace(cfg.Title) == "" {
		cfg.Title = DefaultSiteConfig().Title
	}
	if strings.TrimSpace(cfg.BasePath) == "" {
		cfg.BasePath = "/"
	}
	if strings.TrimSpace(cfg.Theme) == "" {
		cfg.Theme = "minimal"
	}
	return cfg, string(rawBytes), nil
}

func (s *Store) WriteSiteConfig(cfg SiteConfig) (SiteConfig, error) {
	if cfg.SchemaVersion == 0 {
		cfg.SchemaVersion = 1
	}
	if strings.TrimSpace(cfg.Title) == "" {
		cfg.Title = DefaultSiteConfig().Title
	}
	if strings.TrimSpace(cfg.BasePath) == "" {
		cfg.BasePath = "/"
	}
	if strings.TrimSpace(cfg.Theme) == "" {
		cfg.Theme = "minimal"
	}
	var buf bytes.Buffer
	enc := yaml.NewEncoder(&buf)
	enc.SetIndent(2)
	if err := enc.Encode(cfg); err != nil {
		return SiteConfig{}, err
	}
	_ = enc.Close()
	if err := s.writeContent(filepath.Join(s.root, "refolio.yaml"), buf.Bytes()); err != nil {
		return SiteConfig{}, err
	}
	s.broadcast(WorkspaceEvent{Kind: "site-config", Paths: []string{"refolio.yaml"}, Timestamp: time.Now().UTC().Format(time.RFC3339Nano)})
	return cfg, nil
}

func (s *Store) WriteSiteConfigYAML(raw string) (SiteConfig, error) {
	cfg := DefaultSiteConfig()
	if strings.TrimSpace(raw) != "" {
		if err := yaml.Unmarshal([]byte(raw), &cfg); err != nil {
			return SiteConfig{}, fmt.Errorf("invalid refolio.yaml: %w", err)
		}
	}
	data := raw
	if data != "" && !strings.HasSuffix(data, "\n") {
		data += "\n"
	}
	if err := s.writeContent(filepath.Join(s.root, "refolio.yaml"), []byte(data)); err != nil {
		return SiteConfig{}, err
	}
	s.broadcast(WorkspaceEvent{Kind: "site-config", Paths: []string{"refolio.yaml"}, Timestamp: time.Now().UTC().Format(time.RFC3339Nano)})
	return cfg, nil
}

// ---------- Projects & MDX Pages ----------

func splitFrontmatter(raw string) (string, string) {
	clean := strings.TrimPrefix(raw, "\uFEFF")
	if m := frontmatterR.FindStringSubmatchIndex(clean); m != nil {
		return clean[m[2]:m[3]], clean[m[1]:]
	}
	if m := emptyFmRe.FindStringIndex(clean); m != nil {
		return "", clean[m[1]:]
	}
	return "", clean
}

func parsePageFrontmatter(rawMDX, fallbackSlug string) (PageFrontmatter, string) {
	fmRaw, body := splitFrontmatter(rawMDX)
	var fm PageFrontmatter
	if strings.TrimSpace(fmRaw) != "" {
		_ = yaml.Unmarshal([]byte(fmRaw), &fm)
	}
	title := strings.TrimSpace(fm.Title)
	if title == "" {
		for _, line := range strings.Split(body, "\n") {
			trimmed := strings.TrimSpace(line)
			if strings.HasPrefix(trimmed, "# ") {
				title = strings.TrimSpace(strings.TrimPrefix(trimmed, "# "))
				break
			}
		}
	}
	if title == "" {
		title = fallbackSlug
	}
	return fm, title
}

func reconcileSections(sections []ProjectSection, diskSlugs []string) ([]ProjectSection, []string) {
	diskSet := make(map[string]bool, len(diskSlugs))
	for _, s := range diskSlugs {
		diskSet[s] = true
	}
	assigned := make(map[string]bool, len(diskSlugs))
	var warnings []string
	out := make([]ProjectSection, 0, len(sections)+1)

	for _, sec := range sections {
		valid := make([]string, 0, len(sec.Pages))
		for _, rawPage := range sec.Pages {
			slug := strings.TrimSuffix(strings.TrimSpace(rawPage), ".mdx")
			if slug == "" {
				continue
			}
			if !diskSet[slug] {
				warnings = append(warnings, fmt.Sprintf("missing page %q in section %q", slug, sec.ID))
				continue
			}
			if assigned[slug] {
				warnings = append(warnings, fmt.Sprintf("duplicate page %q in section %q", slug, sec.ID))
				continue
			}
			assigned[slug] = true
			valid = append(valid, slug)
		}
		secCopy := sec
		secCopy.Pages = valid
		out = append(out, secCopy)
	}

	var ungrouped []string
	for _, slug := range diskSlugs {
		if !assigned[slug] {
			ungrouped = append(ungrouped, slug)
		}
	}
	sort.Strings(ungrouped)
	if len(ungrouped) > 0 {
		foundIdx := -1
		for i := range out {
			if out[i].ID == UngroupedSectionID {
				foundIdx = i
				break
			}
		}
		if foundIdx >= 0 {
			out[foundIdx].Pages = append(out[foundIdx].Pages, ungrouped...)
		} else {
			out = append(out, ProjectSection{
				ID:    UngroupedSectionID,
				Title: UngroupedSectionTitle,
				Pages: ungrouped,
			})
		}
	}
	return out, warnings
}

func (s *Store) ListProjects() ([]ProjectSummary, error) {
	return s.index.ListProjects()
}

func (s *Store) GetProject(slug string) (ProjectDetail, error) {
	if err := ValidateSlug(slug); err != nil {
		return ProjectDetail{}, err
	}
	projectDir := filepath.Join(s.root, "projects", slug)
	info, err := os.Stat(projectDir)
	if err != nil || !info.IsDir() {
		return ProjectDetail{}, ErrNotFound
	}

	cfg := ProjectConfig{
		Title:         slug,
		PublishStatus: "draft",
		Sections:      []ProjectSection{},
	}
	if rawYAML, err := os.ReadFile(filepath.Join(projectDir, "project.yaml")); err == nil && len(bytes.TrimSpace(rawYAML)) > 0 {
		if err := yaml.Unmarshal(rawYAML, &cfg); err != nil {
			return ProjectDetail{}, fmt.Errorf("parse project.yaml: %w", err)
		}
	}
	if strings.TrimSpace(cfg.Title) == "" {
		cfg.Title = slug
	}
	if cfg.PublishStatus != "published" {
		cfg.PublishStatus = "draft"
	}

	entries, err := os.ReadDir(projectDir)
	if err != nil {
		return ProjectDetail{}, err
	}
	var diskSlugs []string
	pages := make([]PageSummary, 0)
	for _, entry := range entries {
		if entry.IsDir() || strings.HasPrefix(entry.Name(), ".") || !strings.HasSuffix(entry.Name(), ".mdx") {
			continue
		}
		pageSlug := strings.TrimSuffix(entry.Name(), ".mdx")
		diskSlugs = append(diskSlugs, pageSlug)

		rawBytes, readErr := os.ReadFile(filepath.Join(projectDir, entry.Name()))
		if readErr != nil {
			continue
		}
		fm, title := parsePageFrontmatter(string(rawBytes), pageSlug)
		updatedAt := fm.UpdatedAt
		if updatedAt == "" {
			if st, stErr := entry.Info(); stErr == nil {
				updatedAt = st.ModTime().UTC().Format(time.RFC3339Nano)
			}
		}
		pages = append(pages, PageSummary{
			Slug:      pageSlug,
			Title:     title,
			Summary:   fm.Summary,
			Draft:     fm.Draft,
			Tags:      fm.Tags,
			Sources:   fm.Sources,
			UpdatedAt: updatedAt,
		})
	}
	sort.Slice(pages, func(i, j int) bool { return pages[i].Slug < pages[j].Slug })

	sections, warnings := reconcileSections(cfg.Sections, diskSlugs)

	widgets := make([]string, 0)
	if widgetEntries, err := os.ReadDir(filepath.Join(projectDir, "widgets")); err == nil {
		for _, we := range widgetEntries {
			if !we.IsDir() && strings.HasSuffix(we.Name(), ".json") && !strings.HasPrefix(we.Name(), ".") {
				widgets = append(widgets, strings.TrimSuffix(strings.TrimSuffix(we.Name(), ".dil.json"), ".json"))
			}
		}
	}
	sort.Strings(widgets)

	return ProjectDetail{
		Slug:     slug,
		Config:   cfg,
		Sections: sections,
		Pages:    pages,
		Widgets:  widgets,
		Warnings: warnings,
	}, nil
}

func (s *Store) SaveProjectConfig(slug string, cfg ProjectConfig) (ProjectDetail, error) {
	if err := ValidateSlug(slug); err != nil {
		return ProjectDetail{}, err
	}
	projectDir := filepath.Join(s.root, "projects", slug)
	if err := os.MkdirAll(projectDir, 0o755); err != nil {
		return ProjectDetail{}, err
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	if strings.TrimSpace(cfg.Title) == "" {
		cfg.Title = slug
	}
	if cfg.PublishStatus != "published" {
		cfg.PublishStatus = "draft"
	}
	if cfg.CreatedAt == "" {
		cfg.CreatedAt = now
	}
	cfg.UpdatedAt = now
	if cfg.Sections == nil {
		cfg.Sections = []ProjectSection{}
	}

	var buf bytes.Buffer
	enc := yaml.NewEncoder(&buf)
	enc.SetIndent(2)
	if err := enc.Encode(cfg); err != nil {
		return ProjectDetail{}, err
	}
	_ = enc.Close()

	if err := s.writeContent(filepath.Join(projectDir, "project.yaml"), buf.Bytes()); err != nil {
		return ProjectDetail{}, err
	}
	if s.watcher != nil {
		s.watcher.AddDir(projectDir)
	}
	_ = s.SyncIndex()
	s.broadcast(WorkspaceEvent{Kind: "project", Paths: []string{filepath.ToSlash(filepath.Join("projects", slug, "project.yaml"))}, Timestamp: now})
	return s.GetProject(slug)
}

func (s *Store) DeleteProject(slug string) error {
	if err := ValidateSlug(slug); err != nil {
		return err
	}
	projectDir := filepath.Join(s.root, "projects", slug)
	if _, err := os.Stat(projectDir); errors.Is(err, os.ErrNotExist) {
		return ErrNotFound
	}
	if err := s.removeContent(projectDir, true); err != nil {
		return err
	}
	_ = s.SyncIndex()
	s.broadcast(WorkspaceEvent{Kind: "project-deleted", Paths: []string{filepath.ToSlash(filepath.Join("projects", slug))}, Timestamp: time.Now().UTC().Format(time.RFC3339Nano)})
	return nil
}

func (s *Store) GetPage(projectSlug, pageSlug string) (PageDocument, error) {
	if err := ValidateSlug(projectSlug); err != nil {
		return PageDocument{}, err
	}
	if err := ValidateSlug(pageSlug); err != nil {
		return PageDocument{}, err
	}
	pagePath := filepath.Join(s.root, "projects", projectSlug, pageSlug+".mdx")
	info, err := os.Stat(pagePath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return PageDocument{}, ErrNotFound
		}
		return PageDocument{}, err
	}
	rawBytes, err := os.ReadFile(pagePath)
	if err != nil {
		return PageDocument{}, err
	}
	raw := string(rawBytes)
	fm, title := parsePageFrontmatter(raw, pageSlug)
	return PageDocument{
		ProjectSlug: projectSlug,
		Slug:        pageSlug,
		Title:       title,
		Frontmatter: fm,
		RawMDX:      raw,
		UpdatedAt:   info.ModTime().UTC().Format(time.RFC3339Nano),
		Size:        info.Size(),
	}, nil
}

func (s *Store) PutPage(projectSlug, pageSlug, rawMDX string) (PageDocument, error) {
	if err := ValidateSlug(projectSlug); err != nil {
		return PageDocument{}, err
	}
	if err := ValidateSlug(pageSlug); err != nil {
		return PageDocument{}, err
	}
	projectDir := filepath.Join(s.root, "projects", projectSlug)
	if err := os.MkdirAll(projectDir, 0o755); err != nil {
		return PageDocument{}, err
	}
	pagePath := filepath.Join(projectDir, pageSlug+".mdx")
	if err := s.writeContent(pagePath, []byte(rawMDX)); err != nil {
		return PageDocument{}, err
	}
	if s.watcher != nil {
		s.watcher.AddDir(projectDir)
	}
	_ = s.SyncIndex()
	s.broadcast(WorkspaceEvent{
		Kind:      "page",
		Paths:     []string{filepath.ToSlash(filepath.Join("projects", projectSlug, pageSlug+".mdx"))},
		Timestamp: time.Now().UTC().Format(time.RFC3339Nano),
	})
	return s.GetPage(projectSlug, pageSlug)
}

func (s *Store) DeletePage(projectSlug, pageSlug string) error {
	if err := ValidateSlug(projectSlug); err != nil {
		return err
	}
	if err := ValidateSlug(pageSlug); err != nil {
		return err
	}
	pagePath := filepath.Join(s.root, "projects", projectSlug, pageSlug+".mdx")
	if err := s.removeContent(pagePath, false); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return ErrNotFound
		}
		return err
	}
	_ = s.SyncIndex()
	s.broadcast(WorkspaceEvent{
		Kind:      "page-deleted",
		Paths:     []string{filepath.ToSlash(filepath.Join("projects", projectSlug, pageSlug+".mdx"))},
		Timestamp: time.Now().UTC().Format(time.RFC3339Nano),
	})
	return nil
}

// ---------- Widgets (projects/<slug>/widgets/<id>.dil.json) ----------

func widgetFilename(widgetID string) (string, error) {
	cleaned := strings.TrimSuffix(strings.TrimSuffix(strings.TrimSpace(widgetID), ".dil.json"), ".json")
	if err := ValidateSafeID(cleaned); err != nil {
		return "", err
	}
	return cleaned + ".dil.json", nil
}

func (s *Store) GetWidget(projectSlug, widgetID string) (json.RawMessage, error) {
	if err := ValidateSlug(projectSlug); err != nil {
		return nil, err
	}
	name, err := widgetFilename(widgetID)
	if err != nil {
		return nil, err
	}
	raw, err := os.ReadFile(filepath.Join(s.root, "projects", projectSlug, "widgets", name))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return json.RawMessage(raw), nil
}

func (s *Store) PutWidget(projectSlug, widgetID string, payload json.RawMessage) error {
	if err := ValidateSlug(projectSlug); err != nil {
		return err
	}
	name, err := widgetFilename(widgetID)
	if err != nil {
		return err
	}
	if !json.Valid(payload) {
		return errors.New("widget payload must be valid JSON")
	}
	var pretty bytes.Buffer
	if err := json.Indent(&pretty, payload, "", "  "); err != nil {
		return err
	}
	pretty.WriteByte('\n')

	widgetsDir := filepath.Join(s.root, "projects", projectSlug, "widgets")
	if err := os.MkdirAll(widgetsDir, 0o755); err != nil {
		return err
	}
	if err := s.writeContent(filepath.Join(widgetsDir, name), pretty.Bytes()); err != nil {
		return err
	}
	if s.watcher != nil {
		s.watcher.AddDir(widgetsDir)
	}
	_ = s.SyncIndex()
	s.broadcast(WorkspaceEvent{
		Kind:      "widget",
		Paths:     []string{filepath.ToSlash(filepath.Join("projects", projectSlug, "widgets", name))},
		Timestamp: time.Now().UTC().Format(time.RFC3339Nano),
	})
	return nil
}

func (s *Store) DeleteWidget(projectSlug, widgetID string) error {
	if err := ValidateSlug(projectSlug); err != nil {
		return err
	}
	name, err := widgetFilename(widgetID)
	if err != nil {
		return err
	}
	if err := s.removeContent(filepath.Join(s.root, "projects", projectSlug, "widgets", name), false); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return ErrNotFound
		}
		return err
	}
	_ = s.SyncIndex()
	return nil
}

// ---------- Sources (sources/<id>.json) ----------

func normalizeSourceJSON(raw json.RawMessage) (string, []byte, error) {
	var top map[string]any
	if err := json.Unmarshal(raw, &top); err != nil {
		return "", nil, fmt.Errorf("invalid source JSON: %w", err)
	}
	id, _ := top["id"].(string)
	id = strings.TrimSpace(id)
	if id == "" {
		if doc, ok := top["document"].(map[string]any); ok {
			id, _ = doc["id"].(string)
			id = strings.TrimSpace(id)
		}
	}
	if err := ValidateSafeID(id); err != nil {
		return "", nil, err
	}
	top["id"] = id
	if _, ok := top["importedAt"]; !ok {
		top["importedAt"] = time.Now().UTC().Format(time.RFC3339Nano)
	}

	if doc, ok := top["document"].(map[string]any); ok {
		// Strip bulky fidelity HTML/CSS snapshots per Workspace v1 spec
		delete(doc, "fidelity")
		if rawAssets, ok := doc["assets"].([]any); ok {
			for _, item := range rawAssets {
				assetMap, ok := item.(map[string]any)
				if !ok {
					continue
				}
				delete(assetMap, "content")
				hashStr, _ := assetMap["assetHash"].(string)
				mimeStr, _ := assetMap["mime"].(string)
				localStr, _ := assetMap["localPath"].(string)
				urlStr, _ := assetMap["sourceUrl"].(string)
				if strings.TrimSpace(hashStr) != "" {
					assetMap["localPath"] = "assets/" + CanonicalAssetFilename(hashStr, mimeStr, localStr+urlStr)
					assetMap["status"] = "downloaded"
				}
			}
		}
	}

	out, err := json.MarshalIndent(top, "", "  ")
	if err != nil {
		return "", nil, err
	}
	out = append(out, '\n')
	return id, out, nil
}

func (s *Store) UpsertSources(payloads []json.RawMessage) ([]string, error) {
	ids := make([]string, 0, len(payloads))
	changedPaths := make([]string, 0, len(payloads))
	for _, raw := range payloads {
		id, normalized, err := normalizeSourceJSON(raw)
		if err != nil {
			return nil, err
		}
		dst := filepath.Join(s.root, "sources", id+".json")
		if err := s.writeContent(dst, normalized); err != nil {
			return nil, err
		}
		ids = append(ids, id)
		changedPaths = append(changedPaths, "sources/"+id+".json")
	}
	_ = s.SyncIndex()
	if len(changedPaths) > 0 {
		s.broadcast(WorkspaceEvent{Kind: "sources", Paths: changedPaths, Timestamp: time.Now().UTC().Format(time.RFC3339Nano)})
	}
	return ids, nil
}

func (s *Store) ListSources(query string, includePayload bool) ([]SourceRecord, error) {
	records, err := s.index.ListSources(query)
	if err != nil {
		return nil, err
	}
	if includePayload {
		for i := range records {
			if raw, err := os.ReadFile(filepath.Join(s.root, "sources", records[i].ID+".json")); err == nil {
				records[i].Payload = json.RawMessage(raw)
			}
		}
	}
	return records, nil
}

func (s *Store) GetSource(id string) (SourceRecord, error) {
	if err := ValidateSafeID(id); err != nil {
		return SourceRecord{}, err
	}
	raw, err := os.ReadFile(filepath.Join(s.root, "sources", id+".json"))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return SourceRecord{}, ErrNotFound
		}
		return SourceRecord{}, err
	}
	rec := extractSourceSummary(id, raw)
	rec.Payload = json.RawMessage(raw)
	return rec, nil
}

func (s *Store) DeleteSource(id string) error {
	if err := ValidateSafeID(id); err != nil {
		return err
	}
	if err := s.removeContent(filepath.Join(s.root, "sources", id+".json"), false); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return ErrNotFound
		}
		return err
	}
	_ = s.SyncIndex()
	s.broadcast(WorkspaceEvent{Kind: "source-deleted", Paths: []string{"sources/" + id + ".json"}, Timestamp: time.Now().UTC().Format(time.RFC3339Nano)})
	return nil
}

// ---------- Global Shared Assets (assets/<sha256_16>.<ext>) ----------

func (s *Store) PutAsset(expectedHash, mimeType string, r io.Reader, maxBytes int64) (AssetInfo, error) {
	var limited io.Reader = r
	if maxBytes > 0 {
		limited = io.LimitReader(r, maxBytes+1)
	}
	data, err := io.ReadAll(limited)
	if err != nil {
		return AssetInfo{}, err
	}
	if maxBytes > 0 && int64(len(data)) > maxBytes {
		return AssetInfo{}, ErrTooLarge
	}

	sum := sha256.Sum256(data)
	actualHash := hex.EncodeToString(sum[:])

	if expected := strings.ToLower(strings.TrimSpace(expectedHash)); expected != "" {
		if !hexHashRe.MatchString(expected) {
			return AssetInfo{}, fmt.Errorf("%w: asset hash %q", ErrInvalidPath, expectedHash)
		}
		if expected != actualHash && !strings.HasPrefix(actualHash, expected) {
			return AssetInfo{}, ErrHashMismatch
		}
	}

	filename := CanonicalAssetFilename(actualHash, mimeType, "")
	s.assets.mu.Lock()
	defer s.assets.mu.Unlock()
	dstPath := filepath.Join(s.root, "assets", filename)
	if _, err := os.Stat(dstPath); errors.Is(err, os.ErrNotExist) {
		if err := writeFileAtomic(dstPath, data, 0o644); err != nil {
			return AssetInfo{}, err
		}
	}

	s.assets.reserve(filename[:16])
	return AssetInfo{
		Hash:     actualHash,
		Filename: filename,
		Path:     "assets/" + filename,
		Mime:     mimeFromFilename(filename),
		Size:     int64(len(data)),
	}, nil
}

func (s *Store) resolveAssetFile(hashOrName string) (string, error) {
	cleaned := strings.TrimPrefix(strings.TrimSpace(hashOrName), "assets/")
	cleaned = strings.TrimPrefix(cleaned, "./")
	if cleaned == "" || strings.Contains(cleaned, "/") || strings.Contains(cleaned, "\\") || strings.Contains(cleaned, "..") {
		return "", ErrInvalidPath
	}

	assetsDir := filepath.Join(s.root, "assets")
	// 1. Direct filename match (e.g. "9f8e7d6c5b4a3210.png")
	direct := filepath.Join(assetsDir, cleaned)
	if info, err := os.Stat(direct); err == nil && !info.IsDir() {
		return direct, nil
	}

	// 2. Hash prefix lookup (64-char sha256 or 16-char prefix)
	lower := strings.ToLower(cleaned)
	if hexHashRe.MatchString(lower) {
		prefix := lower
		if len(prefix) > 16 {
			prefix = prefix[:16]
		}
		entries, err := os.ReadDir(assetsDir)
		if err != nil {
			return "", err
		}
		for _, entry := range entries {
			if entry.IsDir() {
				continue
			}
			if strings.HasPrefix(strings.ToLower(entry.Name()), prefix+".") {
				return filepath.Join(assetsDir, entry.Name()), nil
			}
		}
	}

	return "", ErrNotFound
}

// Open implements AssetOpener (`Open(hashOrPath) (io.ReadCloser, int64, error)`) for exportzip & sitepublish.
func (s *Store) Open(hashOrPath string) (io.ReadCloser, int64, error) {
	f, size, _, err := s.OpenAsset(hashOrPath)
	return f, size, err
}

func (s *Store) OpenAsset(hashOrName string) (io.ReadCloser, int64, string, error) {
	fullPath, err := s.resolveAssetFile(hashOrName)
	if err != nil {
		return nil, 0, "", err
	}
	f, err := os.Open(fullPath)
	if err != nil {
		return nil, 0, "", err
	}
	info, err := f.Stat()
	if err != nil {
		_ = f.Close()
		return nil, 0, "", err
	}
	return f, info.Size(), mimeFromFilename(filepath.Base(fullPath)), nil
}

func (s *Store) HasAssets(hashes []string) map[string]bool {
	out := make(map[string]bool, len(hashes))
	for _, h := range hashes {
		_, err := s.resolveAssetFile(h)
		out[h] = err == nil
	}
	return out
}

func (s *Store) GCAssets(dryRun bool) (result GCResult, err error) {
	defer func() { s.notifyAssetCleanup(result) }()
	s.assets.mu.Lock()
	defer s.assets.mu.Unlock()
	if err := s.SyncIndex(); err != nil {
		return GCResult{}, err
	}
	referenced, err := s.index.ReferencedAssets()
	if err != nil {
		return GCResult{}, err
	}
	return s.collectAssets(dryRun, len(referenced), func(name string) bool {
		return !referenced["assets/"+name]
	})
}

func (s *Store) notifyAssetCleanup(result GCResult) {
	if len(result.DeletedAssets) > 0 {
		s.broadcast(WorkspaceEvent{Kind: "gc", Paths: result.DeletedAssets, Timestamp: time.Now().UTC().Format(time.RFC3339Nano)})
	}
}

func (s *Store) collectAssets(dryRun bool, referencedCount int, eligible func(string) bool) (GCResult, error) {
	assetsDir := filepath.Join(s.root, "assets")
	entries, err := os.ReadDir(assetsDir)
	if err != nil {
		return GCResult{}, err
	}

	var allAssets []string
	var orphaned []string
	var deleted []string

	for _, entry := range entries {
		if !entry.Type().IsRegular() || strings.HasPrefix(entry.Name(), ".") {
			continue
		}
		rel := "assets/" + entry.Name()
		allAssets = append(allAssets, rel)
		if eligible(entry.Name()) {
			orphaned = append(orphaned, rel)
			if !dryRun {
				if err := os.Remove(filepath.Join(assetsDir, entry.Name())); err == nil {
					deleted = append(deleted, rel)
				}
			}
		}
	}
	sort.Strings(orphaned)
	sort.Strings(deleted)

	return GCResult{
		TotalAssets:     len(allAssets),
		ReferencedCount: referencedCount,
		OrphanedAssets:  orphaned,
		DeletedAssets:   deleted,
	}, nil
}

func (s *Store) Info() (WorkspaceInfo, error) {
	return s.index.WorkspaceInfo(s.root)
}
