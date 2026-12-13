import type {
  InteractiveData,
  SiteThemeImage,
  SiteThemePack,
  SourceConversation
} from "@core/contracts";
import { parseMdxPage } from "@core/mdx-document";
import {
  DEFAULT_WORKSPACE_SITE_CONFIG,
  parseProjectConfigYaml,
  parseSiteConfigYaml,
  parseThemeConfigYaml,
  reconcileProjectSections,
  resolveWorkspaceAssetPath,
  serializeProjectConfigYaml,
  serializeSiteConfigYaml,
  type WorkspaceProjectConfig
} from "@core/workspace-schema";
import { mkdir, readdir, readFile, rm, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  buildWorkspaceSite,
  type WorkspaceAssetEntry,
  type WorkspaceLoadedProject,
  type WorkspaceSiteBuildResult,
  type WorkspaceSiteInput
} from "./workspace-builder";

export const WORKSPACE_GITIGNORE_TEMPLATE = `# Refolio local index cache and static build output
.refolio/
dist/
.DS_Store
`;

export const GITHUB_PAGES_DEPLOY_WORKFLOW_YAML = `name: Deploy Refolio Site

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
      url: \${{ steps.deployment.outputs.page_url }}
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
`;

export type WorkspaceCheckResult = {
  ok: boolean;
  errors: string[];
  warnings: string[];
  stats: {
    projectCount: number;
    pageCount: number;
    widgetCount: number;
    assetCount: number;
    sourceCount: number;
  };
};

export type WorkspaceGcResult = {
  totalAssets: number;
  referencedCount: number;
  orphanedAssets: string[];
  deletedAssets: string[];
};

export type WorkspaceInitResult = {
  createdFiles: string[];
  skippedFiles: string[];
};

function mimeFromExt(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".avif")) return "image/avif";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".woff2")) return "font/woff2";
  if (lower.endsWith(".woff")) return "font/woff";
  if (lower.endsWith(".css")) return "text/css;charset=utf-8";
  if (lower.endsWith(".js")) return "application/javascript;charset=utf-8";
  if (lower.endsWith(".json")) return "application/json;charset=utf-8";
  return "application/octet-stream";
}

function isThemeImageMime(mime: string): mime is SiteThemeImage["mime"] {
  return mime === "image/png"
    || mime === "image/jpeg"
    || mime === "image/webp"
    || mime === "image/gif"
    || mime === "image/avif";
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

async function readTextIfExists(p: string): Promise<string | null> {
  try {
    return await readFile(p, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return null;
    throw err;
  }
}

async function loadThemeFromDir(themeDir: string, fallbackId: string): Promise<SiteThemePack | null> {
  const yamlRaw = await readTextIfExists(path.join(themeDir, "theme.yaml"));
  if (!yamlRaw) return null;

  const cfg = parseThemeConfigYaml(yamlRaw, fallbackId);
  const safeResolve = (rel?: string): string | null => {
    if (!rel) return null;
    const resolved = path.resolve(themeDir, rel);
    const relative = path.relative(themeDir, resolved);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) return null;
    return resolved;
  };

  let css: string | undefined;
  const cssPath = safeResolve(cfg.css);
  if (cssPath) {
    css = (await readTextIfExists(cssPath)) ?? undefined;
  }

  const templates: SiteThemePack["templates"] = {};
  for (const key of ["home", "project", "article"] as const) {
    const tplPath = safeResolve(cfg.templates?.[key]);
    if (!tplPath) continue;
    const raw = await readTextIfExists(tplPath);
    if (raw) templates[key] = raw;
  }

  const readThemeImg = async (rel?: string): Promise<SiteThemeImage | undefined> => {
    const imgPath = safeResolve(rel);
    if (!imgPath || !(await pathExists(imgPath))) return undefined;
    const mime = mimeFromExt(imgPath);
    if (!isThemeImageMime(mime)) return undefined;
    const bytes = await readFile(imgPath);
    return { mime, base64: bytes.toString("base64") };
  };

  const logo = await readThemeImg(cfg.logo);
  const cover = await readThemeImg(cfg.cover);

  return {
    version: 1,
    id: cfg.id,
    name: cfg.name,
    preset: cfg.preset,
    ...(cfg.tokens ? { tokens: cfg.tokens } : {}),
    ...(css ? { css } : {}),
    ...(Object.keys(templates).length > 0 ? { templates } : {}),
    ...(logo ? { logo } : {}),
    ...(cover ? { cover } : {})
  };
}

async function collectFilesRecursive(dir: string, prefix = ""): Promise<string[]> {
  if (!(await pathExists(dir))) return [];
  const entries = await readdir(dir, { withFileTypes: true });
  const out: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...await collectFilesRecursive(full, rel));
    } else if (entry.isFile()) {
      out.push(rel);
    }
  }
  return out;
}

