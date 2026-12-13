import {
  DEFAULT_SITE_CONFIG,
  type ExportBundleFile,
  type InteractiveData,
  type SiteConfig,
  type SiteThemePack,
  type SourceConversation
} from "@core/contracts";
import { parseMdxFrontmatter, splitMdxFrontmatter } from "@core/mdx-document";
import {
  reconcileProjectSections,
  resolveWorkspaceAssetPath,
  type WorkspaceProjectConfig,
  type WorkspaceSiteConfig
} from "@core/workspace-schema";
import { SITE_RUNTIME_JS } from "./generated-site-runtime";
import { compileSiteTemplates } from "./page-layout";
import { renderMdxPageToHtml } from "./render-mdx";
import { normalizeAccentColor, normalizeBasePath, relativeHref, uniqueSlug } from "./slug";
import { buildSiteCss } from "./styles";
import {
  render404Html,
  renderHomeHtml,
  renderPageHtml,
  renderProjectIndexHtml,
  renderRssXml,
  renderSitemapXml
} from "./templates";
import { buildSiteThemeCss, getThemeImageBytes, getThemeImagePath, parseSiteThemePack } from "./theme";
import type {
  CompiledSitePage,
  CompiledSiteProject,
  CompiledSiteSection,
  SiteBuildResult,
  SiteManifest,
  SiteSearchEntry
} from "./types";

export type WorkspaceAssetEntry = {
  mime: string;
  content: Uint8Array | string;
};

export type WorkspaceLoadedProject = {
  slug: string;
  config: WorkspaceProjectConfig;
  /** Map of page slug (filename without `.mdx`) -> raw MDX text. */
  pages: Record<string, string>;
  /** Map of canonical project-relative widget path (`widgets/<id>.dil.json`) -> InteractiveData. */
  widgets: Record<string, InteractiveData>;
};

export type WorkspaceSiteInput = {
  siteConfig: WorkspaceSiteConfig;
  projects: WorkspaceLoadedProject[];
  /** Map of canonical workspace asset path (`assets/<hash16>.<ext>`) -> asset bytes & mime. */
  assets: Record<string, WorkspaceAssetEntry>;
  /** Optional sources indexed by source id, used when `showSourceAttribution` is enabled. */
  sources?: Record<string, SourceConversation>;
  /** Optional loaded theme packs indexed by theme id (from `themes/<id>/`). */
  themes?: Record<string, SiteThemePack>;
  /** Include projects with `publishStatus: "draft"` and pages with `draft: true` (e.g. local preview). */
  includeDrafts?: boolean;
  /** When true (browser Studio mode), referenced `assets/<filename>` not loaded in `assets` are emitted as `diskAssetRefs` for backend streaming. */
  allowDiskAssets?: boolean;
  publishedAt?: string;
};

export type WorkspaceSiteBuildResult = SiteBuildResult & {
  warnings: string[];
  referencedAssets: string[];
};

