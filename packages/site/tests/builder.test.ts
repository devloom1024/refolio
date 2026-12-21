import { describe, expect, it } from "vitest";
import { DEFAULT_SITE_CONFIG, type SourceConversation, type StudioProject } from "@core/contracts";
import { buildStaticSite, compileSiteTemplate, parseSiteThemePack, relativeHref, SITE_TEMPLATE_STARTERS, slugify } from "../src";
import { findSiteSearchMatches } from "../src/search";
import type { SiteSearchEntry } from "../src/types";

const sampleHash = "a".repeat(64);

function makeSampleProject(overrides: Partial<StudioProject> = {}): StudioProject {
  return {
    schemaVersion: 3,
    id: "proj-physics",
    title: "初中物理互动教程",
    description: "用可视化组件与公式理解电学核心概念",
    slug: "physics-guide",
    publishStatus: "published",
    tags: ["物理", "互动课程"],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-15T08:00:00Z",
    sections: [
      {
        id: "sec-1",
        title: "第一章 电流与电路",
        pages: [
          {
            id: "page-1",
            title: "电流的形成",
            summary: "认识电荷定向移动与电流方向",
            included: true,
            blocks: [
              {
                id: "b-md",
                kind: "markdown",
                markdown: "## 核心定义\n\n电荷定向移动形成电流，公式为 $I = Q / t$。\n\n### 方向约定\n\n正电荷定向移动方向为电流方向。"
              },
              {
                id: "b-hidden",
                kind: "markdown",
                included: false,
                markdown: "这段隐藏内容不应出现在静态网页中"
              },
              {
                id: "b-code",
                kind: "code",
                language: "ts",
                filename: "ohm.ts",
                code: "export const current = (v: number, r: number) => v / r;"
              },
              {
                id: "b-formula",
                kind: "formula",
                latex: "I = \\frac{U}{R}",
                display: "block"
              },
              {
                id: "b-table",
                kind: "table",
                headers: ["物理量", "单位"],
                rows: [["电流 I", "安培 (A)"], ["电压 U", "伏特 (V)"]]
              },
              {
                id: "b-callout",
                kind: "callout",
                variant: "tip",
                title: "记忆技巧",
                markdown: "电流表必须**串联**在电路中。"
              },
              {
                id: "b-img",
                kind: "image",
                src: "assets/images/circuit.png",
                assetHash: sampleHash,
                alt: "基础电路图",
                caption: "闭合开关后灯泡发光"
              },
              {
                id: "b-svg",
                kind: "svg",
                title: "安全示意图",
                markup: '<svg viewBox="0 0 20 20"><script>alert(1)</script><circle cx="10" cy="10" r="8" onclick="evil()"/></svg>'
              },
              {
                id: "b-dil",
                kind: "dil-widget",
                title: "可调电阻实验台",
                interactive: {
                  kind: "dil",
                  code: "DIL.render(__dil.jsx('div', {}))",
                  fallbackMarkdown: "拖动滑块观察电流表读数变化"
                }
              }
            ]
          },
          {
            id: "page-2",
            title: "欧姆定律实验",
            included: true,
            blocks: [
              { id: "b-2", kind: "markdown", markdown: "## 控制变量法\n\n保持电阻不变测量电流与电压。" }
            ]
          },
          {
            id: "page-draft",
            title: "未完成草稿页",
            included: false,
            blocks: [
              { id: "b-3", kind: "markdown", markdown: "草稿内容" }
            ]
          }
        ]
      }
    ],
    ...overrides
  };
}

