import {
  DEFAULT_SITE_CONFIG,
  type ExportAsset,
  type ExportBundleFile,
  type PageBlock,
  type SiteConfig,
  type SourceConversation,
  type StudioProject
} from "@core/contracts";
import { collectAssetsForProject, getProjectLogoAsset } from "@core/project";
import { SITE_RUNTIME_JS } from "./generated-site-runtime";
import { compileSiteTemplates } from "./page-layout";
import { renderPageBlocksToHtml } from "./render-blocks";
import { normalizeAccentColor, normalizeBasePath, relativeHref, uniqueSlug } from "./slug";
import { buildSiteCss } from "./styles";
import { buildSiteThemeCss, getSelectedSiteTheme, getThemeImageBytes, getThemeImagePath, parseSiteThemePack } from "./theme";
import {
  render404Html,
  renderHomeHtml,
  renderPageHtml,
  renderProjectIndexHtml,
  renderRssXml,
  renderSitemapXml
} from "./templates";
import type {
  CompiledSitePage,
  CompiledSiteProject,
  CompiledSiteSection,
  SiteAssetRef,
  SiteBuildInput,
  SiteBuildResult,
  SiteManifest,
  SiteSearchEntry
} from "./types";

function extensionFromMimeOrPath(mime?: string, localPath?: string): string {
  const fromPath = localPath?.match(/\.([a-zA-Z0-9]{2,5})$/)?.[1]?.toLowerCase();
  if (fromPath) return fromPath;
  const m = (mime || "").toLowerCase();
  if (m.includes("svg")) return "svg";
  if (m.includes("png")) return "png";
  if (m.includes("jpeg") || m.includes("jpg")) return "jpg";
  if (m.includes("webp")) return "webp";
  if (m.includes("gif")) return "gif";
  if (m.includes("avif")) return "avif";
  return "bin";
}

