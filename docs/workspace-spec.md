# Refolio Workspace v1 设计规范（Filesystem-First + MDX + GitHub）

> **状态**：基线规范（Workspace Schema v1）  
> **适用范围**：`packages/core`、`packages/site`、`studio/internal`、`studio/frontend`

---

## 1. 背景与核心原则

Refolio 从「SQLite 单库存储 + 块级 JSON 模型」演进为参考 Hexo / Astro 的「**本地目录即工作区 + MDX 文档为核心 + Git 托管 + 静态站自动发布**」架构。由于不考虑旧 SQLite 数据库的历史数据迁移，本规范直接确立干净的 **Workspace Schema v1**。

核心设计原则：

1. **Filesystem-first（文件系统即唯一真相源）**：站点配置、项目结构、MDX 页面、DIL 组件、原始素材、全局资产、自定义主题全部以可读文件存放在本地工作区目录（即 Git 仓库）中。
2. **MDX 文档为一等公民**：放弃重型的 `PageBlock[] ↔ MDX` 双向无损映射；页面本身就是 `.mdx` 文件，Refolio Studio 与 VS Code / Obsidian / GitHub 网页编辑器操作完全同一份文档。
3. **全局共享 `assets/`**：图片、SVG、项目 Logo 等不可变二进制资源按内容 Hash 统一存放在根目录 `assets/`，在 `sources/` 与所有 `projects/` 之间零重复共享。
4. **`sources/` 默认入库且解耦**：原始采集素材按「一素材一文件」存放在顶层 `sources/`，默认随仓库提交以实现多设备完整同步；若需开源发布站点，只需将 `sources/` 加入 `.gitignore` 即可脱敏。
5. **SQLite 降级为可重建本地索引**：`.refolio/index.db` 仅存文件扫描缓存、FTS5 全文检索索引与资产引用表，不入 Git，随时删除均可自动重建。
6. **版本历史交由 Git，敏感凭证隔离到仓库外**：移除 `project_versions` 表；`api_tokens`、`instance_id` 等本机敏感配置存放在仓库外的用户目录 `~/.refolio/credentials.json`。
7. **安全 AST 渲染（零任意 JS 执行）**：MDX 通过 `unified` + `remark-mdx` 解析为 AST，仅白名单渲染内置组件，不执行任意 JS 表达式，兼顾安全性与零打包开销。

---

## 2. 总体架构

```mermaid
flowchart LR
  Repo["Git 仓库（Workspace 真相源）<br/>refolio.yaml / assets / projects / sources / themes"]
  Local["本地派生与私密态（不入 Git）<br/>.refolio/index.db / dist / ~/.refolio/credentials.json"]
  Studio["Refolio Studio / 外部编辑器<br/>直接读写文件 + fsnotify 热同步"]
  CLI["CLI / GitHub Actions<br/>refolio build"]
  Site["静态读者站<br/>GitHub Pages / Cloudflare Pages / Vercel"]

  Studio <--> Repo
  Studio <--> Local
  Repo --> CLI --> Site
```

---

## 3. 工作区目录结构与路径约定

一个标准 Refolio Workspace 仓库的目录布局如下：

- `refolio.yaml`：全局站点配置（对应 `SiteConfig`）
- `assets/`：全局共享内容寻址二进制资产（图片、SVG、Logo 等）
  - `<sha256前16位>.<ext>`（例如 `9f8e7d6c5b4a3210.png`、`3a4b5c6d7e8f9012.svg`）
- `projects/`：整理好的文档/教程项目
  - `<project-slug>/`
    - `project.yaml`：项目元信息与「章节 → 页面」目录树
    - `<page-slug>.mdx`：页面正文（YAML Frontmatter + Markdown + 内置组件）
    - `widgets/`：该项目专属的 DIL 交互组件数据（`<widget-id>.dil.json`）
- `sources/`：从插件或采集器导入的原始素材（默认入 Git）
  - `<source-id>.json`：规范化 `SourceConversation` JSON（已剥离内联二进制）