/**
 * Loads a Refolio Workspace directory from disk into a `WorkspaceSiteInput` ready for compilation.
 */
export async function loadWorkspaceFromDir(
  workspaceDir: string,
  options: { includeDrafts?: boolean } = {}
): Promise<WorkspaceSiteInput & { warnings: string[] }> {
  const root = path.resolve(workspaceDir);
  const warnings: string[] = [];

  // 1. refolio.yaml
  const siteYamlRaw = await readTextIfExists(path.join(root, "refolio.yaml"));
  const siteConfig = siteYamlRaw !== null
    ? parseSiteConfigYaml(siteYamlRaw)
    : (() => {
        warnings.push("refolio.yaml not found; using default site configuration.");
        return { ...DEFAULT_WORKSPACE_SITE_CONFIG };
      })();

  // 2. themes/
  const themes: Record<string, SiteThemePack> = {};
  const themesDir = path.join(root, "themes");
  if (await pathExists(themesDir)) {
    const entries = await readdir(themesDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const pack = await loadThemeFromDir(path.join(themesDir, entry.name), entry.name);
      if (pack) themes[pack.id] = pack;
    }
  }

  // 3. assets/
  const assets: Record<string, WorkspaceAssetEntry> = {};
  const assetsDir = path.join(root, "assets");
  const assetFiles = await collectFilesRecursive(assetsDir);
  for (const rel of assetFiles) {
    const canonical = `assets/${rel}`;
    const full = path.join(assetsDir, rel);
    const mime = mimeFromExt(rel);
    const content = mime === "image/svg+xml"
      ? await readFile(full, "utf8")
      : new Uint8Array(await readFile(full));
    assets[canonical] = { mime, content };
  }

  // 4. sources/
  const sources: Record<string, SourceConversation> = {};
  const sourcesDir = path.join(root, "sources");
  if (await pathExists(sourcesDir)) {
    const entries = await readdir(sourcesDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".json") || entry.name.startsWith(".")) continue;
      try {
        const raw = await readFile(path.join(sourcesDir, entry.name), "utf8");
        const parsed = JSON.parse(raw) as SourceConversation;
        if (parsed?.id && parsed?.document) {
          sources[parsed.id] = parsed;
        }
      } catch (err) {
        warnings.push(`Failed to parse sources/${entry.name}: ${(err as Error).message}`);
      }
    }
  }

  // 5. projects/
  const projects: WorkspaceLoadedProject[] = [];
  const projectsDir = path.join(root, "projects");
  if (await pathExists(projectsDir)) {
    const entries = await readdir(projectsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const slug = entry.name;
      const projectDir = path.join(projectsDir, slug);
      const projectYamlRaw = await readTextIfExists(path.join(projectDir, "project.yaml"));

      const projectFiles = await readdir(projectDir, { withFileTypes: true });
      const pages: Record<string, string> = {};
      for (const f of projectFiles) {
        if (!f.isFile() || !f.name.endsWith(".mdx") || f.name.startsWith(".")) continue;
        const pageSlug = f.name.slice(0, -4);
        pages[pageSlug] = await readFile(path.join(projectDir, f.name), "utf8");
      }

      if (projectYamlRaw === null && Object.keys(pages).length === 0) {
        continue;
      }

      const config: WorkspaceProjectConfig = projectYamlRaw !== null
        ? parseProjectConfigYaml(projectYamlRaw, slug)
        : {
            title: slug,
            publishStatus: "draft",
            sections: []
          };

      const widgets: Record<string, InteractiveData> = {};
      const widgetsDir = path.join(projectDir, "widgets");
      if (await pathExists(widgetsDir)) {
        const widgetEntries = await readdir(widgetsDir, { withFileTypes: true });
        for (const wf of widgetEntries) {
          if (!wf.isFile() || !wf.name.endsWith(".json") || wf.name.startsWith(".")) continue;
          const widgetRel = `widgets/${wf.name}`;
          try {
            const raw = await readFile(path.join(widgetsDir, wf.name), "utf8");
            const data = JSON.parse(raw) as InteractiveData;
            if (data && data.kind === "dil") {
              widgets[widgetRel] = data;
            }
          } catch (err) {
            warnings.push(`Failed to parse projects/${slug}/${widgetRel}: ${(err as Error).message}`);
          }
        }
      }

      projects.push({ slug, config, pages, widgets });
    }
  }

  return {
    siteConfig,
    projects,
    assets,
    sources,
    themes,
    includeDrafts: options.includeDrafts,
    warnings
  };
}

/**
 * Loads a local Refolio Workspace directory and writes the compiled static site into `outDir`.
 */
