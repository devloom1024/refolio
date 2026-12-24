package workspace

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"gopkg.in/yaml.v3"
	_ "modernc.org/sqlite"
)

type derivedIndex struct {
	mu     sync.Mutex
	dbPath string
	db     *sql.DB
}

type fileState struct {
	kind    string
	mtimeNs int64
	size    int64
}

func openDerivedIndex(dbPath string) (*derivedIndex, error) {
	if err := os.MkdirAll(filepath.Dir(dbPath), 0o755); err != nil {
		return nil, fmt.Errorf("create index dir: %w", err)
	}
	idx := &derivedIndex{dbPath: dbPath}
	if err := idx.openDB(); err != nil {
		// Disposable cache: if corrupt, delete and recreate cleanly.
		_ = removeIndexFiles(dbPath)
		if err2 := idx.openDB(); err2 != nil {
			return nil, fmt.Errorf("recreate derived index: %w", err2)
		}
	}
	return idx, nil
}

func removeIndexFiles(dbPath string) error {
	for _, suffix := range []string{"", "-wal", "-shm"} {
		_ = os.Remove(dbPath + suffix)
	}
	return nil
}

func (idx *derivedIndex) openDB() error {
	dsn := fmt.Sprintf("file:%s?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)", idx.dbPath)
	sqlDB, err := sql.Open("sqlite", dsn)
	if err != nil {
		return err
	}
	sqlDB.SetMaxOpenConns(1)
	if err := sqlDB.Ping(); err != nil {
		_ = sqlDB.Close()
		return err
	}
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS file_meta (
			path TEXT PRIMARY KEY,
			kind TEXT NOT NULL,
			mtime_ns INTEGER NOT NULL,
			size INTEGER NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS sources_index (
			id TEXT PRIMARY KEY,
			title TEXT NOT NULL DEFAULT '',
			source_url TEXT NOT NULL DEFAULT '',
			provider TEXT NOT NULL DEFAULT 'chatgpt',
			parse_source TEXT NOT NULL DEFAULT '',
			message_count INTEGER NOT NULL DEFAULT 0,
			imported_at TEXT NOT NULL DEFAULT '',
			updated_at TEXT NOT NULL DEFAULT ''
		);`,
		`CREATE VIRTUAL TABLE IF NOT EXISTS sources_fts USING fts5(
			source_id UNINDEXED,
			title,
			content
		);`,
		`CREATE TABLE IF NOT EXISTS projects_index (
			slug TEXT PRIMARY KEY,
			title TEXT NOT NULL DEFAULT '',
			description TEXT NOT NULL DEFAULT '',
			publish_status TEXT NOT NULL DEFAULT 'draft',
			logo TEXT NOT NULL DEFAULT '',
			tags_json TEXT NOT NULL DEFAULT '[]',
			page_count INTEGER NOT NULL DEFAULT 0,
			updated_at TEXT NOT NULL DEFAULT ''
		);`,
		`CREATE TABLE IF NOT EXISTS pages_index (
			project_slug TEXT NOT NULL,
			page_slug TEXT NOT NULL,
			title TEXT NOT NULL DEFAULT '',
			summary TEXT NOT NULL DEFAULT '',
			draft INTEGER NOT NULL DEFAULT 0,
			tags_json TEXT NOT NULL DEFAULT '[]',
			sources_json TEXT NOT NULL DEFAULT '[]',
			updated_at TEXT NOT NULL DEFAULT '',
			PRIMARY KEY (project_slug, page_slug)
		);`,
		`CREATE TABLE IF NOT EXISTS asset_refs (
			owner_path TEXT NOT NULL,
			asset_path TEXT NOT NULL,
			PRIMARY KEY (owner_path, asset_path)
		);`,
		`CREATE INDEX IF NOT EXISTS idx_asset_refs_asset ON asset_refs(asset_path);`,
	}
	for _, stmt := range stmts {
		if _, err := sqlDB.Exec(stmt); err != nil {
			_ = sqlDB.Close()
			return err
		}
	}
	idx.db = sqlDB
	return nil
}

func (idx *derivedIndex) Close() error {
	idx.mu.Lock()
	defer idx.mu.Unlock()
	if idx.db == nil {
		return nil
	}
	err := idx.db.Close()
	idx.db = nil
	return err
}

func (s *Store) RebuildIndex() error {
	s.index.mu.Lock()
	if s.index.db != nil {
		_ = s.index.db.Close()
		s.index.db = nil
	}
	_ = removeIndexFiles(s.index.dbPath)
	err := s.index.openDB()
	s.index.mu.Unlock()
	if err != nil {
		return err
	}
	return s.SyncIndex()
}

func extractAssetRefsFromText(raw string) []string {
	matches := assetRefRe.FindAllStringSubmatch(raw, -1)
	if len(matches) == 0 {
		return nil
	}
	seen := make(map[string]bool, len(matches))
	out := make([]string, 0, len(matches))
	for _, m := range matches {
		if len(m) < 2 {
			continue
		}
		p := strings.TrimRight(m[1], `.,;:'")`)
		if strings.Contains(p, "..") || !strings.HasPrefix(p, "assets/") {
			continue
		}
		if !seen[p] {
			seen[p] = true
			out = append(out, p)
		}
	}
	return out
}