- `themes/`：自定义主题包（可选）
  - `<theme-id>/`
    - `theme.yaml`：主题元数据与 Design Tokens
    - `style.css`：自定义样式（可选）
    - `templates/`：`home.html`、`project.html`、`article.html`（可选）
    - `logo.<ext>`、`cover.<ext>`（可选）
- `.github/workflows/deploy.yml`：GitHub Actions 自动构建并发布到 GitHub Pages
- `.gitignore`：至少包含 `.refolio/` 与 `dist/`
- **仓库外本机目录** `~/.refolio/credentials.json`：存储 `api_tokens`、`instance_id`、本机最近打开的工作区列表

### 路径引用约定

- **页面内引用全局资产**：始终使用相对路径 `../../assets/<hash16>.<ext>`，确保在 GitHub 网页预览、VS Code、Typora、Obsidian 和本地构建中全部原生出图。
- **页面内引用项目 DIL 组件**：始终使用相对路径 `./widgets/<widget-id>.dil.json`。
- **`project.yaml` 引用项目 Logo**：使用相对路径 `../../assets/<hash16>.<ext>`。
- **Slug 合法字符**：仅使用小写字母、数字、连字符（`/^[a-z0-9]+(?:-[a-z0-9]+)*$/`），避免路径编码和跨平台大小写问题。

---

## 4. 核心文件 Schema 规范

### 4.1 `refolio.yaml`（站点全局配置）

```yaml
schemaVersion: 1
title: Refolio Tutorials
description: 精选互动教程与知识库
siteUrl: https://username.github.io/my-notes
basePath: /
theme: minimal                  # minimal | editorial | themes/<id> 中存在的主题 id
accentColor: "#2563eb"
footerText: Built with Refolio
showSourceAttribution: false
projectOrder:                   # 可选：门户首页项目排序，未列出的项目按 updatedAt 倒序补齐
  - transformer-notes
  - rust-async
navLinks:
  - label: GitHub
    href: https://github.com/username/my-notes
```

字段约束：
- `schemaVersion`：必填，固定为 `1`。
- `title`：必填，非空字符串；默认 `"Refolio Tutorials"`。
- `description`：可选，默认 `""`。
- `basePath`：可选，默认 `"/"`，规范化后必须以 `/` 开头且以 `/` 结尾（根路径为 `"/"`）。
- `siteUrl`：可选，绝对 `http(s)` URL，用于生成 Canonical URL 与 sitemap。
- `theme`：可选，默认 `"minimal"`；支持内置 `"minimal"` / `"editorial"` 或 `themes/<id>/` 中的自定义主题 ID。
- `projectOrder`：可选，字符串数组（项目目录 slug）。站点首页始终为项目门户列表，不启用单项目跳转模式。

### 4.2 `projects/<project-slug>/project.yaml`（项目元数据与目录树）

```yaml
title: Transformer 原理笔记
description: 从直觉到代码拆解注意力机制
publishStatus: published        # draft | published
logo: ../../assets/8a1b2c3d4e5f6789.png
tags:
  - llm
  - deep-learning
entryPage: attention-intuition  # 可选：项目入口页 slug，未指定时默认取第一个非草稿页
createdAt: 2026-12-12T10:00:00Z
updatedAt: 2026-12-12T12:30:00Z
sections:
  - id: basics
    title: 基础概念
    collapsed: false            # 可选：Studio 侧栏默认折叠态
    pages:
      - attention-intuition     # 对应 ./attention-intuition.mdx
      - multi-head-attention
  - id: practice
    title: 动手实现
    pages:
      - kv-cache
```

兜底与容错规则（兼顾外部编辑器手写）：
1. **未登记文件自动发现**：目录中存在 `<foo>.mdx` 但未出现在 `sections[].pages` 中时，加载器自动将其归入末尾默认章节（`id: "ungrouped"`, `title: "未分组"`）。
2. **缺失文件静默跳过**：`sections[].pages` 列出的 slug 对应 `.mdx` 不存在时，构建与加载跳过该项并记录告警，不阻断整体工作区加载。
3. **无 `project.yaml` 兜底**：若 `projects/<slug>/` 下有 `.mdx` 文件但缺少 `project.yaml`，自动合成默认元信息（`title = <slug>`，`publishStatus = "draft"`，全部 `.mdx` 按文件名自然排序归入默认章节）。