function normalizeAssetKey(raw: string): string {
  return raw.trim().replace(/^\.\.?\//, "");
}

type SiteAssetRegistry = {
  byHash: Map<string, string>;
  byKey: Map<string, string>;
  inMemoryFiles: Map<string, ExportBundleFile>;
  diskAssetRefs: Map<string, SiteAssetRef>;
};

function registerSiteAssets(
  projects: StudioProject[],
  sources: Record<string, SourceConversation>
): SiteAssetRegistry {
  const byHash = new Map<string, string>();
  const byKey = new Map<string, string>();
  const inMemoryFiles = new Map<string, ExportBundleFile>();
  const diskAssetRefs = new Map<string, SiteAssetRef>();
  const usedPaths = new Set<string>();

  const registerOne = (asset: ExportAsset) => {
    const ext = extensionFromMimeOrPath(asset.mime, asset.localPath);
    let targetPath: string | undefined;

    if (asset.assetHash) {
      targetPath = byHash.get(asset.assetHash);
      if (!targetPath) {
        targetPath = `assets/media/${asset.assetHash}.${ext}`;
        byHash.set(asset.assetHash, targetPath);
        usedPaths.add(targetPath);
      }
    } else if (asset.localPath) {
      const norm = normalizeAssetKey(asset.localPath);
      targetPath = byKey.get(norm);
      if (!targetPath) {
        const base = norm.replace(/^assets\/(?:images|svg|media)\//, "").replace(/[^a-zA-Z0-9._-]/g, "_");
        let candidate = `assets/media/${base || `asset.${ext}`}`;
        let n = 2;
        while (usedPaths.has(candidate)) {
          candidate = `assets/media/${n++}-${base || `asset.${ext}`}`;
        }
        targetPath = candidate;
        usedPaths.add(targetPath);
      }
    }

    if (!targetPath) return;

    if (asset.localPath) {
      const norm = normalizeAssetKey(asset.localPath);
      byKey.set(asset.localPath, targetPath);
      byKey.set(norm, targetPath);
      byKey.set(`./${norm}`, targetPath);
    }
    if (asset.sourceUrl) {
      byKey.set(asset.sourceUrl, targetPath);
    }

    if (asset.content != null) {
      if (!inMemoryFiles.has(targetPath)) {
        inMemoryFiles.set(targetPath, {
          path: targetPath,
          mime: asset.mime || "application/octet-stream",
          content: asset.content
        });
      }
    } else if (asset.assetHash && !diskAssetRefs.has(targetPath) && !inMemoryFiles.has(targetPath)) {
      diskAssetRefs.set(targetPath, {
        path: targetPath,
        assetHash: asset.assetHash,
        mime: asset.mime
      });
    }
  };

  for (const project of projects) {
    const assets = collectAssetsForProject(project, sources);
    for (const asset of assets) {
      registerOne(asset);
    }
  }

  return { byHash, byKey, inMemoryFiles, diskAssetRefs };
}

function collectPageAttribution(
  blocks: PageBlock[],
  sources: Record<string, SourceConversation>
): Array<{ title: string; url?: string }> {
  const seen = new Set<string>();
  const out: Array<{ title: string; url?: string }> = [];
  for (const block of blocks) {
    if (block.included === false || !block.origin?.conversationId) continue;
    const convId = block.origin.conversationId;
    if (seen.has(convId)) continue;
    seen.add(convId);
    const src = sources[convId];
    const title = src?.document.title || block.origin.sourceTitle;
    if (!title) continue;
    const url = src?.document.sourceUrl && /^https?:\/\//i.test(src.document.sourceUrl)
      ? src.document.sourceUrl
      : undefined;
    out.push({ title, ...(url ? { url } : {}) });
  }
  return out;
}

export function buildStaticSite(input: SiteBuildInput): SiteBuildResult {
  const publishedAt = input.publishedAt || new Date().toISOString();
  const selectedTheme = getSelectedSiteTheme(input.config);
  const themePack = selectedTheme ? parseSiteThemePack(selectedTheme) : undefined;
  const templates = compileSiteTemplates(themePack?.templates);
  const config: SiteConfig = {
    ...DEFAULT_SITE_CONFIG,
    ...input.config,
    title: input.config.title?.trim() || DEFAULT_SITE_CONFIG.title,
    description: input.config.description ?? DEFAULT_SITE_CONFIG.description,
    basePath: normalizeBasePath(input.config.basePath),
    accentColor: normalizeAccentColor(input.config.accentColor),
    customThemes: themePack ? [themePack] : undefined,
    theme: themePack?.preset || (input.config.theme === "editorial" ? "editorial" : "minimal")
  };

  const activeProjects = input.projects.filter((project) =>
    project.sections.some((sec) => sec.pages.some((p) => p.included !== false))
  );
  const assetRegistry = registerSiteAssets(activeProjects, input.sources);

  const usedProjectSlugs = new Set<string>(["assets"]);
  const compiledProjects: CompiledSiteProject[] = [];
  const searchEntries: SiteSearchEntry[] = [];

  for (const project of activeProjects) {
    const projectSlug = uniqueSlug(project.slug?.trim() || project.title, usedProjectSlugs, "tutorial");
    const usedSectionSlugs = new Set<string>();
    const compiledSections: CompiledSiteSection[] = [];

    for (const sec of project.sections) {
      const activePages = sec.pages.filter((p) => p.included !== false);
      if (activePages.length === 0) continue;

      const sectionSlug = uniqueSlug(sec.title, usedSectionSlugs, "section");
      const usedPageSlugs = new Set<string>(["index"]);
      const compiledPages: CompiledSitePage[] = [];

      for (const page of activePages) {
        const pageSlug = uniqueSlug(page.title, usedPageSlugs, "page");
        const pagePath = `${projectSlug}/${sectionSlug}/${pageSlug}.html`;

        const resolveAsset = (src: string, assetHash?: string): string => {
          const target = (assetHash && assetRegistry.byHash.get(assetHash))
            || assetRegistry.byKey.get(src)
            || assetRegistry.byKey.get(normalizeAssetKey(src));
          if (target) {
            return relativeHref(pagePath, target);
          }
          return src;
        };

        const rendered = renderPageBlocksToHtml(page.blocks, resolveAsset, page.title);
        const compiledPage: CompiledSitePage = {
          id: page.id,
          projectId: project.id,
          projectTitle: project.title,
          projectSlug,
          sectionId: sec.id,
          sectionTitle: sec.title,
          sectionSlug,
          title: page.title,
          summary: page.summary,
          slug: pageSlug,
          path: pagePath,
          html: rendered.html,
          headings: rendered.headings,
          plainText: rendered.plainText,
          readingMinutes: rendered.readingMinutes,
          wordCount: rendered.wordCount,
          hasInteractive: rendered.hasInteractive,
          sourceAttribution: collectPageAttribution(page.blocks, input.sources)
        };
        compiledPages.push(compiledPage);

        searchEntries.push({
          id: `${project.id}:${page.id}`,
          title: page.title,
          projectTitle: project.title,
          projectSlug,
          sectionTitle: sec.title,
          href: pagePath,
          excerpt: rendered.plainText.slice(0, 220),
          text: [page.summary, rendered.plainText].filter(Boolean).join(" "),
          headings: rendered.headings,
          tags: project.tags || []
        });
      }

      if (compiledPages.length > 0) {
        compiledSections.push({
          id: sec.id,
          title: sec.title,
          slug: sectionSlug,
          pages: compiledPages
        });
      }
    }

    const allPages = compiledSections.flatMap((s) => s.pages);
    if (allPages.length === 0) continue;
    const logoAsset = getProjectLogoAsset(project.logo);
    const logoPath = logoAsset?.assetHash ? assetRegistry.byHash.get(logoAsset.assetHash) : undefined;

    compiledProjects.push({
      id: project.id,
      title: project.title,
      description: project.description,
      logoPath,
      slug: projectSlug,
      tags: (project.tags || []).map((t) => t.trim()).filter(Boolean),
      updatedAt: project.updatedAt || publishedAt,
      indexPath: `${projectSlug}/index.html`,
      firstPagePath: (allPages.find((page) => page.id === project.siteEntryPageId) || allPages[0])?.path,
      pageCount: allPages.length,
      sections: compiledSections
    });
  }

  const files: ExportBundleFile[] = [];

  // 1. Home & 404
  files.push({
    path: "index.html",
    mime: "text/html;charset=utf-8",
    content: renderHomeHtml(config, compiledProjects, templates.home)
  });
  files.push({
    path: "404.html",
    mime: "text/html;charset=utf-8",
    content: render404Html(config)
  });

  // 2. Project index & tutorial pages
  for (const project of compiledProjects) {
    files.push({
      path: project.indexPath,
      mime: "text/html;charset=utf-8",
      content: renderProjectIndexHtml(config, project, templates.project)
    });

    const flatPages = project.sections.flatMap((sec) => sec.pages);
    flatPages.forEach((page, idx) => {
      files.push({
        path: page.path,
        mime: "text/html;charset=utf-8",
        content: renderPageHtml({
          config,
          project,
          template: templates.article,
          page,
          prevPage: idx > 0 ? flatPages[idx - 1] : undefined,
          nextPage: idx < flatPages.length - 1 ? flatPages[idx + 1] : undefined
        })
      });
    });
  }

  // 3. Search index, manifest, sitemap, RSS
  const manifest: SiteManifest = {
    version: 1,
    title: config.title,
    description: config.description,
    theme: config.theme,
    ...(themePack ? { themeId: themePack.id } : {}),
    basePath: config.basePath,
    publishedAt,
    projects: compiledProjects.map((p) => ({
      id: p.id,
      title: p.title,
      slug: p.slug,
      ...(p.description ? { description: p.description } : {}),
      tags: p.tags,
      pageCount: p.pageCount,
      updatedAt: p.updatedAt,
      indexPath: p.indexPath,
      ...(p.firstPagePath ? { firstPagePath: p.firstPagePath } : {})
    }))
  };

  files.push(
    {
      path: "search-index.json",
      mime: "application/json;charset=utf-8",
      content: JSON.stringify(searchEntries)
    },
    {
      path: "assets/search-index.js",
      mime: "application/javascript;charset=utf-8",
      content: `window.__REFOLIO_SEARCH_INDEX__=${JSON.stringify(searchEntries).replace(/</g, "\\u003c")};\n`
    },
    {
      path: "site-manifest.json",
      mime: "application/json;charset=utf-8",
      content: JSON.stringify(manifest, null, 2)
    },
    {
      path: "sitemap.xml",
      mime: "application/xml;charset=utf-8",
      content: renderSitemapXml(config, compiledProjects, publishedAt)
    },
    {
      path: "rss.xml",
      mime: "application/rss+xml;charset=utf-8",
      content: renderRssXml(config, compiledProjects, publishedAt)
    }
  );

  // 4. Static theme CSS & zero-CDN reader runtime JS
  files.push(
    {
      path: "assets/site.css",
      mime: "text/css;charset=utf-8",
      content: buildSiteCss({ accentColor: themePack ? undefined : config.accentColor })
    },
    {
      path: "assets/site-runtime.js",
      mime: "application/javascript;charset=utf-8",
      content: SITE_RUNTIME_JS
    }
  );

  if (themePack) files.push({
    path: "assets/theme.css",
    mime: "text/css;charset=utf-8",
    content: buildSiteThemeCss(undefined, themePack)
  });
  for (const role of ["logo", "cover"] as const) {
    const image = themePack?.[role];
    if (!image) continue;
    files.push({ path: getThemeImagePath(role, image), mime: image.mime, content: getThemeImageBytes(image) });
  }

  // 5. In-memory deduplicated media files
  for (const mediaFile of assetRegistry.inMemoryFiles.values()) {
    files.push(mediaFile);
  }

  const diskAssetRefs = Array.from(assetRegistry.diskAssetRefs.values());
  const totalPages = compiledProjects.reduce((sum, p) => sum + p.pageCount, 0);

  return {
    files,
    diskAssetRefs,
    manifest,
    stats: {
      projectCount: compiledProjects.length,
      pageCount: totalPages,
      assetCount: assetRegistry.inMemoryFiles.size + diskAssetRefs.length,
      fileCount: files.length + diskAssetRefs.length
    }
  };
}