function toOutputMediaPath(canonicalAssetPath: string): string {
  const tail = canonicalAssetPath.replace(/^assets\//, "");
  return `assets/media/${tail}`;
}

function sortWorkspaceProjects(
  projects: WorkspaceLoadedProject[],
  projectOrder?: string[]
): WorkspaceLoadedProject[] {
  const orderMap = new Map<string, number>();
  (projectOrder || []).forEach((slug, idx) => {
    if (!orderMap.has(slug)) orderMap.set(slug, idx);
  });

  return [...projects].sort((a, b) => {
    const rankA = orderMap.has(a.slug) ? orderMap.get(a.slug)! : Number.POSITIVE_INFINITY;
    const rankB = orderMap.has(b.slug) ? orderMap.get(b.slug)! : Number.POSITIVE_INFINITY;
    if (rankA !== rankB) return rankA - rankB;
    const dateA = a.config.updatedAt || a.config.createdAt || "";
    const dateB = b.config.updatedAt || b.config.createdAt || "";
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    return a.slug.localeCompare(b.slug);
  });
}

function collectSourceAttribution(
  sourceIds: string[] | undefined,
  sources: Record<string, SourceConversation> | undefined
): Array<{ title: string; url?: string }> {
  if (!sourceIds?.length || !sources) return [];
  const out: Array<{ title: string; url?: string }> = [];
  const seen = new Set<string>();
  for (const id of sourceIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const src = sources[id];
    if (!src?.document.title) continue;
    const url = src.document.sourceUrl && /^https?:\/\//i.test(src.document.sourceUrl)
      ? src.document.sourceUrl
      : undefined;
    out.push({ title: src.document.title, ...(url ? { url } : {}) });
  }
  return out;
}

/**
 * Compiles an in-memory Refolio Workspace (MDX pages + YAML configs + shared assets + DIL widgets)
 * into a zero-CDN static site bundle. Works identically in Node CLI and browser preview.
 */
export function buildWorkspaceSite(input: WorkspaceSiteInput): WorkspaceSiteBuildResult {
  const publishedAt = input.publishedAt || new Date().toISOString();
  const warnings: string[] = [];

  const rawThemeId = input.siteConfig.theme?.trim() || "minimal";
  const matchedTheme = input.themes?.[rawThemeId];
  const themePack = matchedTheme ? parseSiteThemePack(matchedTheme) : undefined;
  const templates = compileSiteTemplates(themePack?.templates);

  const config: SiteConfig = {
    ...DEFAULT_SITE_CONFIG,
    title: input.siteConfig.title?.trim() || DEFAULT_SITE_CONFIG.title,
    description: input.siteConfig.description ?? DEFAULT_SITE_CONFIG.description,
    siteUrl: input.siteConfig.siteUrl,
    basePath: normalizeBasePath(input.siteConfig.basePath),
    accentColor: normalizeAccentColor(input.siteConfig.accentColor),
    footerText: input.siteConfig.footerText ?? DEFAULT_SITE_CONFIG.footerText,
    navLinks: input.siteConfig.navLinks || [],
    showSourceAttribution: Boolean(input.siteConfig.showSourceAttribution),
    customThemes: themePack ? [themePack] : undefined,
    themeId: themePack?.id,
    theme: themePack?.preset || (rawThemeId === "editorial" ? "editorial" : "minimal")
  };

  const referencedAssets = new Set<string>();
  const diskAssetRefMap = new Map<string, { path: string; assetHash: string; mime?: string }>();
  const registerAssetUse = (canonicalPath: string): string | null => {
    const outPath = toOutputMediaPath(canonicalPath);
    if (canonicalPath in input.assets) {
      referencedAssets.add(canonicalPath);
      return outPath;
    }
    if (input.allowDiskAssets) {
      referencedAssets.add(canonicalPath);
      if (!diskAssetRefMap.has(outPath)) {
        diskAssetRefMap.set(outPath, {
          path: outPath,
          assetHash: canonicalPath.replace(/^assets\//, "")
        });
      }
      return outPath;
    }
    warnings.push(`Missing referenced asset: ${canonicalPath}`);
    return null;
  };

  const eligibleProjects = sortWorkspaceProjects(
    input.projects.filter((p) => input.includeDrafts || p.config.publishStatus === "published"),
    input.siteConfig.projectOrder
  );

  const usedProjectSlugs = new Set<string>(["assets"]);
  const compiledProjects: CompiledSiteProject[] = [];
  const searchEntries: SiteSearchEntry[] = [];

  for (const project of eligibleProjects) {
    const projectSlug = uniqueSlug(project.slug || project.config.title, usedProjectSlugs, "tutorial");
    const pageSlugsOnDisk = Object.keys(project.pages);
    const reconciled = reconcileProjectSections(project.config, pageSlugsOnDisk);
    for (const w of reconciled.warnings) {
      warnings.push(`[${projectSlug}] ${w}`);
    }

    const usedSectionSlugs = new Set<string>();
    const usedPageSlugs = new Set<string>(["index"]);
    const compiledSections: CompiledSiteSection[] = [];
    const pageSlugToPath = new Map<string, string>();

    for (const sec of reconciled.sections) {
      const sectionSlug = uniqueSlug(sec.id || sec.title, usedSectionSlugs, "section");
      const compiledPages: CompiledSitePage[] = [];

      for (const fileSlug of sec.pages) {
        const rawMdx = project.pages[fileSlug];
        if (rawMdx === undefined) continue;

        const splitFm = splitMdxFrontmatter(rawMdx);
        const earlyFrontmatter = splitFm.frontmatterRaw !== null
          ? parseMdxFrontmatter(splitFm.frontmatterRaw)
          : {};
        if (!input.includeDrafts && earlyFrontmatter.draft === true) {
          continue;
        }

        const requestedSlug = earlyFrontmatter.slug || fileSlug;
        const finalSlug = uniqueSlug(requestedSlug, usedPageSlugs, "page");
        const finalPath = `${projectSlug}/${finalSlug}.html`;

        const resolveAsset = (src: string): string => {
          const canonical = resolveWorkspaceAssetPath(src);
          if (canonical) {
            const outputPath = registerAssetUse(canonical);
            if (outputPath) return relativeHref(finalPath, outputPath);
          }
          return src;
        };

        const resolveWidget = (widgetPath: string): InteractiveData | undefined => {
          const found = project.widgets[widgetPath];
          if (!found) {
            warnings.push(`[${projectSlug}/${fileSlug}.mdx] Missing widget: ${widgetPath}`);
          }
          return found;
        };

        const rendered = renderMdxPageToHtml(rawMdx, {
          fileSlug,
          resolveAsset,
          resolveWidget
        });

        if (rendered.parsed.mdxSyntaxError) {
          warnings.push(
            `[${projectSlug}/${fileSlug}.mdx] MDX syntax fallback: ${rendered.parsed.mdxSyntaxError.message}`
          );
        }

        const pageTitle = rendered.parsed.title;
        const pageSummary = rendered.parsed.frontmatter.summary;
        const pageTags = Array.from(new Set([
          ...(project.config.tags || []),
          ...(rendered.parsed.frontmatter.tags || [])
        ].map((t) => t.trim()).filter(Boolean)));

        const compiledPage: CompiledSitePage = {
          id: fileSlug,
          projectId: projectSlug,
          projectTitle: project.config.title,
          projectSlug,
          sectionId: sec.id,
          sectionTitle: sec.title,
          sectionSlug,
          title: pageTitle,
          summary: pageSummary,
          slug: finalSlug,
          path: finalPath,
          html: rendered.html,
          headings: rendered.headings,
          plainText: rendered.plainText,
          readingMinutes: rendered.readingMinutes,
          wordCount: rendered.wordCount,
          hasInteractive: rendered.hasInteractive,
          sourceAttribution: collectSourceAttribution(rendered.parsed.frontmatter.sources, input.sources)
        };
        compiledPages.push(compiledPage);
        pageSlugToPath.set(fileSlug, finalPath);
        pageSlugToPath.set(finalSlug, finalPath);

        searchEntries.push({
          id: `${projectSlug}:${fileSlug}`,
          title: pageTitle,
          projectTitle: project.config.title,
          projectSlug,
          sectionTitle: sec.title,
          href: finalPath,
          excerpt: (pageSummary || rendered.plainText).slice(0, 220),
          text: [pageSummary, rendered.plainText].filter(Boolean).join(" "),
          headings: rendered.headings,
          tags: pageTags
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

    let logoPath: string | undefined;
    if (project.config.logo) {
      const canonicalLogo = resolveWorkspaceAssetPath(project.config.logo);
      if (canonicalLogo) {
        logoPath = registerAssetUse(canonicalLogo) || undefined;
      }
    }

    const entryPath = (project.config.entryPage && pageSlugToPath.get(project.config.entryPage))
      || allPages[0]?.path;

    compiledProjects.push({
      id: projectSlug,
      title: project.config.title,
      description: project.config.description,
      logoPath,
      slug: projectSlug,
      tags: (project.config.tags || []).map((t) => t.trim()).filter(Boolean),
      updatedAt: project.config.updatedAt || project.config.createdAt || publishedAt,
      indexPath: `${projectSlug}/index.html`,
      firstPagePath: entryPath,
      pageCount: allPages.length,
      sections: compiledSections
    });
  }

  const files: ExportBundleFile[] = [];

  // 1. Portal Home & 404 (always portal mode per Refolio convention)
  files.push(
    {
      path: "index.html",
      mime: "text/html;charset=utf-8",
      content: renderHomeHtml(config, compiledProjects, templates.home)
    },
    {
      path: "404.html",
      mime: "text/html;charset=utf-8",
      content: render404Html(config)
    }
  );

  // 2. Project index & MDX pages
  for (const project of compiledProjects) {
    files.push({
      path: project.indexPath,
      mime: "text/html;charset=utf-8",
      content: renderProjectIndexHtml(config, project, templates.project)
    });

    const flatPages = project.sections.flatMap((s) => s.pages);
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

  // 4. Static CSS & zero-CDN reader runtime JS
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

  if (themePack) {
    files.push({
      path: "assets/theme.css",
      mime: "text/css;charset=utf-8",
      content: buildSiteThemeCss(undefined, themePack)
    });
    for (const role of ["logo", "cover"] as const) {
      const image = themePack[role];
      if (!image) continue;
      files.push({
        path: getThemeImagePath(role, image),
        mime: image.mime,
        content: getThemeImageBytes(image)
      });
    }
  }

  // 5. Deduplicated global media assets actually referenced by compiled pages/projects
  let mediaCount = 0;
  for (const canonical of referencedAssets) {
    const entry = input.assets[canonical];
    if (!entry) continue;
    files.push({
      path: toOutputMediaPath(canonical),
      mime: entry.mime,
      content: entry.content
    });
    mediaCount += 1;
  }

  const diskAssetRefs = Array.from(diskAssetRefMap.values());
  const totalPages = compiledProjects.reduce((sum, p) => sum + p.pageCount, 0);

  return {
    files,
    diskAssetRefs,
    manifest,
    stats: {
      projectCount: compiledProjects.length,
      pageCount: totalPages,
      assetCount: mediaCount + diskAssetRefs.length,
      fileCount: files.length + diskAssetRefs.length
    },
    warnings,
    referencedAssets: Array.from(referencedAssets)
  };
}