### 4.3 `<page-slug>.mdx` Frontmatter 规范

```yaml
---
title: 注意力机制的直觉理解
summary: 从 Q/K/V 矩阵拆解 Transformer 的核心计算
draft: false
slug: attention-intuition       # 可选：省略时默认等于文件名（不含 .mdx）
tags:
  - attention
sources:                        # 可选：页面级素材溯源（对应 sources/<id>.json 的 id）
  - src_chatgpt_9f2a1b
createdAt: 2026-12-12T10:00:00Z
updatedAt: 2026-12-12T12:30:00Z
---
```

字段约束：
- `title`：推荐填写；省略时自动提取正文第一个 H1 标题，若无 H1 则回退为文件名 slug。
- `summary`：可选，用于 SEO meta description、列表摘要与搜索摘录。
- `draft`：布尔值，默认 `false`；为 `true` 时不参与静态站点发布与站内搜索索引。
- `slug`：可选，仅在需要让 URL slug 不同于文件名时填写。
- `tags`：可选字符串数组。
- `sources`：可选字符串数组，记录该页引用的原始素材 ID，供 `showSourceAttribution` 与素材反向引用查询使用。
- `createdAt` / `updatedAt`：可选 ISO-8601 UTC 时间戳。
- **保留未知字段**：用户手写的额外 Frontmatter 字段（如 `author`、`cover`）在 Studio 修改元数据时必须原样保留，禁止静默丢弃。

### 4.4 `projects/<project-slug>/widgets/<widget-id>.dil.json`

直接保存精简后的 `InteractiveData` JSON（`kind: "dil"`、`code`、`constants`、`requiredComponents`、`appData`、`clientDefinedWidgets`、`fallbackMarkdown`），其中涉及的所有图片路径规范为相对工作区全局资产路径（如 `../../assets/<hash16>.<ext>`）。

### 4.5 `sources/<source-id>.json`

保存规范化的 `SourceConversation` JSON，入库前必须满足以下瘦身与确定性规则：
1. **剥离二进制内容**：`document.assets[].content` 必须落盘到全局 `assets/<hash16>.<ext>`，JSON 中仅保留 `assetHash`、`localPath: "assets/<hash16>.<ext>"`、`mime`、`kind`、`sourceUrl`、`status`。
2. **默认剥离 `fidelity` 快照**：不写入原始页面 HTML/CSS 片段，避免单个对话 JSON 膨胀数倍。
3. **确定性排版**：统一 2 空格缩进、末尾换行，减少无意义 Git diff。

### 4.6 `themes/<theme-id>/theme.yaml`

```yaml
schemaVersion: 1
id: ocean-editorial
name: Ocean Editorial
preset: editorial               # minimal | editorial（继承基底）
logo: ./logo.png
cover: ./cover.webp
css: ./style.css
templates:
  home: ./templates/home.html
  project: ./templates/project.html
  article: ./templates/article.html
tokens:
  accentColor: "#0284c7"
  contentWidth: 760
  pageGutter: 24
  fontFamily: '"Inter", system-ui, sans-serif'
  background:
    light: "#ffffff"
    dark: "#0b1120"
  text:
    light: "#0f172a"
    dark: "#e2e8f0"
```

---

## 5. MDX 正文语法与内置组件白名单

### 5.1 原则：零 `import` 样板 + 优先原生 Markdown

