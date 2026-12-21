# Refolio 总体架构升级方案：多源采集适配器与 Studio 双端（管理端 + 静态读者站）

## 1. 背景与目标

随着 Refolio 从“ChatGPT 单一导出工具”演进为“多源内容采集、结构化编排与教程发布工作台”，原有架构出现两处瓶颈：

1. **采集逻辑与 ChatGPT 强耦合**：URL 识别、后端 API 抓取、页面解析散落在 `packages/core/src/core/page.ts`、`parser.ts`、`plugin/entrypoints/content.ts`、`plugin/src/extension/page-session.ts` 等多处，难以平滑扩展通用网页剪藏、Claude Web、乃至非浏览器的本地数据源（如 Claude Code 会话日志）。
2. **缺少面向读者的公开访问端**：当前 Studio 只有内容管理与编辑工作台（管理端），导出产物虽然支持离线 HTML，但仅是简陋目录页 + 单页翻页，缺少现代教程/博客网站必需的三栏大纲导航、全站静态搜索、SEO 预渲染、多项目门户首页与一键部署能力。

本次架构升级确立三层清晰职责：

- **采集层（Multi-Source Ingestion）**：以统一的规范化素材契约和 Studio Ingest API 为核心。浏览器插件（`plugin/`）作为浏览器采集客户端，内部采用 **Adapter Registry（适配器注册表）**，当前仅启用 `chatgpt` 适配器；插件保留轻量单会话快捷导出（Markdown / HTML / 原始素材包）以方便随手收集资料，复杂编排与发布统一归口 Studio。未来 `claude-code` 等本地数据源通过独立 CLI/本地导入器写入同一套 Ingest API，不强塞进浏览器插件。
- **管理端（Studio Admin，`studio/frontend/`）**：面向创作者的素材库、大纲与块级编辑器、站点配置与发布控制台。
- **读者端（Static Site，`packages/site/` + Go 静态托管）**：面向最终读者的纯静态博客/教程网站，零后端依赖、零外部 CDN，既可直接部署到 Cloudflare Pages / Vercel / GitHub Pages / Nginx，也可由 Studio Go 服务端直接本地预览或远程公开托管。

---

## 2. 总体架构

```mermaid
flowchart LR
    subgraph Ingest["1. 采集层 (Multi-Source Ingestion)"]
        ChatGPT["chatgpt 适配器<br/>(当前唯一启用)"]
        FutureWeb["web / claude-web<br/>(未来浏览器扩展)"]
        Ext["浏览器插件 plugin/<br/>Adapter Registry + 快捷导出 + 推送"]
        FutureCLI["CLI / 本地导入器<br/>(未来: claude-code 等)"]
        ChatGPT --> Ext
        FutureWeb -.-> Ext
    end

    subgraph Shared["2. 共享核心与编译层 (packages/)"]
        Core["packages/core<br/>统一素材模型 / 适配器解析器 / 项目树 / DIL 运行时"]
        UI["packages/ui<br/>shadcn + Base UI (管理端/插件共用)"]
        Site["packages/site (新增)<br/>静态站编译器 + 博客/教程主题 + 读者运行时"]
    end

    subgraph Studio["3. Studio 双端体系 (studio/)"]
        GoServer["Go 后端 (studio/internal)<br/>SQLite + Blobs + Auth + 静态站落盘/托管"]
        AdminUI["管理端 (studio/frontend)<br/>素材库 / 块级编辑 / 站点配置 / 一键发布"]
        Published["静态站产物 (site-dist / published/)<br/>预渲染 HTML + 搜索索引 + 去重媒体 + DIL Islands"]
    end

    subgraph Delivery["4. 部署与访问"]
        StaticHost["任意静态托管<br/>Cloudflare Pages / Vercel / GitHub Pages / Nginx"]
        SelfHost["Go Server 静态托管<br/>本地 /site/ 预览 · 远程 / 公开读者站"]
    end

    Ext -- "POST /api/sources + PUT /api/assets" --> GoServer
    FutureCLI -. "同一套 Ingest API" .-> GoServer
    Core --> Ext
    Core --> AdminUI
    Core --> Site
    UI --> Ext
    UI --> AdminUI
    Site --> AdminUI

    AdminUI <--> GoServer
    AdminUI -- "编译产物清单 + assetRefs" --> GoServer
    GoServer -- "零拷贝原子写入 / ZIP 打包" --> Published
    Published --> StaticHost
    Published --> SelfHost
```

### Monorepo 工作区规划