export async function buildWorkspaceDirToOutput(
  workspaceDir: string,
  outDir: string,
  options: { includeDrafts?: boolean; publishedAt?: string } = {}
): Promise<WorkspaceSiteBuildResult & { outDir: string }> {
  const root = path.resolve(workspaceDir);
  const resolvedOut = path.resolve(outDir);

  if (resolvedOut === root || root.startsWith(`${resolvedOut}${path.sep}`)) {
    throw new Error(`Refusing to overwrite workspace root with output directory: ${resolvedOut}`);
  }

  const loaded = await loadWorkspaceFromDir(root, { includeDrafts: options.includeDrafts });
  const result = buildWorkspaceSite({
    ...loaded,
    ...(options.publishedAt ? { publishedAt: options.publishedAt } : {})
  });
  result.warnings.unshift(...loaded.warnings);

  await rm(resolvedOut, { recursive: true, force: true });
  await mkdir(resolvedOut, { recursive: true });

  for (const file of result.files) {
    const dest = path.resolve(resolvedOut, file.path);
    const rel = path.relative(resolvedOut, dest);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new Error(`Unsafe output file path: ${file.path}`);
    }
    await mkdir(path.dirname(dest), { recursive: true });
    if (typeof file.content === "string") {
      await writeFile(dest, file.content, "utf8");
    } else {
      await writeFile(dest, file.content);
    }
  }

  return { ...result, outDir: resolvedOut };
}

function collectAssetsFromJson(value: unknown, out: Set<string>): void {
  if (typeof value === "string") {
    const resolved = resolveWorkspaceAssetPath(value);
    if (resolved) out.add(resolved);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectAssetsFromJson(item, out);
    return;
  }
  if (value && typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) {
      collectAssetsFromJson(v, out);
    }
  }
}

/**
 * Validates a Refolio Workspace directory: YAML structure, section references, MDX syntax,
 * unsafe JS expressions, unknown components, and missing asset/widget references.
 */