- `.mdx` 文件顶部**无需手写 `import`**，内置组件由 Refolio Studio 预览器和静态站点编译器自动注入。
- 凡是原生 Markdown / GFM / LaTeX 能表达的内容，一律使用标准语法：
  - 代码块文件名：` ```ts title="attention.ts" `
  - 表格：标准 GFM Table
  - 数学公式：行内 `$...$`、块级 `$$...$$`（由 KaTeX 渲染）
  - 普通图片与静态 SVG：`![alt](../../assets/9f8e7d6c5b4a3210.png "可选图注")`

### 5.2 四个内置 JSX 组件白名单

1. **`<Callout>`**
   - 属性：`type?: "note" | "tip" | "info" | "warning"`（默认 `"note"`），`title?: string`
   - 子内容：支持任意标准 Markdown（段落、列表、行内代码、公式、链接）
   ```mdx
   <Callout type="tip" title="核心直觉">
     Query 是查询向量，Key 是索引键，点积决定注意力权重分布。
   </Callout>
   ```

2. **`<ImageGallery>` + `<Image>`**
   - `<ImageGallery>` 属性：`layout?: "bento" | "grid" | "stack"`（默认 `"bento"`），`caption?: string`
   - 子元素：一个或多个 `<Image src="../../assets/..." alt="..." caption="..." />`
   ```mdx
   <ImageGallery layout="bento" caption="不同注意力头的可视化对比">
     <Image src="../../assets/a1b2c3d4e5f60001.png" alt="Head 1" caption="局部语法" />
     <Image src="../../assets/a1b2c3d4e5f60002.png" alt="Head 2" caption="长距指代" />
   </ImageGallery>
   ```

3. **`<DilWidget>`**
   - 属性：`src: string`（必填，指向 `./widgets/<id>.dil.json`），`title?: string`，`caption?: string`
   - 子内容：可选降级 Markdown 说明（用于在 GitHub 网页或纯文本环境下可读）
   ```mdx
   <DilWidget src="./widgets/attention-demo.dil.json" title="注意力权重演示">
     交互组件：调节向量夹角实时观察 Softmax 权重变化。
   </DilWidget>
   ```

4. **`<Figure>`**
   - 属性：`src: string`（必填），`alt?: string`，`caption?: string`，`width?: string | number`
   ```mdx
   <Figure src="../../assets/3a4b5c6d7e8f9012.svg" alt="Transformer 架构" caption="编码器与解码器数据流" />
   ```

### 5.3 安全解析与降级边界

- 统一使用 `unified` + `remark-parse` + `remark-frontmatter` + `remark-gfm` + `remark-math` + `remark-mdx` 生成 mdast。
- **禁止执行任意 JS**：遇到 MDX 表达式节点（`mdxFlowExpression` / `mdxTextExpression`）或 `mdxjsEsm`（`import`/`export`）时，不执行代码；遇到非白名单 JSX 标签时，安全转义并保留原文占位提示，避免 XSS 且不丢失用户手写内容。
- 静态分析在单次 AST 遍历中同时提取：
  - `frontmatter`（解析后的结构化元数据）
  - `headings`（`h2`/`h3` 目录树与唯一锚点 slug）
  - `assetPaths`（所有图片、`<Image>`、`<Figure>` 引用的全局 `assets/` 路径，用于构建打包与 GC）
  - `widgetPaths`（所有 `<DilWidget src="...">` 引用的 `./widgets/*.dil.json` 路径）
  - `plainText`、`wordCount`、`readingMinutes`、`hasInteractive`（供搜索索引与阅读信息使用）

---

## 6. 非破坏性 MDX Formatter 策略

1. **Frontmatter 局部更新（`updateMdxFrontmatter`）**：修改页面标题、摘要、草稿状态、标签、来源时，仅重写文件顶部 `---...---` 区间（固定标准字段顺序并保留自定义扩展字段），**正文字节级原样保留**，杜绝无意义 Git diff。
2. **素材插入单向生成（`sourceMessageToMdx`）**：从 `sources/` 向页面插入消息或整段会话时，单向输出规范的 Markdown + 内置组件片段，并产出待写入的 `widgets/*.dil.json` 和提取的 SVG 资产。
3. **显式按需格式化**：不后台静默改写用户手写正文；仅在用户主动触发格式化时对文档进行统一规范排版。

---

## 7. 全局 `assets/` 命名与孤立资产 GC

- **写入规范**：对资产原始字节计算 SHA-256，取前 16 位十六进制字符 + 规范扩展名组成文件名 `assets/<sha256_16>.<ext>`（例如 `.png`、`.jpg`、`.webp`、`.gif`、`.avif`、`.svg`）。同内容天然去重。
- **引用来源**：
  1. 所有 `sources/*.json` 中引用的 `assetHash` / `localPath`
  2. 所有 `projects/*/project.yaml` 的 `logo`
  3. 所有 `projects/*/*.mdx` 中 AST 扫描出的 `assets/` 路径
  4. 所有 `projects/*/widgets/*.dil.json` 中引用的 `assets/` 路径
- **自动清理**。在 Studio 删除素材、项目、页面（含整组删除）或组件后，工作区等待 2 秒，合并连续删除，再从磁盘检查剩余引用。只回收被删内容用过、已无引用且符合工作区命名规则的文件。素材和项目全部清空时，一并检查以前遗留的资源。普通编辑不会触发清理。
- **保护范围**。扫描包含项目、素材、主题和站点配置。扫描失败时跳过自动清理。正在上传或已通过导入查重的资源，在当前工作区会话首次写入引用前受保护。切换或关闭工作区会取消尚未执行的自动清理。
- **手动清理**。已有的孤立文件也可以通过 Studio「设置 → 数据与备份 → 清理孤立资产」或 CLI `refolio gc` 清理。CLI 支持先用 `refolio gc --dry-run` 查看候选文件。

---

## 8. 本地缓存索引（`.refolio/index.db`）与热同步

- `.refolio/index.db` 属于纯派生缓存，`.gitignore` 默认忽略。
- 表结构精简为 4 张索引表：
  - `file_meta(path, kind, mtime_ns, size, content_hash)`：增量扫描判断文件是否变更
  - `sources_index` + `sources_fts`（FTS5）：素材列表与全文检索
  - `projects_index` + `pages_index`：项目与页面摘要缓存
  - `asset_refs(owner_type, owner_id, asset_path)`：资产引用追踪与 GC
- Studio 后端通过 `fsnotify` 监听工作区文件变更，外部编辑器保存后增量更新缓存并通知前端刷新。

---

## 9. 静态站点构建与 GitHub Actions 发布

独立 CLI `refolio build <workspace-dir> -o dist` 直接读取 `refolio.yaml`、`projects/`、`assets/`、`themes/` 并输出纯静态站点（零外部 CDN）。仓库内置标准 `.github/workflows/deploy.yml`：

```yaml
name: Deploy Refolio Site
on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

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
      - run: npx refolio build . -o dist
      - uses: actions/upload-pages-artifact@v3
        with:
          path: dist
      - id: deployment
        uses: actions/deploy-pages@v4
```

---

## 10. 四阶段演进路线图

| 阶段 | 范围 | 核心交付 | 验收标准 |
| --- | --- | --- | --- |
| **阶段 1** | `packages/core` | Workspace Schema 类型、YAML 解析/序列化、MDX AST 解析与元数据提取、非破坏性 Frontmatter 更新、`sourceMessageToMdx` 单向转换器 | `packages/core` 类型检查与单元测试全绿（含 Round-trip 与安全边界测试） |
| **阶段 2** | `packages/site` | MDX AST 静态 HTML 渲染器、直接读取本地目录的 `refolio build` CLI、GitHub Actions 模板 | 本地示例工作区可一键构建出完整静态站点并通过单测 |
| **阶段 3** | `studio/internal` | Go 文件系统 Workspace Store、`fsnotify` 监听、精简版 `.refolio/index.db` 派生索引、仓库外凭证存储 | `go test` 全绿；外部改写 `.mdx` 后 Studio API 立即可见 |
| **阶段 4** | `studio/frontend` | 升级为 MDX 编辑器（源码/预览/双栏 + 组件快捷插入）、精简掉 `BlockInspector` 与版本快照面板、素材一键生成 MDX 插入 | Studio 可完整完成「导入素材 → 生成/编辑 MDX → 本地预览 → 构建发布」闭环 |