func extractSourceSummary(id string, raw []byte) SourceRecord {
	var parsed struct {
		ID         string `json:"id"`
		ImportedAt string `json:"importedAt"`
		Document   struct {
			Title       string `json:"title"`
			SourceURL   string `json:"sourceUrl"`
			Provider    string `json:"provider"`
			Source      string `json:"source"`
			Messages    []any  `json:"messages"`
			Metadata    struct {
				MessageCount int `json:"messageCount"`
			} `json:"metadata"`
		} `json:"document"`
	}
	_ = json.Unmarshal(raw, &parsed)
	recID := strings.TrimSpace(parsed.ID)
	if recID == "" {
		recID = id
	}
	provider := strings.TrimSpace(parsed.Document.Provider)
	if provider == "" {
		provider = "chatgpt"
	}
	msgCount := len(parsed.Document.Messages)
	if msgCount == 0 {
		msgCount = parsed.Document.Metadata.MessageCount
	}
	return SourceRecord{
		ID:           recID,
		Title:        strings.TrimSpace(parsed.Document.Title),
		SourceURL:    strings.TrimSpace(parsed.Document.SourceURL),
		Provider:     provider,
		ParseSource:  strings.TrimSpace(parsed.Document.Source),
		MessageCount: msgCount,
		ImportedAt:   parsed.ImportedAt,
		UpdatedAt:    parsed.ImportedAt,
	}
}