describe("packages/site 静态教程站编译器", () => {
  it("publishes project marks in single-project, index and portal pages using relocatable paths", () => {
    const logoHash = "d".repeat(64);
    const path = `assets/media/${logoHash}.png`;
    const project = makeSampleProject({ logo: { assetHash: logoHash, mime: "image/png" } });
    const config = { ...DEFAULT_SITE_CONFIG, basePath: "/docs/" };
    const single = buildStaticSite({ config, projects: [project], sources: {} });
    expect(single.diskAssetRefs).toContainEqual({ path, assetHash: logoHash, mime: "image/png" });
    expect(single.files.find((file) => file.path === "index.html")?.content).toContain(`src="./${path}"`);
    expect(single.files.find((file) => file.path === "physics-guide/index.html")?.content).toContain(`src="../${path}"`);

    const sibling = makeSampleProject({ id: "other", slug: "old-project", title: "旧项目" });
    const portal = buildStaticSite({ config, projects: [project, sibling], sources: {} });
    const home = portal.files.find((file) => file.path === "index.html")?.content;
    expect(home).toContain(`src="./${path}"`);
    expect(home).toContain('site-project-initial" aria-hidden="true">旧</span>');
  });

  it("applies a portable theme to all page types without changing reader URLs or the search index", () => {
    const project = makeSampleProject();
    const original = buildStaticSite({ config: DEFAULT_SITE_CONFIG, projects: [project], sources: {} });
    const image = {
      mime: "image/png",
      base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/uoAAAAAASUVORK5CYII="
    };
    const theme = parseSiteThemePack({
      version: 1, id: "field-notes", name: "实验笔记", preset: "editorial",
      tokens: { accentColor: "#6436c5", background: { light: "#fafaff", dark: "#11111a" }, contentWidth: 880 },
      css: ".site-hero h1 { letter-spacing: 0; }", logo: image, cover: image
    });
    const result = buildStaticSite({
      config: { ...DEFAULT_SITE_CONFIG, basePath: "/docs/", themeId: theme.id, customThemes: [theme] },
      projects: [project], sources: {}
    });
    const file = (path: string) => result.files.find((entry) => entry.path === path)?.content;
    const readingPath = result.manifest.projects[0]!.firstPagePath!;
    expect(result.manifest.theme).toBe("editorial");
    expect(result.manifest.themeId).toBe(theme.id);
    expect(result.manifest.projects[0]!.firstPagePath).toBe(original.manifest.projects[0]!.firstPagePath);
    expect(file("search-index.json")).toBe(original.files.find((entry) => entry.path === "search-index.json")?.content);
    expect(file("assets/theme.css")).toContain("--site-content-width: 880px");
    expect(file("assets/theme.css")).toContain("light-dark(#fafaff, #11111a)");
    expect(file("assets/theme.css")).toContain(theme.css);
    expect(file("assets/theme-logo.png")).toBeInstanceOf(Uint8Array);
    expect(file("assets/theme-cover.png")).toBeInstanceOf(Uint8Array);
    expect(file("index.html")).toContain('src="./assets/theme-cover.png"');
    expect(file(readingPath)).toContain('href="../../assets/theme.css"');
    expect(file(readingPath)).toContain('src="../../assets/theme-logo.png"');
    expect(file(readingPath)).not.toContain("theme-cover.png");
  });

  it("rejects malformed theme values before rendering theme CSS and assets", () => {
    const pack = { version: 1, id: "notes", name: "Notes", preset: "minimal" };
    expect(() => parseSiteThemePack({ ...pack, tokens: { fontFamily: "serif; }" } })).toThrow("字体");
    expect(() => parseSiteThemePack({ ...pack, logo: { mime: "image/png", base64: "PGh0bWw+" } })).toThrow("Logo");
    expect(() => parseSiteThemePack({ ...pack, version: 2 })).toThrow("版本");
  });

  it("renders each configured page template and keeps links, search and reader components", () => {
    const project = makeSampleProject();
    const sibling = makeSampleProject({ id: "another", slug: "second", title: "另一门课", tags: ["第二门"] });
    const inputs = { projects: [project, sibling], sources: {} };
    const original = buildStaticSite({ ...inputs, config: DEFAULT_SITE_CONFIG });
    const custom = parseSiteThemePack({
      version: 1, id: "custom", name: "自定义布局", preset: "minimal",
      templates: {
        home: '<main class="custom-home">{{heading}}<section class="custom-index">{{content}}{{navigation}}</section></main>',
        project: '<main class="custom-project"><header>{{navigation}}</header>{{heading}}{{content}}</main>',
        article: SITE_TEMPLATE_STARTERS.article.replace('<article class="site-article">', '<article class="site-article custom-reader">')
      }
    });
    const config = { ...DEFAULT_SITE_CONFIG, themeId: custom.id, customThemes: [custom] };
    const themed = buildStaticSite({ ...inputs, config });
    const file = (result: typeof themed, path: string) => String(result.files.find((entry) => entry.path === path)?.content);
    const readDoc = (result: typeof themed, path: string) => new DOMParser().parseFromString(file(result, path), "text/html");
    const path = themed.manifest.projects[0]!.firstPagePath!;
    const home = readDoc(themed, "index.html");
    expect(home.querySelector("main.custom-home .custom-index > .site-project-grid + .site-tag-bar")).not.toBeNull();
    expect(home.querySelector(".site-project-grid a")?.getAttribute("href")).toBe(relativeHref("index.html", path));
    const index = readDoc(themed, "physics-guide/index.html");
    expect(index.querySelector(".custom-project > header .site-project-nav")).not.toBeNull();
    expect(index.querySelector(".site-project-cta")?.getAttribute("href")).toBe(relativeHref("physics-guide/index.html", path));
    const article = readDoc(themed, path);
    expect(article.querySelectorAll("main")).toHaveLength(1);
    expect(article.querySelector(".custom-reader .site-prose [data-dil-island-id]")).not.toBeNull();
    expect(article.querySelector(".custom-reader .site-heading[id]")).not.toBeNull();
    expect(article.querySelector(".custom-reader .site-pager a")).not.toBeNull();
    expect(article.querySelector("#site-outline-drawer .site-toc-link")).not.toBeNull();
    expect(article.querySelector("#site-search-dialog")).not.toBeNull();
    expect(themed.manifest.projects.map((entry) => entry.firstPagePath)).toEqual(
      original.manifest.projects.map((entry) => entry.firstPagePath)
    );
    expect(file(themed, "search-index.json")).toBe(file(original, "search-index.json"));

    const single = buildStaticSite({ config, projects: [project], sources: {} });
    const singleHome = readDoc(single, "index.html");
    expect(singleHome.querySelectorAll(".custom-home .site-project-card")).toHaveLength(1);
    expect(singleHome.querySelector(".site-project-nav")).toBeNull();
    expect(singleHome.querySelector(".custom-project")).toBeNull();
    const singleArticle = readDoc(single, single.manifest.projects[0]!.firstPagePath!);
    expect(singleArticle.querySelector(".site-breadcrumbs")).toBeNull();
    expect(singleArticle.querySelector(".site-sidebar-home")).toBeNull();
    expect(singleArticle.querySelector(".site-sidebar-project")?.getAttribute("href")).toBe("../index.html");
    expect(singleArticle.querySelector(".site-brand")?.getAttribute("href")).toBe("../../index.html");
  });

  it("validates template fragments and escapes authored text and attributes", () => {
    const home = SITE_TEMPLATE_STARTERS.home;
    expect(() => compileSiteTemplate("home", home.replace("{{content}}", ""))).toThrow("缺少 {{content}}");
    expect(() => compileSiteTemplate("home", home.replace("{{content}}", "{{heading}}{{content}}"))).toThrow("只能出现一次");
    expect(() => compileSiteTemplate("home", home.replace("{{content}}", "<p>{{content}}</p>"))).toThrow("块级容器");
    expect(() => compileSiteTemplate("home", home.replace("{{content}}", "{{unknown}}"))).toThrow("不支持占位符");
    expect(() => compileSiteTemplate("home", home.replace("</main>", ""))).toThrow("闭合标签");
    expect(() => compileSiteTemplate("home", home.replace("</main>", "<script>console.log(1)</script></main>"))).toThrow("不支持 <script>");
    expect(() => compileSiteTemplate("home", home.replace("{{content}}", '<div onclick="console.log(1)">{{content}}</div>'))).toThrow("不支持 onclick 属性");
    expect(() => compileSiteTemplate("article", SITE_TEMPLATE_STARTERS.article.replace("  {{course}}", "").replace("{{heading}}", "{{heading}}{{course}}"))).toThrow("<main> 外");
    const render = compileSiteTemplate("home", home.replace("{{heading}}", '<p aria-label="a &quot; b">&lt;strong&gt;</p>{{heading}}'));
    expect(render({ heading: "<h1>Title</h1>" })).toContain('<p aria-label="a &quot; b">&lt;strong&gt;</p><h1>Title</h1>');
  });

  it("slugify 与 relativeHref 支持中英文路径和可重定位相对链接", () => {
    expect(slugify("Hello, World! 2026")).toBe("hello-world-2026");
    expect(slugify("第一章：电流与电路")).toBe("第一章-电流与电路");
    expect(relativeHref("physics-guide/sec-1/page-1.html", "assets/site.css")).toBe("../../assets/site.css");
    expect(relativeHref("physics-guide/sec-1/page-1.html", "index.html")).toBe("../../index.html");
  });

  it("单项目模式下首页直接展示教程目录，并正确预渲染全块级内容、DIL 岛屿、SVG 净化与媒体去重", () => {
    const project = makeSampleProject();
    const sources: Record<string, SourceConversation> = {
      "src-1": {
        id: "src-1",
        importedAt: "2026-01-01T00:00:00Z",
        document: {
          id: "src-1",
          title: "ChatGPT 物理备课",
          sourceUrl: "https://chatgpt.com/c/1",
          source: "api-json",
          messages: [],
          assets: [
            {
              id: "img-1",
              kind: "image",
              mime: "image/png",
              localPath: "assets/images/circuit.png",
              assetHash: sampleHash,
              status: "downloaded"
              // content omitted -> disk-backed Go blob ref
            }
          ],
          metadata: { messageCount: 0 }
        }
      }
    };

    const result = buildStaticSite({
      config: {
        ...DEFAULT_SITE_CONFIG,
        title: "Refolio 学院",
        description: "互动学习教程站",
        siteUrl: "https://docs.example.com",
        theme: "editorial",
        accentColor: "#2563eb"
      },
      projects: [project],
      sources,
      publishedAt: "2026-02-01T00:00:00Z"
    });

    expect(result.stats.projectCount).toBe(1);
    expect(result.stats.pageCount).toBe(2); // skipped included:false page
    expect(result.diskAssetRefs).toEqual([
      { path: `assets/media/${sampleHash}.png`, assetHash: sampleHash, mime: "image/png" }
    ]);

    const fileMap = new Map(result.files.map((f) => [f.path, String(f.content)]));
    expect(fileMap.has("index.html")).toBe(true);
    expect(fileMap.has("404.html")).toBe(true);
    expect(fileMap.has("sitemap.xml")).toBe(true);
    expect(fileMap.has("rss.xml")).toBe(true);
    expect(fileMap.has("search-index.json")).toBe(true);
    expect(fileMap.has("assets/search-index.js")).toBe(true);
    expect(fileMap.has("assets/site.css")).toBe(true);
    expect(fileMap.has("assets/site-runtime.js")).toBe(true);

    const homeHtml = fileMap.get("index.html")!;
    expect(homeHtml).toContain('data-site-theme="editorial"');
    expect(homeHtml).toContain("初中物理互动教程");
    const homeDoc = new DOMParser().parseFromString(homeHtml!, "text/html");
    const page1Path = "physics-guide/第一章-电流与电路/电流的形成.html";
    expect(homeDoc.querySelector(".site-project-card")?.getAttribute("href")).toBe(relativeHref("index.html", page1Path));
    const projectDoc = new DOMParser().parseFromString(fileMap.get("physics-guide/index.html")!, "text/html");
    expect(projectDoc.querySelector(".site-sidebar")).toBeNull();
    expect(projectDoc.querySelector(".site-course-back")?.getAttribute("href")).toBe("../index.html");
    expect(projectDoc.querySelector(".site-course-stats")?.textContent).toContain("1 章");
    expect(projectDoc.querySelector(".site-outline-section h2")?.textContent).toBe("第一章 电流与电路");
    expect(projectDoc.body.textContent).not.toContain("未完成草稿页");

    // Theme accent & DIL token bridge applied in CSS
    expect(fileMap.get("assets/site.css")).toContain("--site-accent: #2563eb");
    expect(fileMap.get("assets/site.css")).toContain("--dil-text: light-dark(#0d0d0d, #ededed);");
    expect(fileMap.get("assets/site.css")).toContain("--dil-card-bg: var(--site-surface);");

    // First tutorial page content checks
    const page1Html = fileMap.get(page1Path)!;
    expect(page1Html).toBeDefined();
    expect(page1Html).not.toContain("这段隐藏内容不应出现在静态网页中");
    expect(page1Html).toContain("核心定义");
    expect(page1Html).toContain("本篇大纲");
    expect(page1Html).toContain('aria-controls="site-nav-drawer"');
    expect(page1Html).toContain('aria-controls="site-outline-drawer"');
    expect(page1Html).toContain('<details class="site-sidebar-group" open>');
    expect(page1Html).toContain('class="site-toc-nav"');
    expect(page1Html).toContain('class="tok-keyword"');
    expect(page1Html).toContain("katex");
    expect(page1Html).toContain('<th scope="col">物理量</th>');
    expect(page1Html).toContain("site-callout-tip");
    expect(page1Html).toContain(`../../assets/media/${sampleHash}.png`);
    expect(page1Html).toContain('data-lightbox-src="../../assets/media/');
    expect(page1Html).toContain('class="site-block site-dil-embed"');
    expect(page1Html).not.toContain('class="site-dil-head"');
    expect(page1Html).not.toContain('class="site-dil-badge"');
    expect(page1Html).toContain('data-dil-island-id="b-dil"');
    expect(page1Html).toContain("拖动滑块观察电流表读数变化");
    // SVG sanitized
    expect(page1Html).not.toContain("<script>alert(1)</script>");
    expect(page1Html).not.toContain("onclick=");
    // Pager links to page 2
    expect(page1Html).toContain("下一篇");
    expect(page1Html).toContain("欧姆定律实验");

    // Search index
    const searchIndex = JSON.parse(fileMap.get("search-index.json")!) as SiteSearchEntry[];
    expect(searchIndex).toHaveLength(2);
    expect(searchIndex[0]!.headings).toContainEqual({ id: "核心定义", text: "核心定义", level: 2 });
    const pageDoc = new DOMParser().parseFromString(page1Html, "text/html");
    const outlineTitles = Array.from(projectDoc.querySelectorAll(".site-outline-list a span:first-child"), (span) => span.textContent);
    const sidebarTitles = Array.from(pageDoc.querySelectorAll(".site-sidebar .site-sidebar-link"), (a) => a.textContent);
    expect(sidebarTitles).toEqual(outlineTitles);
    expect(pageDoc.querySelector('.site-sidebar-link[aria-current="page"]')?.textContent).toBe("电流的形成");

    // Sitemap & RSS
    expect(fileMap.get("sitemap.xml")).toContain("https://docs.example.com/");
    expect(fileMap.get("rss.xml")).toContain("<rss version=\"2.0\">");
  });

  it("首页渲染项目入口与标签筛选栏", () => {
    const p1 = makeSampleProject({ id: "p1", title: "物理教程", slug: "physics", tags: ["物理", "基础"] });
    const p2 = makeSampleProject({ id: "p2", title: "TypeScript 指南", slug: "ts-guide", tags: ["编程", "基础"] });

    const result = buildStaticSite({
      config: { ...DEFAULT_SITE_CONFIG, title: "我的知识花园" },
      projects: [p1, p2],
      sources: {}
    });

    expect(result.stats.projectCount).toBe(2);

    const fileMap = new Map(result.files.map((f) => [f.path, String(f.content)]));
    const homeHtml = fileMap.get("index.html")!;
    expect(homeHtml).toContain('data-site-tag-filter="物理"');
    expect(homeHtml).toContain('data-site-tag-filter="编程"');
    expect(homeHtml).toContain("物理教程");
    expect(homeHtml).toContain("TypeScript 指南");
    expect(fileMap.has("physics/index.html")).toBe(true);
    expect(fileMap.has("ts-guide/index.html")).toBe(true);
  });

  it("resolves the configured reading entry and falls back when the page is unavailable", () => {
    const compile = (siteEntryPageId: string) => buildStaticSite({
      config: DEFAULT_SITE_CONFIG, projects: [makeSampleProject({ siteEntryPageId })], sources: {}
    });
    const selected = compile("page-2");
    const entry = selected.manifest.projects[0]!.firstPagePath!;
    expect(entry).toMatch(/欧姆定律实验\.html$/);
    const overview = selected.files.find((file) => file.path === "physics-guide/index.html")!;
    expect(overview.content).toContain(`href="${relativeHref(overview.path, entry)}">开始阅读`);
    const home = selected.files.find((file) => file.path === "index.html")!;
    expect(home.content).toContain(`href="${relativeHref("index.html", entry)}"`);
    for (const missing of ["page-draft", "deleted"]) {
      expect(compile(missing).manifest.projects[0]!.firstPagePath).toMatch(/电流的形成\.html$/);
    }
  });

  it("deduplicates leading page title heading and preserves hyphens in TOC headings", () => {
    const project = makeSampleProject();
    const page = project.sections[0]!.pages[0]!;
    page.title = "第 23 讲：并联电阻与分流";
    page.blocks = [
      {
        id: "b-lead",
        kind: "markdown",
        markdown: "# 第 23 讲：并联电阻与分流\n\n## 十一、ESP32-C3 电源分析\n\n正文说明。"
      }
    ];
    const result = buildStaticSite({ config: DEFAULT_SITE_CONFIG, projects: [project], sources: {} });
    const pagePath = result.manifest.projects[0]!.firstPagePath!;
    const pageHtml = String(result.files.find((entry) => entry.path === pagePath)?.content);
    const doc = new DOMParser().parseFromString(pageHtml, "text/html");
    const proseHeadings = Array.from(doc.querySelectorAll(".site-prose .site-heading"), (h) => h.textContent?.replace(/#$/, "").trim());
    expect(proseHeadings).toEqual(["十一、ESP32-C3 电源分析"]);
    const tocTexts = Array.from(doc.querySelectorAll(".site-toc .site-toc-link"), (a) => a.textContent);
    expect(tocTexts).toEqual(["十一、ESP32-C3 电源分析"]);
  });

  it("indexes full published text and links semantic DIL headings to stable fallback anchors", () => {
    const project = makeSampleProject();
    const page = project.sections[0]!.pages[0]!;
    page.blocks.push({
      id: "interactive-outline", kind: "dil-widget", title: page.title,
      interactive: {
        kind: "dil",
        fallbackMarkdown: `## ${page.title}\n\n# V\n\n## 12 mA\n\n${"正文内容。".repeat(90)}\n\n## 七、如何根据目标电压设计电阻？\n\n用分压公式估算阻值。\n\n### 选择标准阻值\n\n检查短路电流与功耗裕量。`
      }
    });
    const result = buildStaticSite({ config: DEFAULT_SITE_CONFIG, projects: [project], sources: {} });
    const file = (path: string) => String(result.files.find((entry) => entry.path === path)?.content);
    const index = JSON.parse(file("search-index.json")) as SiteSearchEntry[];
    const hits = findSiteSearchMatches("目标电压", index);
    expect(hits[0]?.heading).toBe("七、如何根据目标电压设计电阻？");
    const hash = decodeURIComponent(hits[0]!.href.split("#")[1]!);
    const doc = new DOMParser().parseFromString(file(index[0]!.href), "text/html");
    expect(doc.getElementById(hash)?.matches(".site-dil-fallback [data-site-outline-heading]")).toBe(true);
    expect(doc.querySelector(`#site-outline-drawer a[href="#${hash}"]`)).not.toBeNull();
    expect(index[0]!.headings.map((heading) => heading.text)).not.toContain(page.title);
    expect(index[0]!.headings.some((heading) => ["V", "12 mA"].includes(heading.text))).toBe(false);
    expect(findSiteSearchMatches("功耗裕量", index)[0]?.excerpt).toContain("功耗裕量");
    expect(findSiteSearchMatches("隐藏内容", index)).toEqual([]);
    expect(findSiteSearchMatches("草稿内容", index)).toEqual([]);
  });

  it("renders mobile header nav trigger, sticky outline context bar, swipeable left drawer, and bottom-sheet outline", () => {
    const project = makeSampleProject();
    project.sections[0]!.pages[1]!.blocks = [{ id: "b-plain", kind: "markdown", markdown: "只有一段正文，不含子标题。" }];
    const result = buildStaticSite({
      config: DEFAULT_SITE_CONFIG,
      projects: [project],
      sources: {}
    });
    const fileMap = new Map(result.files.map((f) => [f.path, String(f.content)]));
    const page1Html = fileMap.get("physics-guide/第一章-电流与电路/电流的形成.html")!;
    const page2Html = fileMap.get("physics-guide/第一章-电流与电路/欧姆定律实验.html")!;
    const css = fileMap.get("assets/site.css")!;

    expect(page1Html).toContain('viewport-fit=cover');

    const doc1 = new DOMParser().parseFromString(page1Html, "text/html");
    const navTrigger = doc1.querySelector('.site-header-inner .site-nav-trigger[aria-controls="site-nav-drawer"]');
    expect(navTrigger).not.toBeNull();
    expect(navTrigger?.getAttribute("aria-expanded")).toBe("false");

    const outlineTrigger = doc1.querySelector('.site-reader-actions .site-outline-trigger[aria-controls="site-outline-drawer"]');
    expect(outlineTrigger).not.toBeNull();
    expect(outlineTrigger?.querySelector("[data-site-outline-current]")?.textContent).toBe("核心定义");

    const navDrawer = doc1.querySelector('dialog#site-nav-drawer[data-site-drawer="left"]');
    expect(navDrawer?.querySelector("[data-drawer-scroller] [data-drawer-panel]")).not.toBeNull();
    expect(navDrawer?.querySelector(".site-drawer-project-title")?.textContent).toBe("初中物理互动教程");
    expect(navDrawer?.querySelector(".site-sidebar-project")).toBeNull();

    const outlineSheet = doc1.querySelector('dialog#site-outline-drawer[data-site-drawer="bottom"]');
    expect(outlineSheet?.querySelector(".site-sheet-handle")).not.toBeNull();
    expect(outlineSheet?.querySelector(".site-sheet-body .site-toc-nav")).not.toBeNull();

    // Page without headings omits the secondary sticky outline bar
    const doc2 = new DOMParser().parseFromString(page2Html, "text/html");
    expect(doc2.querySelector('.site-header-inner .site-nav-trigger[aria-controls="site-nav-drawer"]')).not.toBeNull();
    expect(doc2.querySelector(".site-reader-actions")).toBeNull();

    // CSS includes safe-area insets, scroll-snap drawer, and bottom-sheet transitions
    expect(css).toContain("--site-safe-top: env(safe-area-inset-top, 0px)");
    expect(css).toContain("scroll-snap-type: x mandatory");
    expect(css).toContain("@starting-style");
    expect(css).toContain("transition-behavior: allow-discrete");
  });
});
