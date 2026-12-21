import type { SiteConfig } from "@core/contracts";
import { escapeHtml, escapeXml, joinPublicUrl, relativeHref } from "./slug";
import type { CompiledSitePage, CompiledSiteProject } from "./types";
import type { CompiledSiteTemplate } from "./page-layout";
import { getSelectedSiteTheme, getThemeImagePath } from "./theme";

const FOUC_SCHEME_SCRIPT = `<script>try{var s=localStorage.getItem("refolio-site-color-scheme");if(s==="light"||s==="dark")document.querySelector('meta[name="color-scheme"]').content=s;}catch(e){}</script>`;

const ICON_SEARCH = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>`;
const ICON_SUN = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`;
const ICON_MOON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`;
const ICON_MENU = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="18" y2="18"/></svg>`;
const ICON_CLOSE = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`;
const ICON_CHEVRON_DOWN = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>`;

function formatShortDate(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function rootPrefixForPath(filePath: string): string {
  const depth = filePath.replace(/^\/+/, "").split("/").length - 1;
  return depth <= 0 ? "./" : "../".repeat(depth);
}

function renderProjectMark(project: CompiledSiteProject, fromPath: string): string {
  if (project.logoPath) {
    return `<img class="site-project-logo" src="${escapeHtml(relativeHref(fromPath, project.logoPath))}" alt="" width="40" height="40">`;
  }
  const initial = Array.from(project.title.trim())[0]?.toUpperCase() || "R";
  return `<span class="site-project-logo site-project-initial" aria-hidden="true">${escapeHtml(initial)}</span>`;
}

type SiteNavDrawer = {
  id: "site-nav-drawer";
  kind: "nav";
  label: string;
  title: string;
  titleHref: string;
  isTitleCurrent?: boolean;
  content: string;
};
type SiteOutlineDrawer = {
  id: "site-outline-drawer";
  kind: "outline";
  label: string;
  currentLabel: string;
  content: string;
};
type SiteDrawer = SiteNavDrawer | SiteOutlineDrawer;

function renderThemeImage(config: SiteConfig, fromPath: string, role: "logo" | "cover"): string {
  const image = getSelectedSiteTheme(config)?.[role];
  if (!image) return "";
  const path = relativeHref(fromPath, getThemeImagePath(role, image));
  return `<img class="site-theme-${role}" src="${escapeHtml(path)}" alt="">`;
}

function renderSiteHeader(config: SiteConfig, fromPath: string, drawers: SiteDrawer[]): string {
  const homeHref = relativeHref(fromPath, "index.html");
  const brandLetter = (config.title.trim()[0] || "R").toUpperCase();
  const navDrawer = drawers.find((drawer): drawer is SiteNavDrawer => drawer.kind === "nav");
  const outlineDrawer = drawers.find((drawer): drawer is SiteOutlineDrawer => drawer.kind === "outline");
  const navLinks = (config.navLinks || [])
    .filter((link) => link.label.trim() && link.href.trim())
    .map((link) => {
      const external = /^https?:\/\//i.test(link.href);
      return `<a href="${escapeHtml(link.href)}"${external ? ' target="_blank" rel="noopener noreferrer"' : ""}>${escapeHtml(link.label)}</a>`;
    })
    .join("");

  return [
    `<header class="site-header">`,
    `  <div class="site-header-inner">`,
    `    <div class="site-brand-wrap">`,
    navDrawer
      ? `      <button type="button" class="site-icon-btn site-nav-trigger" data-site-drawer-open aria-haspopup="dialog" aria-expanded="false" aria-controls="${navDrawer.id}" aria-label="${escapeHtml(navDrawer.label)}">${ICON_MENU}</button>`
      : "",
    `      <a class="site-brand" href="${homeHref}">`,
    renderThemeImage(config, fromPath, "logo") || `        <span class="site-brand-mark" aria-hidden="true">${escapeHtml(brandLetter)}</span>`,
    `        <span>${escapeHtml(config.title)}</span>`,
    `      </a>`,
    `    </div>`,
    `    <div class="site-header-actions">`,
    navLinks ? `      <nav class="site-nav-links" aria-label="主导航">${navLinks}</nav>` : "",
    `      <button type="button" class="site-search-trigger" data-site-search-open aria-label="搜索全站内容">`,
    `        ${ICON_SEARCH}`,
    `        <span>搜索</span>`,
    `        <kbd class="site-search-kbd">⌘K</kbd>`,
    `      </button>`,
    `      <button type="button" class="site-icon-btn" data-site-theme-toggle aria-label="切换亮暗主题">`,
    `        <span class="site-theme-icon-light">${ICON_SUN}<span class="sr-only">切换到浅色模式</span></span>`,
    `        <span class="site-theme-icon-dark">${ICON_MOON}<span class="sr-only">切换到深色模式</span></span>`,
    `      </button>`,
    `    </div>`,
    `  </div>`,
    outlineDrawer ? [
      `  <nav class="site-reader-actions" aria-label="阅读导航">`,
      `    <button type="button" class="site-outline-trigger" data-site-drawer-open aria-haspopup="dialog" aria-expanded="false" aria-controls="${outlineDrawer.id}">`,
      `      <span class="site-outline-current-wrap">`,
      `        <span class="site-outline-dot" aria-hidden="true"></span>`,
      `        <span class="site-outline-current" data-site-outline-current>${escapeHtml(outlineDrawer.currentLabel)}</span>`,
      `      </span>`,
      `      <span class="site-outline-action">`,
      `        <span>${escapeHtml(outlineDrawer.label)}</span>`,
      `        ${ICON_CHEVRON_DOWN}`,
      `      </span>`,
      `    </button>`,
      `  </nav>`
    ].join("\n") : "",
    `</header>`
  ].filter(Boolean).join("\n");
}

function renderSharedDialogs(drawers: SiteDrawer[]): string {
  return [
    `<dialog id="site-search-dialog" class="site-dialog site-search-dialog" closedby="any" aria-labelledby="site-search-title">`,
    `  <div class="site-search-box">`,
    `    <span id="site-search-title" class="sr-only">搜索站点教程</span>`,
    `    ${ICON_SEARCH}`,
    `    <input type="search" class="site-search-input" data-search-input aria-label="全站搜索" aria-controls="site-search-results" placeholder="搜索标题、章节、正文…" autocomplete="off" autofocus>`,
    `    <button type="button" class="site-copy-btn" data-dialog-close aria-label="关闭搜索">Esc</button>`,
    `  </div>`,
    `  <div id="site-search-results" class="site-search-results" data-search-results role="listbox" aria-label="搜索结果"></div>`,
    `</dialog>`,
    `<dialog id="site-lightbox-dialog" class="site-dialog site-lightbox-dialog" closedby="any" aria-labelledby="site-lightbox-caption">`,
    `  <div class="site-lightbox-inner">`,
    `    <div class="site-lightbox-bar">`,
    `      <span id="site-lightbox-caption" data-lightbox-caption-text></span>`,
    `      <button type="button" class="site-copy-btn" data-dialog-close aria-label="关闭预览">关闭</button>`,
    `    </div>`,
    `    <img class="site-lightbox-img" data-lightbox-img src="" alt="">`,
    `  </div>`,
    `</dialog>`,
    ...drawers.map((drawer) => {
      if (drawer.kind === "nav") {
        return [
          `<dialog id="${drawer.id}" class="site-dialog site-drawer-dialog" data-site-drawer="left" aria-labelledby="${drawer.id}-title">`,
          `  <div class="site-drawer-scroller" data-drawer-scroller>`,
          `    <div class="site-drawer-panel" data-drawer-panel>`,
          `      <div class="site-drawer-head">`,
          `        <a id="${drawer.id}-title" class="site-drawer-project-title" href="${escapeHtml(drawer.titleHref)}"${drawer.isTitleCurrent ? ' aria-current="page"' : ""}>${escapeHtml(drawer.title)}</a>`,
          `        <button type="button" class="site-drawer-close" data-dialog-close aria-label="关闭目录" autofocus>${ICON_CLOSE}</button>`,
          `      </div>`,
          `      <div class="site-drawer-body">`,
          drawer.content,
          `      </div>`,
          `    </div>`,
          `  </div>`,
          `</dialog>`
        ].join("\n");
      }
      return [
        `<dialog id="${drawer.id}" class="site-dialog site-sheet-dialog" data-site-drawer="bottom" aria-labelledby="${drawer.id}-title">`,
        `  <div class="site-sheet-panel" data-drawer-panel>`,
        `    <div class="site-sheet-handle" data-sheet-drag aria-hidden="true"><span></span></div>`,
        `    <div class="site-drawer-head site-sheet-head" data-sheet-drag>`,
        `      <span id="${drawer.id}-title">${escapeHtml(drawer.label)}</span>`,
        `      <button type="button" class="site-drawer-close" data-dialog-close aria-label="关闭大纲" autofocus>${ICON_CLOSE}</button>`,
        `    </div>`,
        `    <div class="site-sheet-body">`,
        drawer.content,
        `    </div>`,
        `  </div>`,
        `</dialog>`
      ].join("\n");
    })
  ].filter(Boolean).join("\n");
}

function renderHtmlDocument(params: {
  title: string;
  description: string;
  fromPath: string;
  config: SiteConfig;
  body: string;
  drawers?: SiteDrawer[];
}): string {
  const prefix = rootPrefixForPath(params.fromPath);
  const cssHref = relativeHref(params.fromPath, "assets/site.css");
  const searchIndexJsHref = relativeHref(params.fromPath, "assets/search-index.js");
  const runtimeHref = relativeHref(params.fromPath, "assets/site-runtime.js");
  const canonicalUrl = params.config.siteUrl
    ? joinPublicUrl(params.config.siteUrl, params.config.basePath, params.fromPath === "index.html" ? "" : params.fromPath)
    : "";

  return [
    "<!doctype html>",
    `<html lang="zh-CN" data-site-theme="${escapeHtml(params.config.theme || "minimal")}" data-root-prefix="${escapeHtml(prefix)}">`,
    "<head>",
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">',
    '  <meta name="color-scheme" content="light dark">',
    `  ${FOUC_SCHEME_SCRIPT}`,
    `  <title>${escapeHtml(params.title)}</title>`,
    `  <meta name="description" content="${escapeHtml(params.description)}">`,
    `  <meta property="og:title" content="${escapeHtml(params.title)}">`,
    `  <meta property="og:description" content="${escapeHtml(params.description)}">`,
    `  <meta property="og:type" content="article">`,
    canonicalUrl ? `  <link rel="canonical" href="${escapeHtml(canonicalUrl)}">` : "",
    `  <link rel="stylesheet" href="${cssHref}">`,
    getSelectedSiteTheme(params.config)
      ? `  <link rel="stylesheet" href="${relativeHref(params.fromPath, "assets/theme.css")}">` : "",
    "</head>",
    "<body>",
    renderSiteHeader(params.config, params.fromPath, params.drawers || []),
    params.body,
    params.config.footerText?.trim()
      ? `<footer class="site-footer">${escapeHtml(params.config.footerText)}</footer>`
      : "",
    renderSharedDialogs(params.drawers || []),
    `<script src="${searchIndexJsHref}" defer></script>`,
    `<script src="${runtimeHref}" defer></script>`,
    "</body>",
    "</html>"
  ].filter(Boolean).join("\n");
}

function renderProjectOutlineSections(project: CompiledSiteProject, fromPath: string): string {
  return [
    `<div class="site-outline-sections">`,
    ...project.sections.map((sec) => [
      `  <section class="site-outline-section" id="chapter-${escapeHtml(sec.slug)}">`,
      `    <h2>${escapeHtml(sec.title)}</h2>`,
      `    <ul class="site-outline-list">`,
      ...sec.pages.map((page) =>
        `      <li><a href="${relativeHref(fromPath, page.path)}"><span>${escapeHtml(page.title)}</span><span class="site-outline-meta">${page.readingMinutes} 分钟</span></a></li>`
      ),
      `    </ul>`,
      `  </section>`
    ].join("\n")),
    `</div>`
  ].join("\n");
}

function renderProjectOverviewNav(fromPath: string): string {
  return [
    `<nav class="site-project-nav site-course-nav" aria-label="当前项目">`,
    `  <a class="site-course-back" href="${relativeHref(fromPath, "index.html")}">← 全部项目</a>`,
    `</nav>`
  ].join("\n");
}

function renderCourseHomeBody(
  project: CompiledSiteProject,
  fromPath: string,
  template?: CompiledSiteTemplate
): string {
  const description = project.description || "";
  const totalReadingMinutes = project.sections.reduce(
    (sum, sec) => sum + sec.pages.reduce((inner, page) => inner + page.readingMinutes, 0),
    0
  );
  const navigation = renderProjectOverviewNav(fromPath);
  const heading = [
    `<section class="site-hero">`,
    `  <div class="site-project-heading">${renderProjectMark(project, fromPath)}<h1>${escapeHtml(project.title)}</h1></div>`,
    description ? `  <p class="site-hero-desc">${escapeHtml(description)}</p>` : "",
    `  <div class="site-course-stats">`,
    `    <span>${project.sections.length} 章</span>`,
    `    <span aria-hidden="true">·</span>`,
    `    <span>${project.pageCount} 篇</span>`,
    `    <span aria-hidden="true">·</span>`,
    `    <span>约 ${totalReadingMinutes} 分钟</span>`,
    `  </div>`,
    project.tags.length ? `  <div class="site-card-tags">${project.tags.map((tag) => `<span class="site-mini-tag">${escapeHtml(tag)}</span>`).join("")}</div>` : "",
    project.firstPagePath ? `  <a class="site-project-cta" href="${relativeHref(fromPath, project.firstPagePath)}">开始阅读</a>` : "",
    `</section>`
  ].filter(Boolean).join("\n");
  const content = renderProjectOutlineSections(project, fromPath);

  return template ? template({ navigation, heading, content }) : [
    `<main class="site-home-main site-course-home">`,
    `  <div class="site-course-main">`,
    navigation,
    heading,
    content,
    `  </div>`,
    `</main>`
  ].join("\n");
}

export function renderHomeHtml(
  config: SiteConfig,
  projects: CompiledSiteProject[],
  template?: CompiledSiteTemplate
): string {
  const fromPath = "index.html";

  const allTags = Array.from(new Set(projects.flatMap((p) => p.tags))).sort((a, b) => a.localeCompare(b, "zh-CN"));
  const tagBar = allTags.length > 0
    ? [
        `<div class="site-tag-bar" role="group" aria-label="按标签筛选教程">`,
        `  <button type="button" class="site-tag-pill" data-site-tag-filter="" aria-pressed="true">全部 (${projects.length})</button>`,
        ...allTags.map((tag) =>
          `  <button type="button" class="site-tag-pill" data-site-tag-filter="${escapeHtml(tag)}" aria-pressed="false">${escapeHtml(tag)}</button>`
        ),
        `</div>`
      ].join("\n")
    : "";

  const cards = projects.length > 0
    ? projects.map((project) => {
        const href = relativeHref(fromPath, project.firstPagePath || project.indexPath);
        const tagsHtml = project.tags.length > 0
          ? `<div class="site-card-tags">${project.tags.map((t) => `<span class="site-mini-tag">${escapeHtml(t)}</span>`).join("")}</div>`
          : "";
        return [
          `<a class="site-project-card" href="${href}" data-site-project-tags="${escapeHtml(JSON.stringify(project.tags))}">`,
          `  <div class="site-project-card-main">`,
          `    <div class="site-project-heading">${renderProjectMark(project, fromPath)}<h2>${escapeHtml(project.title)}</h2></div>`,
          project.description ? `    <p>${escapeHtml(project.description)}</p>` : "",
          tagsHtml,
          `  </div>`,
          `  <div class="site-project-meta">`,
          `    <span>${project.sections.length} 章 ${project.pageCount} 篇</span>`,
          `    <span>更新于 ${escapeHtml(formatShortDate(project.updatedAt))}</span>`,
          `  </div>`,
          `</a>`
        ].filter(Boolean).join("\n");
      }).join("\n")
    : `<div class="site-outline-section"><p>暂无已发布的教程项目。请在 Refolio Studio 中将项目设为「已发布」后重新编译。</p></div>`;

  const heading = [
    `<section class="site-hero">`,
    renderThemeImage(config, fromPath, "cover"),
    `  <h1>${escapeHtml(config.title)}</h1>`,
    config.description ? `  <p class="site-hero-desc">${escapeHtml(config.description)}</p>` : "",
    `</section>`
  ].filter(Boolean).join("\n");
  const content = `<section class="site-project-grid" aria-label="教程项目列表">\n${cards}\n</section>`;
  const body = template ? template({ heading, navigation: tagBar, content }) : [
    `<main class="site-home-main">`,
    heading,
    tagBar,
    content,
    `</main>`
  ].filter(Boolean).join("\n");

  return renderHtmlDocument({
    title: config.title,
    description: config.description || config.title,
    fromPath,
    config,
    body
  });
}

export function renderProjectIndexHtml(
  config: SiteConfig,
  project: CompiledSiteProject,
  template?: CompiledSiteTemplate
): string {
  const fromPath = project.indexPath;
  return renderHtmlDocument({
    title: `${project.title} · ${config.title}`,
    description: project.description || `${project.title} 教程目录`,
    fromPath,
    config,
    body: renderCourseHomeBody(project, fromPath, template)
  });
}

function renderProjectNavGroups(project: CompiledSiteProject, fromPath: string): string {
  const onProjectIndex = fromPath === project.indexPath;
  return project.sections.map((section, index) => [
    `<details class="site-sidebar-group"${section.pages.some((page) => page.path === fromPath) || (onProjectIndex && index === 0) ? " open" : ""}>`,
    `  <summary class="site-sidebar-group-title">${escapeHtml(section.title)}</summary>`,
    `  <ul class="site-sidebar-links">`,
    ...section.pages.map((page) =>
      `    <li><a class="site-sidebar-link" href="${relativeHref(fromPath, page.path)}"${page.path === fromPath ? ' aria-current="page"' : ""}>${escapeHtml(page.title)}</a></li>`
    ),
    `  </ul>`,
    `</details>`
  ].join("\n")).join("\n");
}

function renderProjectNav(project: CompiledSiteProject, fromPath: string, includeTitle = true): string {
  const onProjectIndex = fromPath === project.indexPath;
  const groups = renderProjectNavGroups(project, fromPath);

  return [
    `<nav class="site-project-nav" aria-label="当前项目">`,
    includeTitle
      ? `  <a class="site-sidebar-project" href="${relativeHref(fromPath, project.indexPath)}"${onProjectIndex ? ' aria-current="page"' : ""}>${escapeHtml(project.title)}</a>`
      : "",
    groups,
    `</nav>`
  ].filter(Boolean).join("\n");
}

function renderProjectSidebar(projectNav: string): string {
  return `<aside class="site-sidebar" aria-label="项目目录">\n${projectNav}\n</aside>`;
}

export function renderPageHtml(params: {
  config: SiteConfig;
  project: CompiledSiteProject;
  page: CompiledSitePage;
  prevPage?: CompiledSitePage;
  nextPage?: CompiledSitePage;
  template?: CompiledSiteTemplate;
}): string {
  const { config, project, page, prevPage, nextPage } = params;
  const fromPath = page.path;
  const sidebarInner = renderProjectNav(project, fromPath, true);
  const drawerNavInner = renderProjectNav(project, fromPath, false);

  const tocNav = [
    `<nav class="site-toc-nav" aria-label="本篇大纲">`,
    ...page.headings.map((h) =>
      `  <a class="site-toc-link${h.level === 3 ? " is-h3" : ""}" href="#${escapeHtml(h.id)}">${escapeHtml(h.text)}</a>`
    ),
    `</nav>`
  ].join("\n");
  const tocHtml = page.headings.length
    ? `<aside class="site-toc" aria-label="本篇大纲"><div class="site-toc-title">本篇大纲</div>${tocNav}</aside>`
    : "";
  const drawers: SiteDrawer[] = [{
    id: "site-nav-drawer",
    kind: "nav",
    label: "项目目录",
    title: project.title,
    titleHref: relativeHref(fromPath, project.indexPath),
    isTitleCurrent: fromPath === project.indexPath,
    content: drawerNavInner
  }];
  if (tocHtml) {
    drawers.push({
      id: "site-outline-drawer",
      kind: "outline",
      label: "本篇大纲",
      currentLabel: page.headings[0]?.text || page.title,
      content: tocNav
    });
  }

  const attributionHtml = config.showSourceAttribution && page.sourceAttribution?.length
    ? [
        `<div class="site-attribution">`,
        `  <span>内容整理自：</span>`,
        page.sourceAttribution.map((item) =>
          item.url
            ? `<a class="site-link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.title)}</a>`
            : `<span>${escapeHtml(item.title)}</span>`
        ).join(" · "),
        `</div>`
      ].join("\n")
    : "";

  const pagerHtml = prevPage || nextPage
    ? [
        `<nav class="site-pager" aria-label="上下篇导航">`,
        prevPage
          ? `<a class="site-pager-card" href="${relativeHref(fromPath, prevPage.path)}"><span class="site-pager-label">← 上一篇</span><span class="site-pager-title">${escapeHtml(prevPage.title)}</span></a>`
          : `<div></div>`,
        nextPage
          ? `<a class="site-pager-card site-pager-next" href="${relativeHref(fromPath, nextPage.path)}"><span class="site-pager-label">下一篇 →</span><span class="site-pager-title">${escapeHtml(nextPage.title)}</span></a>`
          : `<div></div>`,
        `</nav>`
      ].join("\n")
    : "";

  const course = renderProjectSidebar(sidebarInner);
  const breadcrumbs = "";
  const heading = [
    `<header class="site-article-header">`,
    `  <h1>${escapeHtml(page.title)}</h1>`,
    page.summary ? `  <p class="site-article-summary">${escapeHtml(page.summary)}</p>` : "",
    `  <div class="site-article-meta"><span>预计阅读 ${page.readingMinutes} 分钟</span></div>`,
    `</header>`
  ].filter(Boolean).join("\n");
  const content = `<div class="site-prose">\n${page.html}\n</div>`;
  const body = params.template
    ? params.template({ course, breadcrumbs, heading, content, attribution: attributionHtml, pager: pagerHtml, outline: tocHtml })
    : [
      `<div class="site-reader-shell${tocHtml ? " has-outline" : ""}">`,
      course,
      `  <main class="site-article-wrap">`,
      `    <article class="site-article">`,
      breadcrumbs,
      heading,
      content,
      attributionHtml,
      pagerHtml,
      `    </article>`,
      `  </main>`,
      tocHtml,
      `</div>`
    ].filter(Boolean).join("\n");

  return renderHtmlDocument({
    title: `${page.title} · ${project.title}`,
    description: page.summary || page.plainText.slice(0, 150) || page.title,
    fromPath,
    config,
    body,
    drawers
  });
}

export function render404Html(config: SiteConfig): string {
  const body = [
    `<main class="site-home-main">`,
    `  <section class="site-hero">`,
    `    <h1>404 · 页面未找到</h1>`,
    `    <p class="site-hero-desc">你访问的教程页面可能已移动或尚未发布。</p>`,
    `    <a class="site-project-cta" href="./index.html">返回首页</a>`,
    `  </section>`,
    `</main>`
  ].join("\n");

  return renderHtmlDocument({
    title: `404 · ${config.title}`,
    description: "页面未找到",
    fromPath: "404.html",
    config,
    body
  });
}

export function renderSitemapXml(
  config: SiteConfig,
  projects: CompiledSiteProject[],
  publishedAt: string
): string {
  const urls: Array<{ loc: string; lastmod: string }> = [
    { loc: joinPublicUrl(config.siteUrl, config.basePath, ""), lastmod: publishedAt }
  ];

  for (const project of projects) {
    urls.push({
      loc: joinPublicUrl(config.siteUrl, config.basePath, project.indexPath),
      lastmod: project.updatedAt || publishedAt
    });
    for (const sec of project.sections) {
      for (const page of sec.pages) {
        urls.push({
          loc: joinPublicUrl(config.siteUrl, config.basePath, page.path),
          lastmod: project.updatedAt || publishedAt
        });
      }
    }
  }

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`,
    ...urls.map((u) => `  <url><loc>${escapeXml(u.loc)}</loc><lastmod>${escapeXml(u.lastmod)}</lastmod></url>`),
    `</urlset>`
  ].join("\n") + "\n";
}

export function renderRssXml(
  config: SiteConfig,
  projects: CompiledSiteProject[],
  publishedAt: string
): string {
  const siteLink = joinPublicUrl(config.siteUrl, config.basePath, "");
  const items: Array<{ title: string; link: string; desc: string; date: string }> = [];

  for (const project of projects) {
    for (const sec of project.sections) {
      for (const page of sec.pages) {
        items.push({
          title: `${project.title} · ${page.title}`,
          link: joinPublicUrl(config.siteUrl, config.basePath, page.path),
          desc: page.summary || page.plainText.slice(0, 220),
          date: project.updatedAt || publishedAt
        });
      }
    }
  }

  const recent = items.slice(0, 50);
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<rss version="2.0">`,
    `  <channel>`,
    `    <title>${escapeXml(config.title)}</title>`,
    `    <link>${escapeXml(siteLink)}</link>`,
    `    <description>${escapeXml(config.description || config.title)}</description>`,
    `    <lastBuildDate>${new Date(publishedAt).toUTCString()}</lastBuildDate>`,
    ...recent.map((item) => [
      `    <item>`,
      `      <title>${escapeXml(item.title)}</title>`,
      `      <link>${escapeXml(item.link)}</link>`,
      `      <guid>${escapeXml(item.link)}</guid>`,
      `      <description>${escapeXml(item.desc)}</description>`,
      `      <pubDate>${new Date(item.date).toUTCString()}</pubDate>`,
      `    </item>`
    ].join("\n")),
    `  </channel>`,
    `</rss>`
  ].join("\n") + "\n";
}