func extractSourceSearchText(raw []byte) string {
	var parsed struct {
		Document struct {
			Title    string `json:"title"`
			Messages []struct {
				Blocks []struct {
					Value   string     `json:"value"`
					Headers []string   `json:"headers"`
					Rows    [][]string `json:"rows"`
					Alt     string     `json:"alt"`
					Label   string     `json:"label"`
				} `json:"blocks"`
				Interactive *struct {
					FallbackMarkdown string `json:"fallbackMarkdown"`
				} `json:"interactive"`
			} `json:"messages"`
		} `json:"document"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return ""
	}
	var b strings.Builder
	for _, msg := range parsed.Document.Messages {
		for _, blk := range msg.Blocks {
			if blk.Value != "" {
				b.WriteString(blk.Value)
				b.WriteByte('\n')
			}
			for _, h := range blk.Headers {
				b.WriteString(h)
				b.WriteByte(' ')
			}
			for _, row := range blk.Rows {
				for _, cell := range row {
					b.WriteString(cell)
					b.WriteByte(' ')
				}
			}
			if blk.Alt != "" {
				b.WriteString(blk.Alt)
				b.WriteByte('\n')
			}
		}
		if msg.Interactive != nil && msg.Interactive.FallbackMarkdown != "" {
			b.WriteString(msg.Interactive.FallbackMarkdown)
			b.WriteByte('\n')
		}
	}
	return b.String()
}

// SyncIndex incrementally synchronizes `.refolio/index.db` against files currently on disk.
func (s *Store) SyncIndex() error {
	s.index.mu.Lock()
	defer s.index.mu.Unlock()
	if s.index.db == nil {
		return nil
	}

	// 1. Snapshot current file_meta from index
	known := make(map[string]fileState)
	rows, err := s.index.db.Query(`SELECT path, kind, mtime_ns, size FROM file_meta`)
	if err != nil {
		return err
	}
	for rows.Next() {
		var p, k string
		var mtimeNs, size int64
		if err := rows.Scan(&p, &k, &mtimeNs, &size); err == nil {
			known[p] = fileState{kind: k, mtimeNs: mtimeNs, size: size}
		}
	}
	_ = rows.Close()

	// 2. Scan disk files of interest
	current := make(map[string]fileState)
	projectDirs := make(map[string]bool)

	// sources/*.json
	if entries, err := os.ReadDir(filepath.Join(s.root, "sources")); err == nil {
		for _, e := range entries {
			if e.IsDir() || strings.HasPrefix(e.Name(), ".") || !strings.HasSuffix(e.Name(), ".json") {
				continue
			}
			if info, err := e.Info(); err == nil {
				current["sources/"+e.Name()] = fileState{kind: "source", mtimeNs: info.ModTime().UnixNano(), size: info.Size()}
			}
		}
	}

	// projects/<slug>/*
	if projEntries, err := os.ReadDir(filepath.Join(s.root, "projects")); err == nil {
		for _, pe := range projEntries {
			if !pe.IsDir() || strings.HasPrefix(pe.Name(), ".") {
				continue
			}
			slug := pe.Name()
			projDir := filepath.Join(s.root, "projects", slug)
			items, err := os.ReadDir(projDir)
			if err != nil {
				continue
			}
			hasContent := false
			for _, it := range items {
				if it.IsDir() || strings.HasPrefix(it.Name(), ".") {
					continue
				}
				info, err := it.Info()
				if err != nil {
					continue
				}
				if it.Name() == "project.yaml" {
					hasContent = true
					current["projects/"+slug+"/project.yaml"] = fileState{kind: "project-yaml", mtimeNs: info.ModTime().UnixNano(), size: info.Size()}
				} else if strings.HasSuffix(it.Name(), ".mdx") {
					hasContent = true
					current["projects/"+slug+"/"+it.Name()] = fileState{kind: "page", mtimeNs: info.ModTime().UnixNano(), size: info.Size()}
				}
			}
			if widgetItems, err := os.ReadDir(filepath.Join(projDir, "widgets")); err == nil {
				for _, wi := range widgetItems {
					if wi.IsDir() || strings.HasPrefix(wi.Name(), ".") || !strings.HasSuffix(wi.Name(), ".dil.json") {
						continue
					}
					if info, err := wi.Info(); err == nil {
						current["projects/"+slug+"/widgets/"+wi.Name()] = fileState{kind: "widget", mtimeNs: info.ModTime().UnixNano(), size: info.Size()}
					}
				}
			}
			if hasContent {
				projectDirs[slug] = true
			}
		}
	}

	tx, err := s.index.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	// 3. Remove deleted files
	for rel, old := range known {
		if _, exists := current[rel]; exists {
			continue
		}
		_, _ = tx.Exec(`DELETE FROM file_meta WHERE path = ?`, rel)
		_, _ = tx.Exec(`DELETE FROM asset_refs WHERE owner_path = ?`, rel)
		switch old.kind {
		case "source":
			id := strings.TrimSuffix(strings.TrimPrefix(rel, "sources/"), ".json")
			_, _ = tx.Exec(`DELETE FROM sources_index WHERE id = ?`, id)
			_, _ = tx.Exec(`DELETE FROM sources_fts WHERE source_id = ?`, id)
		case "page":
			parts := strings.Split(rel, "/")
			if len(parts) == 3 {
				_, _ = tx.Exec(`DELETE FROM pages_index WHERE project_slug = ? AND page_slug = ?`, parts[1], strings.TrimSuffix(parts[2], ".mdx"))
			}
		case "project-yaml":
			parts := strings.Split(rel, "/")
			if len(parts) == 3 {
				_, _ = tx.Exec(`DELETE FROM projects_index WHERE slug = ?`, parts[1])
			}
		}
	}

	// Also drop projects whose directory disappeared completely
	var indexedProjects []string
	if pRows, err := tx.Query(`SELECT slug FROM projects_index`); err == nil {
		for pRows.Next() {
			var slug string
			if err := pRows.Scan(&slug); err == nil {
				indexedProjects = append(indexedProjects, slug)
			}
		}
		_ = pRows.Close()
	}
	for _, slug := range indexedProjects {
		if !projectDirs[slug] {
			_, _ = tx.Exec(`DELETE FROM projects_index WHERE slug = ?`, slug)
			_, _ = tx.Exec(`DELETE FROM pages_index WHERE project_slug = ?`, slug)
		}
	}

	// 4. Upsert new or modified files
	for rel, st := range current {
		prev, ok := known[rel]
		if ok && prev.mtimeNs == st.mtimeNs && prev.size == st.size && prev.kind == st.kind {
			continue
		}
		absPath := filepath.Join(s.root, filepath.FromSlash(rel))
		raw, err := os.ReadFile(absPath)
		if err != nil {
			continue
		}

		_, _ = tx.Exec(`DELETE FROM asset_refs WHERE owner_path = ?`, rel)
		for _, assetPath := range extractAssetRefsFromText(string(raw)) {
			_, _ = tx.Exec(`INSERT OR IGNORE INTO asset_refs(owner_path, asset_path) VALUES(?, ?)`, rel, assetPath)
		}

		switch st.kind {
		case "source":
			fileID := strings.TrimSuffix(strings.TrimPrefix(rel, "sources/"), ".json")
			rec := extractSourceSummary(fileID, raw)
			updatedAt := time.Unix(0, st.mtimeNs).UTC().Format(time.RFC3339Nano)
			if rec.ImportedAt == "" {
				rec.ImportedAt = updatedAt
			}
			_, _ = tx.Exec(
				`INSERT INTO sources_index(id, title, source_url, provider, parse_source, message_count, imported_at, updated_at)
				 VALUES(?, ?, ?, ?, ?, ?, ?, ?)
				 ON CONFLICT(id) DO UPDATE SET
				   title = excluded.title,
				   source_url = excluded.source_url,
				   provider = excluded.provider,
				   parse_source = excluded.parse_source,
				   message_count = excluded.message_count,
				   imported_at = excluded.imported_at,
				   updated_at = excluded.updated_at`,
				rec.ID, rec.Title, rec.SourceURL, rec.Provider, rec.ParseSource, rec.MessageCount, rec.ImportedAt, updatedAt,
			)
			_, _ = tx.Exec(`DELETE FROM sources_fts WHERE source_id = ?`, rec.ID)
			_, _ = tx.Exec(`INSERT INTO sources_fts(source_id, title, content) VALUES(?, ?, ?)`, rec.ID, rec.Title, extractSourceSearchText(raw))

		case "project-yaml":
			parts := strings.Split(rel, "/")
			if len(parts) == 3 {
				slug := parts[1]
				cfg := ProjectConfig{Title: slug, PublishStatus: "draft"}
				if len(bytes.TrimSpace(raw)) > 0 {
					_ = yaml.Unmarshal(raw, &cfg)
				}
				if strings.TrimSpace(cfg.Title) == "" {
					cfg.Title = slug
				}
				if cfg.PublishStatus != "published" {
					cfg.PublishStatus = "draft"
				}
				tagsJSON, _ := json.Marshal(cfg.Tags)
				if len(cfg.Tags) == 0 {
					tagsJSON = []byte("[]")
				}
				updatedAt := cfg.UpdatedAt
				if updatedAt == "" {
					updatedAt = time.Unix(0, st.mtimeNs).UTC().Format(time.RFC3339Nano)
				}
				_, _ = tx.Exec(
					`INSERT INTO projects_index(slug, title, description, publish_status, logo, tags_json, page_count, updated_at)
					 VALUES(?, ?, ?, ?, ?, ?, 0, ?)
					 ON CONFLICT(slug) DO UPDATE SET
					   title = excluded.title,
					   description = excluded.description,
					   publish_status = excluded.publish_status,
					   logo = excluded.logo,
					   tags_json = excluded.tags_json,
					   updated_at = excluded.updated_at`,
					slug, cfg.Title, cfg.Description, cfg.PublishStatus, cfg.Logo, string(tagsJSON), updatedAt,
				)
			}

		case "page":
			parts := strings.Split(rel, "/")
			if len(parts) == 3 {
				projectSlug := parts[1]
				pageSlug := strings.TrimSuffix(parts[2], ".mdx")
				fm, title := parsePageFrontmatter(string(raw), pageSlug)
				tagsJSON, _ := json.Marshal(fm.Tags)
				if len(fm.Tags) == 0 {
					tagsJSON = []byte("[]")
				}
				sourcesJSON, _ := json.Marshal(fm.Sources)
				if len(fm.Sources) == 0 {
					sourcesJSON = []byte("[]")
				}
				updatedAt := fm.UpdatedAt
				if updatedAt == "" {
					updatedAt = time.Unix(0, st.mtimeNs).UTC().Format(time.RFC3339Nano)
				}
				draftInt := 0
				if fm.Draft {
					draftInt = 1
				}
				_, _ = tx.Exec(
					`INSERT INTO pages_index(project_slug, page_slug, title, summary, draft, tags_json, sources_json, updated_at)
					 VALUES(?, ?, ?, ?, ?, ?, ?, ?)
					 ON CONFLICT(project_slug, page_slug) DO UPDATE SET
					   title = excluded.title,
					   summary = excluded.summary,
					   draft = excluded.draft,
					   tags_json = excluded.tags_json,
					   sources_json = excluded.sources_json,
					   updated_at = excluded.updated_at`,
					projectSlug, pageSlug, title, fm.Summary, draftInt, string(tagsJSON), string(sourcesJSON), updatedAt,
				)
			}
		}

		_, _ = tx.Exec(
			`INSERT INTO file_meta(path, kind, mtime_ns, size) VALUES(?, ?, ?, ?)
			 ON CONFLICT(path) DO UPDATE SET kind = excluded.kind, mtime_ns = excluded.mtime_ns, size = excluded.size`,
			rel, st.kind, st.mtimeNs, st.size,
		)
	}

	// 5. Ensure synthetic project rows exist for projects with .mdx files but no project.yaml, and refresh page counts
	for slug := range projectDirs {
		_, _ = tx.Exec(
			`INSERT OR IGNORE INTO projects_index(slug, title, description, publish_status, logo, tags_json, page_count, updated_at)
			 VALUES(?, ?, '', 'draft', '', '[]', 0, ?)`,
			slug, slug, time.Now().UTC().Format(time.RFC3339Nano),
		)
		_, _ = tx.Exec(
			`UPDATE projects_index
			 SET page_count = (SELECT COUNT(*) FROM pages_index WHERE project_slug = projects_index.slug)
			 WHERE slug = ?`,
			slug,
		)
	}

	return tx.Commit()
}

func (idx *derivedIndex) ListProjects() ([]ProjectSummary, error) {
	idx.mu.Lock()
	defer idx.mu.Unlock()
	rows, err := idx.db.Query(
		`SELECT slug, title, description, publish_status, logo, tags_json, page_count, updated_at
		 FROM projects_index ORDER BY updated_at DESC, slug ASC`,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]ProjectSummary, 0)
	for rows.Next() {
		var p ProjectSummary
		var tagsJSON string
		if err := rows.Scan(&p.Slug, &p.Title, &p.Description, &p.PublishStatus, &p.Logo, &tagsJSON, &p.PageCount, &p.UpdatedAt); err != nil {
			return nil, err
		}
		if tagsJSON != "" && tagsJSON != "[]" {
			_ = json.Unmarshal([]byte(tagsJSON), &p.Tags)
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func buildFTSQuery(raw string) string {
	fields := strings.Fields(strings.TrimSpace(raw))
	if len(fields) == 0 {
		return ""
	}
	quoted := make([]string, 0, len(fields))
	for _, f := range fields {
		clean := strings.ReplaceAll(f, `"`, `""`)
		quoted = append(quoted, `"`+clean+`"`)
	}
	return strings.Join(quoted, " AND ")
}