| 工作区 | 职责 | 边界约束 |
| :--- | :--- | :--- |
| `packages/core` | 领域模型、多源适配器契约与纯解析器（`adapters/chatgpt`）、项目编排、Markdown/MDX/HTML 导出、DIL 运行时 | 禁止引入 `@base-ui/react` 或 `packages/ui` |
| `packages/ui` | 管理端与插件共用的 shadcn/Base UI 原语 | CLI 管理，不放业务逻辑 |
| `packages/site`（新增） | 静态教程/博客站编译器、预渲染模板、搜索索引生成器、轻量读者运行时（含 DIL Islands 水合） | 零 CDN 依赖，禁止引入 `packages/ui`，支持 `file://` 与 HTTP(S) |
| `plugin` | Chrome MV3 采集客户端（Adapter Registry、ChatGPT 适配器、快捷导出、Studio 推送） | 最小权限原则，当前仅默认声明 ChatGPT `host_permissions` |
| `studio/frontend` | Studio 管理端（编辑工作台 + 站点发布控制台） | 使用 `@ui/*` + `@core/*` + `@site/*` |
| `studio`（Go） | SQLite + Content-Addressed Blobs + Token/配对鉴权 + 静态站原子发布与双端路由托管 | 无 Node 运行时，渲染与编译在 TS 层完成 |

---

## 3. 阶段一：采集适配器解耦与数据模型泛化

### 3.1 素材数据模型泛化（向后兼容）
在 `packages/core/src/core/contracts.ts` 中为 `ConversationDocument` 增加来源元信息字段，同时导出泛化别名 `CapturedDocument` 与 `SourceProvider`：

- `provider?: SourceProvider`（`"chatgpt" | "web" | "claude-code" | "manual" | string`，缺省视为 `"chatgpt"`）
- `contentKind?: SourceContentKind`（`"conversation" | "article" | "session-log" | "note"`，缺省视为 `"conversation"`）
- `providerMeta?: Record<string, unknown>`（不同来源的扩展元信息）

Go SQLite（`studio/internal/db/db.go`）在 `sources` 表增量迁移增加 `provider TEXT NOT NULL DEFAULT 'chatgpt'` 列，并在 `UpsertSources` 时自动提取写入。

### 3.2 适配器分层
1. **核心纯解析层（`packages/core/src/adapters/`）**
   - `types.ts`：定义通用的 `AdapterPageMatch`、`SourceAdapterDescriptor` 等纯类型。
   - `chatgpt/index.ts`：归口 ChatGPT URL 识别与 Payload/DOM 解析导出；原有 `core/page.ts` 与 `core/parser.ts` 保持兼容导出，不破坏既有调用方与测试。
2. **浏览器插件采集层（`plugin/src/adapters/`）**
   - `types.ts`：定义 `BrowserCaptureAdapter` 接口：
     - `id: string`、`name: string`、`provider: SourceProvider`
     - `match(url: string): PageResult`
     - `readPage(document: Document, url: string, options): Promise<{ parsed: ParseResult; response: PageResponse }>`
     - `readPageSync(document: Document, url: string): { parsed: ParseResult; response: PageResponse }`
     - `fetchByUrl?(url: string, fetchImpl?: FetchLike): Promise<FetchByUrlResult>`
     - `observePage(document: Document, getUrl: () => string, publish: (snapshot: PageResponse) => void, fetchImpl?: FetchLike): () => void`
     - `clearCache(): void`
   - `chatgpt.ts`：封装 `chatgpt-api.ts` 与 ChatGPT 页面解析/监听实现。
   - `registry.ts`：维护注册表（当前仅注册 `chatgptAdapter`），提供 `resolveBrowserAdapter(url)`、`listBrowserAdapters()`、`getUnsupportedPageMessage()`。
   - `plugin/src/extension/page-session.ts` 改造为适配器无关的调度层，消息响应可携带 `provider` 标识，Side Panel 保留采集、预览、单会话快捷导出与推送 Studio 能力。

---

## 4. 阶段二：`packages/site` 静态站编译器与读者端

### 4.1 风格选型：Modern Docs + Digital Garden（不照搬传统 Hexo 主题）
- **为什么不照搬传统 Hexo 主题**：传统 Hexo 主题面向按时间倒序的孤立博客文章，视觉元素偏杂，不契合 Refolio 的 `Project → Section → Page` 体系化教程与 DIL 交互组件；但借鉴其「首页卡片聚合、标签筛选、RSS、配置化外观」优点。
- **核心设计风格**：对标 Fumadocs / VitePress / Astro Starlight，并延续 Studio 的极简中性灰白 + 极夜暗黑 Token。
  - 提供两套纯 CSS 变量外观预设：`minimal`（默认现代文档风）与 `editorial`（数字花园/纸感专栏风），外加可配置主强调色（`accentColor`）。
  - **多项目门户首页**：顶部导航（Logo / 外链 / `Cmd+K` 搜索 / 亮暗主题切换）+ 轻量 Hero + 标签筛选 + 教程卡片网格（标题、简介、章节/页数、标签、更新时间）。
  - **项目目录**：左侧项目导航连接全部项目、项目主页、章节和文章。可以在 Studio 设置「开始阅读」的目标，未设置或目标未参与发布时打开第一篇已发布文章。
  - **教程阅读页（三栏响应式）**：左侧沿用项目导航并标注当前篇，中间展示正文和上下篇，右侧大纲提取正文及互动组件文字版的语义标题。窄屏通过抽屉访问目录和大纲。