export async function checkWorkspaceDir(workspaceDir: string): Promise<WorkspaceCheckResult> {
  const loaded = await loadWorkspaceFromDir(workspaceDir, { includeDrafts: true });
  const errors: string[] = [];
  const warnings: string[] = [...loaded.warnings];

  let pageCount = 0;
  let widgetCount = 0;

  for (const project of loaded.projects) {
    widgetCount += Object.keys(project.widgets).length;
    const reconciled = reconcileProjectSections(project.config, Object.keys(project.pages));
    for (const w of reconciled.warnings) {
      warnings.push(`[${project.slug}] ${w}`);
    }

    if (project.config.logo) {
      const canonicalLogo = resolveWorkspaceAssetPath(project.config.logo);
      if (canonicalLogo && !(canonicalLogo in loaded.assets)) {
        errors.push(`[${project.slug}/project.yaml] Missing logo asset: ${canonicalLogo}`);
      }
    }

    for (const [pageSlug, rawMdx] of Object.entries(project.pages)) {
      pageCount += 1;
      const parsed = parseMdxPage(rawMdx, { fileSlug: pageSlug });
      if (parsed.mdxSyntaxError) {
        errors.push(
          `[projects/${project.slug}/${pageSlug}.mdx] MDX syntax error (line ${parsed.mdxSyntaxError.line ?? "?"}): ${parsed.mdxSyntaxError.message}`
        );
      }
      for (const unsafe of parsed.unsafeNodes) {
        warnings.push(
          `[projects/${project.slug}/${pageSlug}.mdx] Ignored unsafe MDX ${unsafe.kind} at line ${unsafe.line ?? "?"}`
        );
      }
      for (const unknown of parsed.unknownComponents) {
        warnings.push(
          `[projects/${project.slug}/${pageSlug}.mdx] Unknown JSX component <${unknown.name}> at line ${unknown.line ?? "?"}`
        );
      }
      for (const assetPath of parsed.assetPaths) {
        if (!(assetPath in loaded.assets)) {
          errors.push(`[projects/${project.slug}/${pageSlug}.mdx] Missing asset: ${assetPath}`);
        }
      }
      for (const widgetPath of parsed.widgetPaths) {
        if (!(widgetPath in project.widgets)) {
          errors.push(`[projects/${project.slug}/${pageSlug}.mdx] Missing widget: ${widgetPath}`);
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: {
      projectCount: loaded.projects.length,
      pageCount,
      widgetCount,
      assetCount: Object.keys(loaded.assets).length,
      sourceCount: Object.keys(loaded.sources || {}).length
    }
  };
}

/**
 * Finds (and optionally removes) orphaned files under `assets/` that are not referenced by
 * any `sources/<id>.json`, `projects/<slug>/project.yaml`, `projects/<slug>/<page>.mdx`, or `projects/<slug>/widgets/<id>.dil.json`.
 */
export async function gcWorkspaceAssets(
  workspaceDir: string,
  options: { dryRun?: boolean } = {}
): Promise<WorkspaceGcResult> {
  const root = path.resolve(workspaceDir);
  const loaded = await loadWorkspaceFromDir(root, { includeDrafts: true });
  const referenced = new Set<string>();

  for (const source of Object.values(loaded.sources || {})) {
    collectAssetsFromJson(source, referenced);
  }

  for (const project of loaded.projects) {
    if (project.config.logo) {
      const logoAsset = resolveWorkspaceAssetPath(project.config.logo);
      if (logoAsset) referenced.add(logoAsset);
    }
    for (const [pageSlug, rawMdx] of Object.entries(project.pages)) {
      const parsed = parseMdxPage(rawMdx, { fileSlug: pageSlug });
      for (const p of parsed.assetPaths) referenced.add(p);
    }
    for (const widget of Object.values(project.widgets)) {
      collectAssetsFromJson(widget, referenced);
    }
  }

  const allAssets = Object.keys(loaded.assets).sort();
  const orphanedAssets = allAssets.filter((assetPath) => !referenced.has(assetPath));
  const deletedAssets: string[] = [];

  if (!options.dryRun) {
    for (const orphan of orphanedAssets) {
      await unlink(path.join(root, orphan));
      deletedAssets.push(orphan);
    }
  }

  return {
    totalAssets: allAssets.length,
    referencedCount: referenced.size,
    orphanedAssets,
    deletedAssets
  };
}

/**
 * Scaffolds a fresh Workspace v1 Git repository ready for local editing and GitHub Pages deployment.
 */
export async function initWorkspaceDir(
  workspaceDir: string,
  options: { title?: string; description?: string; force?: boolean } = {}
): Promise<WorkspaceInitResult> {
  const root = path.resolve(workspaceDir);
  const createdFiles: string[] = [];
  const skippedFiles: string[] = [];

  for (const dir of ["assets", "sources", "projects/getting-started", "themes", ".github/workflows"]) {
    await mkdir(path.join(root, dir), { recursive: true });
  }

  const nowIso = new Date().toISOString();
  const siteYaml = serializeSiteConfigYaml({
    ...DEFAULT_WORKSPACE_SITE_CONFIG,
    title: options.title?.trim() || DEFAULT_WORKSPACE_SITE_CONFIG.title,
    description: options.description?.trim() || DEFAULT_WORKSPACE_SITE_CONFIG.description,
    projectOrder: ["getting-started"]
  });

  const starterProjectYaml = serializeProjectConfigYaml({
    title: "开始使用 Refolio",
    description: "基于本地 Git 目录与 MDX 的知识库快速上手指南",
    publishStatus: "published",
    tags: ["guide"],
    entryPage: "intro",
    createdAt: nowIso,
    updatedAt: nowIso,
    sections: [
      {
        id: "overview",
        title: "快速入门",
        pages: ["intro"]
      }
    ]
  });

  const starterPageMdx = `---
title: 欢迎使用 Refolio Workspace
summary: 用本地目录、MDX 与 GitHub Actions 管理并发布你的互动知识库。
draft: false
tags:
  - guide
createdAt: ${nowIso}
updatedAt: ${nowIso}
---

## 为什么选择目录 + MDX？

所有页面都以标准 \`.mdx\` 文件存放在 \`projects/\` 目录中，图片与 SVG 统一按内容 Hash 共享在根目录 \`assets/\`。

<Callout type="tip" title="开箱即用">
  直接用 VS Code、Obsidian 或 Refolio Studio 编辑此文件，推送到 GitHub \`main\` 分支即可自动部署静态站点。
</Callout>

## 支持公式与代码高亮

行内公式 $E = mc^2$ 与块级公式：

$$
\\mathrm{Attention}(Q, K, V) = \\mathrm{softmax}\\left(\\frac{QK^T}{\\sqrt{d_k}}\\right)V
$$

\`\`\`bash title="本地构建命令"
npx refolio build . -o dist
\`\`\`
`;

  const filesToWrite: Array<[string, string]> = [
    ["refolio.yaml", siteYaml],
    [".gitignore", WORKSPACE_GITIGNORE_TEMPLATE],
    [".github/workflows/deploy.yml", GITHUB_PAGES_DEPLOY_WORKFLOW_YAML],
    ["projects/getting-started/project.yaml", starterProjectYaml],
    ["projects/getting-started/intro.mdx", starterPageMdx]
  ];

  for (const [relPath, content] of filesToWrite) {
    const absPath = path.join(root, relPath);
    if (!options.force && (await pathExists(absPath))) {
      skippedFiles.push(relPath);
      continue;
    }
    await mkdir(path.dirname(absPath), { recursive: true });
    await writeFile(absPath, content, "utf8");
    createdFiles.push(relPath);
  }

  return { createdFiles, skippedFiles };
}