func (idx *derivedIndex) ListSources(query string) ([]SourceRecord, error) {
	idx.mu.Lock()
	defer idx.mu.Unlock()

	q := strings.TrimSpace(query)
	var rows *sql.Rows
	var err error

	if q == "" {
		rows, err = idx.db.Query(
			`SELECT id, title, source_url, provider, parse_source, message_count, imported_at, updated_at
			 FROM sources_index ORDER BY imported_at DESC, id ASC`,
		)
	} else {
		ftsQ := buildFTSQuery(q)
		rows, err = idx.db.Query(
			`SELECT s.id, s.title, s.source_url, s.provider, s.parse_source, s.message_count, s.imported_at, s.updated_at
			 FROM sources_index s
			 JOIN sources_fts f ON f.source_id = s.id
			 WHERE sources_fts MATCH ?
			 ORDER BY s.imported_at DESC, s.id ASC`,
			ftsQ,
		)
		if err != nil {
			like := "%" + q + "%"
			rows, err = idx.db.Query(
				`SELECT id, title, source_url, provider, parse_source, message_count, imported_at, updated_at
				 FROM sources_index
				 WHERE title LIKE ? OR source_url LIKE ?
				 ORDER BY imported_at DESC, id ASC`,
				like, like,
			)
		}
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]SourceRecord, 0)
	for rows.Next() {
		var r SourceRecord
		if err := rows.Scan(&r.ID, &r.Title, &r.SourceURL, &r.Provider, &r.ParseSource, &r.MessageCount, &r.ImportedAt, &r.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (idx *derivedIndex) ReferencedAssets() (map[string]bool, error) {
	idx.mu.Lock()
	defer idx.mu.Unlock()
	rows, err := idx.db.Query(`SELECT DISTINCT asset_path FROM asset_refs`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[string]bool)
	for rows.Next() {
		var p string
		if err := rows.Scan(&p); err == nil {
			out[p] = true
		}
	}
	return out, rows.Err()
}

func (idx *derivedIndex) WorkspaceInfo(root string) (WorkspaceInfo, error) {
	idx.mu.Lock()
	defer idx.mu.Unlock()
	info := WorkspaceInfo{WorkspaceDir: root}
	_ = idx.db.QueryRow(`SELECT COUNT(*) FROM projects_index`).Scan(&info.ProjectCount)
	_ = idx.db.QueryRow(`SELECT COUNT(*) FROM pages_index`).Scan(&info.PageCount)
	_ = idx.db.QueryRow(`SELECT COUNT(*) FROM sources_index`).Scan(&info.SourceCount)
	if entries, err := os.ReadDir(filepath.Join(root, "assets")); err == nil {
		for _, e := range entries {
			if !e.IsDir() && !strings.HasPrefix(e.Name(), ".") {
				info.AssetCount++
			}
		}
	}
	return info, nil
}

// ListIndexedAssetRefs returns sorted asset paths referenced by a given owner path (useful for tests/diagnostics).
func (idx *derivedIndex) ListIndexedAssetRefs(ownerPath string) ([]string, error) {
	idx.mu.Lock()
	defer idx.mu.Unlock()
	rows, err := idx.db.Query(`SELECT asset_path FROM asset_refs WHERE owner_path = ?`, ownerPath)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var p string
		if err := rows.Scan(&p); err == nil {
			out = append(out, p)
		}
	}
	sort.Strings(out)
	return out, rows.Err()
}