### 4.2 核心技术特性与功能分层
- **P0（本阶段落地）**：
  1. **全块级高保真预渲染 HTML**：编译期直接产出完整语义 HTML（Markdown、语法高亮代码块+复制、KaTeX 行内/块级公式、表格、Callout、图片与画廊、SVG），保障 SEO 与首屏秒开。
  2. **DIL Islands 局部水合**：静态 HTML 为每个 `dil-widget` 块输出占位容器与内联 JSON 数据，加载 `site-runtime.js` 后仅局部挂载交互组件，零 CDN 且兼容离线打开。
  3. **纯静态全站搜索（`Cmd/Ctrl+K`）**。按篇名、小节、正文检索已发布内容。小节链接带标题锚点，离线 ZIP 和草稿预览通过 `assets/search-index.js` 加载相同的索引。
  4. **亮/暗色主题切换**：跟随系统并支持手动切换，`<head>` 内联极短无闪烁初始化脚本。
  5. **原生 `<dialog>` 图片灯箱**：点击图片/画廊高清放大浏览。
  6. **静态部署友好**：生成 `404.html`、`sitemap.xml`、`rss.xml`，支持 `basePath` 配置与相对路径导航，所有媒体按 SHA-256 去重输出到 `assets/media/`。
- **P1（同阶段或紧随增强）**：标签筛选、`minimal`/`editorial` 主题预设与主色配置、预估阅读时间、标题锚点复制、可选来源脚注。
- **P2（后续按需）**：Giscus 静态评论、Umami/Plausible 统计插槽、直推 Git/Cloudflare Pages。

### 4.3 静态产物目录结构

```text
site-dist/
├─ index.html                    # 站点项目门户
├─ 404.html                      # 静态托管 404 页
├─ sitemap.xml                   # SEO 站点地图
├─ rss.xml                       # RSS 订阅源
├─ search-index.json             # 全站静态搜索索引
├─ assets/
│  ├─ site.css                   # 读者端主题 + KaTeX + DIL 样式
│  ├─ site-runtime.js            # 搜索 / TOC / 主题 / 灯箱 / DIL Islands 运行时
│  └─ media/<sha256>.<ext>       # 内容寻址去重后的媒体文件
└─ <project-slug>/
   ├─ index.html                 # 项目首页 / 目录
   └─ <section-slug>/
      └─ <page-slug>.html        # 独立教程页面
```

---

## 5. 阶段三：Studio 管理端发布流与 Go 双端托管

### 5.1 数据模型扩展
- `StudioProject` 新增可选发布字段：
  - `slug?: string`
  - `publishStatus?: "draft" | "published"`
  - `tags?: string[]`
  - `siteEntryPageId?: string`
- 新增 `SiteConfig`（持久化在 SQLite `meta` 表 `site_config` 键中）：
  - `title`, `description`, `basePath`, `siteUrl`, `theme` (`"minimal" | "editorial"`), `accentColor`, `footerText`, `navLinks`, `showSourceAttribution`。

### 5.2 Go 后端发布与双端路由隔离
1. **发布与配置 API（需鉴权）**：
   - `GET /api/site/config`、`PUT /api/site/config`：读取/保存站点配置。
   - `GET /api/site/status`：返回当前已发布站点的发布时间、文件数、访问路径。
   - `POST /api/site/publish`：接收管理端编译出的文本文件与 `assetRefs`，校验路径安全（防止目录穿越），结合 `dataDir/blobs/` 零拷贝写入临时目录后原子替换 `dataDir/published/`，返回访问入口与统计信息。
2. **双端路由策略（`studio/internal/server/server.go`）**：
   - **桌面端 / 本地模式（`desktop` / `local`）**：
     - `/` 保持为 Studio 管理端（不改变桌面端体验）。
     - `/site/` 直接静态托管 `dataDir/published/`，支持管理端一键预览。
   - **远程自托管模式（`remote` / Docker）**：
     - `/api/*` → 鉴权 API。
     - `/admin` 及 `/admin/*` → Studio 管理端 SPA（受 Token 鉴权保护）。
     - `/` 及其他路径 → 优先公开托管 `dataDir/published/`（**免鉴权读者端**）；当尚未发布任何站点时，展示引导页并提供 `/admin` 入口。

