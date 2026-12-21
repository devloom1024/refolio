package workspace

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const workspaceGitignoreContent = `# Refolio local index cache and static build output
.refolio/
dist/
.DS_Store
`

const githubPagesDeployWorkflow = `name: Deploy Refolio Site

on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: true

jobs:
  build-and-deploy:
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - name: Build static site
        run: npx refolio build . -o dist
      - uses: actions/upload-pages-artifact@v3
        with:
          path: dist
      - id: deployment
        uses: actions/deploy-pages@v4
`

// ExpandAndValidateWorkspaceDir resolves `~/` and validates that the path is safe to use as a workspace root.
func ExpandAndValidateWorkspaceDir(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", errors.New("workspace directory path is required")
	}
	if trimmed == "~" || strings.HasPrefix(trimmed, "~/") || strings.HasPrefix(trimmed, `~\`) {
		home, err := os.UserHomeDir()
		if err != nil || home == "" {
			return "", errors.New("cannot resolve user home directory")
		}
		if trimmed == "~" {
			trimmed = home
		} else {
			trimmed = filepath.Join(home, trimmed[2:])
		}
	}
	abs, err := filepath.Abs(trimmed)
	if err != nil {
		return "", err
	}
	cleaned := filepath.Clean(abs)
	// Guard against accidentally pointing at filesystem root or the entire user home directory.
	if cleaned == "/" || cleaned == filepath.Dir(cleaned) {
		return "", errors.New("refusing to use filesystem root as workspace directory")
	}
	if home, err := os.UserHomeDir(); err == nil && filepath.Clean(home) == cleaned {
		return "", errors.New("please choose a subdirectory inside your home folder instead of the home folder itself")
	}
	return cleaned, nil
}

// EnsureGitignore ensures `.refolio/` and `dist/` are present in `<root>/.gitignore`.
func EnsureGitignore(root string) error {
	giPath := filepath.Join(root, ".gitignore")
	existingBytes, err := os.ReadFile(giPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return writeFileAtomic(giPath, []byte(workspaceGitignoreContent), 0o644)
		}
		return err
	}
	text := string(existingBytes)
	var missing []string
	for _, entry := range []string{".refolio/", "dist/"} {
		if !strings.Contains(text, entry) {
			missing = append(missing, entry)
		}
	}
	if len(missing) == 0 {
		return nil
	}
	if text != "" && !strings.HasSuffix(text, "\n") {
		text += "\n"
	}
	text += "\n# Refolio local cache & build output\n" + strings.Join(missing, "\n") + "\n"
	return writeFileAtomic(giPath, []byte(text), 0o644)
}

// ScaffoldWorkspaceDir initializes standard Workspace v1 files (`refolio.yaml`, `.gitignore`,
// `.github/workflows/deploy.yml`, and a starter project if `projects/` is empty) without overwriting existing files.
func ScaffoldWorkspaceDir(root string, title string) error {
	for _, sub := range []string{"assets", "sources", "projects", "themes", ".github/workflows"} {
		if err := os.MkdirAll(filepath.Join(root, sub), 0o755); err != nil {
			return err
		}
	}
	if err := EnsureGitignore(root); err != nil {
		return err
	}

	workflowPath := filepath.Join(root, ".github", "workflows", "deploy.yml")
	if _, err := os.Stat(workflowPath); errors.Is(err, os.ErrNotExist) {
		if err := writeFileAtomic(workflowPath, []byte(githubPagesDeployWorkflow), 0o644); err != nil {
			return err
		}
	}

	ws, err := Open(root)
	if err != nil {
		return err
	}
	defer ws.Close()

	refolioYamlPath := filepath.Join(root, "refolio.yaml")
	if _, err := os.Stat(refolioYamlPath); errors.Is(err, os.ErrNotExist) {
		cfg := DefaultSiteConfig()
		if strings.TrimSpace(title) != "" {
			cfg.Title = strings.TrimSpace(title)
		}
		cfg.ProjectOrder = []string{"getting-started"}
		if _, err := ws.WriteSiteConfig(cfg); err != nil {
			return err
		}
	}

	// Only create starter project when `projects/` has no existing projects.
	existingProjects, _ := ws.ListProjects()
	if len(existingProjects) == 0 {
		now := time.Now().UTC().Format(time.RFC3339)
		starterMDX := "---\ntitle: 欢迎使用 Refolio Workspace\nsummary: 本地目录 + MDX + GitHub 工作区示例页面\ndraft: false\ntags:\n  - guide\ncreatedAt: " + now + "\nupdatedAt: " + now + "\n---\n\n## 开始写作\n\n所有页面都以标准 `.mdx` 存放在 `projects/` 目录中，图片与 SVG 按内容 Hash 共享在根目录 `assets/`。\n\n<Callout type=\"tip\" title=\"Git 协作与自动发布\">\n  编辑完成后可在顶部栏点击 Git 按钮一键提交并推送到 GitHub，自动触发 GitHub Pages 部署。\n</Callout>\n"
		if _, err := ws.PutPage("getting-started", "intro", starterMDX); err != nil {
			return err
		}
		if _, err := ws.SaveProjectConfig("getting-started", ProjectConfig{
			Title:         "开始使用 Refolio",
			Description:   "基于本地目录与 MDX 的知识库快速上手指南",
			PublishStatus: "published",
			Tags:          []string{"guide"},
			EntryPage:     "intro",
			Sections: []ProjectSection{
				{ID: "overview", Title: "快速入门", Pages: []string{"intro"}},
			},
		}); err != nil {
			return err
		}
	}

	return nil
}