### 5.3 管理端发布体验（`studio/frontend`）
- 左侧项目栏支持直接标记项目为「已发布 / 草稿」、编辑 `slug` 与标签。
- 顶部栏新增「发布站点（Publish）」按钮，打开站点发布弹窗：
  - 编辑站点标题、简介、外观风格（`minimal` / `editorial`）、强调色、`basePath` 与参与发布的项目列表；
  - 一键 **「编译并发布到本地/服务端预览」**（落盘后可直接新标签打开预览）；
  - 一键 **「导出可部署静态站（site-dist.zip）」**（复用后端流式 ZIP 打包，下载后直接部署至任意静态托管平台）。

---

## 6. 实施与提交计划

按以下顺序逐阶段执行，每完成一个阶段运行完整验证（`typecheck` / `test` / `build` / `test:go`）并独立提交一次 Git Commit：

1. **文档提交**：落盘本架构设计文档 `docs/architecture/multi-source-and-static-site.md`。
2. **阶段一提交**：采集适配器解耦、多源数据模型泛化（`packages/core`、`plugin`、`studio/internal/db`）。
3. **阶段二提交**：新增 `packages/site` 静态站编译器、读者端预渲染模板、DIL Islands 运行时与单元测试。
4. **阶段三提交**：Studio 管理端站点发布控制台 + Go 后端原子发布 API 与双端路由托管 + 浏览器端到端验收。

## 站点主题包

在 Studio 的「站点与发布 → 站点设置 → 主题」新建或导入主题。选中自定义主题后，可导出 `.refolio-theme.json` 文件供其他站点复用。保存配置会记录选中的主题和已导入的主题，发布和导出 ZIP 会使用当前草稿的配置。

主题包是一个版本化的 JSON 文件。下面的主题继承「现代文档」，修改浅色和深色背景、强调色、正文宽度和页边距。

```json
{
  "version": 1,
  "id": "field-notes",
  "name": "实验笔记",
  "preset": "minimal",
  "tokens": {
    "accentColor": "#3649a0",
    "background": { "light": "#fbfcff", "dark": "#181a23" },
    "fontFamily": "Georgia",
    "contentWidth": 760,
    "pageGutter": 42
  },
  "css": ".site-project-nav a:hover { text-decoration: underline; }"
}
```

- `preset` 可选 `minimal` 或 `editorial`。`tokens` 和 `css` 可省略。
- `tokens.text` 也支持浅色和深色配色。`fontFamily` 使用设备上已安装的字体，其他字体可通过自定义 CSS 内嵌。
- `logo` 和 `cover` 由 Studio 从图片生成，格式为 `{ "mime": "image/png", "base64": "…" }`。图片支持 PNG、JPEG、WebP、GIF、AVIF，每张最多 300 KB，主题包最多 1 MB。
- 自定义 CSS 加载在预设样式之后。主题图片随静态站点一起导出，站点链接、搜索索引和互动组件继续由编译器生成。

### 页面模板

在自定义主题下打开「页面模板」，选择站点首页、项目目录或阅读页，再从示例 HTML 开始修改。草稿预览从项目门户打开，通过站内链接浏览项目和正文。主题包可以用 `home`、`project` 和 `article` 定制对应页面，省略字段时采用内置模板。编译器统一生成项目与文章的链接、导航、大纲和搜索结果。主题负责这些内容的布局、字体、间距与配色。现代文档使用紧凑卡片，书册专栏使用纵向项目列表和舒展的正文行距。

```json
{
  "version": 1,
  "id": "catalog-first",
  "name": "目录优先",
  "preset": "minimal",
  "templates": {
    "home": "<main class=\"site-home-main catalog-first\">{{heading}}<section>{{content}}{{navigation}}</section></main>"
  },
  "css": ".catalog-first .site-hero { margin-bottom: 1.5rem; }"
}
```

| 页面 | 占位符 |
| --- | --- |
| `home`、`project` | `{{heading}}` 为标题、封面与介绍。 `{{navigation}}` 为站点标签或章节索引。 `{{content}}` 为项目列表或课节列表。 |
| `article` | `{{breadcrumbs}}`、`{{heading}}`、`{{content}}`、`{{attribution}}`、`{{pager}}` 放在 `<main>` 内。 `{{course}}` 和 `{{outline}}` 放在 `<main>` 外。 |

保留一个 `<main>` 并使用每个占位符一次。模板支持常用的布局和文本标签，属性可用 `class` 和 `aria-label`。用主题的自定义 CSS 设置网格和响应式规则。占位符展开为 Refolio 生成的组件，移动端目录、搜索和互动正文随页面一并发布。
