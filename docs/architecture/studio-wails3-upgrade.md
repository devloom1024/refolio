# Studio Wails v3 与前后端分离架构升级方案

## 1. 背景与目标

随着项目演进，原「Chrome 扩展内嵌静态 Studio（MV3 Sandbox iframe + IndexedDB `postMessage` 桥接）」架构已面临以下瓶颈：

1. **扩展职责过重**：`plugin/entrypoints/sidepanel/main.tsx` 同时承担采集、素材库存储、批量抓取、预览裁剪与 Studio 宿主桥接，且需要把 `studio/dist` 复制到 `plugin/public/studio-sandbox/` 中随扩展打包。
2. **浏览器存储受限**：IndexedDB 容易受浏览器清理策略和内存上限影响，难以沉淀大量含高清原图的对话素材，也缺乏跨会话全文检索能力。
3. **缺少原生与远程部署能力**：无法提供常驻桌面端或自托管远程服务。

本次升级的目标是将系统重构为 **「瘦 Chrome 采集插件 + 共享 TS 核心 + 独立 Studio（React 前端 + 纯 Go 后端 + SQLite）」**，一套 Go 后端同时支撑：
- **本地桌面模式**：基于 Wails v3 的轻量原生应用（系统托盘、原生保存对话框、本地自动发现）；
- **远程自托管模式**：纯 Go 无头服务端（`cmd/server` 嵌入前端静态包，可单二进制或 Docker 部署）。

---

## 2. 总体架构与核心原则

```text
┌──────────────────────────────┐        HTTP REST API (统一协议)        ┌─────────────────────────────────────┐
│   Chrome MV3 扩展 (plugin/)   │ ────────────────────────────────────▶ │         Studio (Go 后端)             │
│  · 当前会话解析 & 预览裁剪     │   · 本地自动发现 (127.0.0.1 端口探测)   │  · cmd/desktop (Wails v3 桌面壳/托盘)│
│  · 批量标签页 / 链接抓取       │   · 远程连接 (HTTPS + Bearer Token)   │  · cmd/server  (远程无头服务/Docker)  │
│  · 单会话快捷导出 (离线退路)   │   · Background SW 统一代理请求        │  · internal/   (SQLite + Blob + API) │
│  · StudioClient (推送/状态)   │                                       └──────────────────┬──────────────────┘
└──────────────┬───────────────┘                                                           │
               │ 复用                                                                       │ 同域 / Wails 加载
               ▼                                                                           ▼
┌──────────────────────────────┐                                        ┌─────────────────────────────────────┐
│   共享核心 (packages/core/)   │ ◀───────────────── 复用 ────────────── │      Studio 前端 (React + Vite)      │
│  · 数据契约 & 教材模型         │                                       │  · 全局素材库浏览与检索               │
│  · ChatGPT 解析 & DIL 运行时  │                                       │  · Book → Chapter → Lesson 编排       │
│  · MDX / Markdown / HTML 生成 │                                       │  · 块级裁剪、Markdown 改写与导出      │
└──────────────────────────────┘                                        └─────────────────────────────────────┘
```

### 核心边界原则

1. **Go 严格只做纯后端逻辑**：
   - Go 后端负责 SQLite/FTS5 存储、Blob 二进制文件落盘与去重、HTTP REST API、鉴权与配对、通用流式 ZIP 打包、Wails v3 桌面壳及远程静态资源托管。
   - **Go 绝不引入任何前端或内容渲染逻辑**（不做 ChatGPT 页面解析、不处理 DIL / KaTeX、不做 Markdown / MDX / HTML 渲染与拆解）。
2. **TypeScript 共享核心唯一真相源**：
   - 原 `plugin/src/core/` 抽离为独立工作区 `packages/core/`，同时被 `plugin/` 与 `studio/frontend/` 复用。
3. **Chrome 扩展保持轻量且具备离线退路**：
   - 移除内嵌 Studio 宿主页、Sandbox 同步脚本与本地 IndexedDB 素材库；
   - 保留单会话采集、预览裁剪、单会话快捷导出（含 `*-source.zip`）以及强依赖浏览器登录态的批量抓取（推送目标改为已连接的 Studio）。
4. **桌面壳与业务逻辑解耦**：
   - Wails v3 仅作为 `cmd/desktop` 薄壳调用 `internal/` 服务；阶段 3 不做 Obsidian 等第三方工具的专用集成。

---

## 3. 目标目录结构

```text
chatgpt-content-export-plugin/
├── packages/
│   └── core/                  # 共享 TS 核心（契约、解析、DIL 运行时、MDX/Markdown/HTML 导出生成）
│       ├── package.json
│       ├── tsconfig.json
│       └── src/
├── plugin/                    # 瘦身后的 Chrome MV3 扩展
│   ├── entrypoints/
│   │   ├── background.ts      # 侧边栏行为 + StudioClient 代理（探测/配对/上传）
│   │   ├── content.ts         # ChatGPT 页面会话采集
│   │   ├── sandbox/           # 单会话交互预览沙箱
│   │   └── sidepanel/         # 当前会话选择导出 + 批量推送 + Studio 连接状态
│   └── src/
└── studio/                    # 独立 Studio（Go 后端 + React 前端）
    ├── go.mod
    ├── go.sum
    ├── cmd/
    │   ├── desktop/           # Wails v3 桌面应用入口（窗口、托盘、原生保存、配对确认）
    │   └── server/            # 远程无头 HTTP 服务端入口（嵌入 frontend/dist）
    ├── internal/
    │   ├── api/               # REST API 路由、Origin/Host 防护、Bearer Token 鉴权、配对管理
    │   ├── blob/              # 内容寻址磁盘存储（data/blobs/<sha256>）
    │   ├── config/            # 配置、端口段、数据目录、持久化 Token/实例 ID
    │   ├── db/                # SQLite (modernc.org/sqlite) + WAL + FTS5 全文检索
    │   ├── exportzip/         # 通用流式 ZIP 打包器（纯文本清单 + Blob hash 拼装）
    │   └── server/            # 统一 HTTP Server 启动、优雅关闭与嵌入式静态资源服务
    ├── frontend/              # React + Vite 教材工作台（复用 packages/core）
    │   ├── package.json
    │   ├── vite.config.ts
    │   └── src/
    └── Dockerfile             # 远程自托管容器镜像构建文件
```

---

## 4. 存储设计（SQLite + 内容寻址 Blob）

采用纯 Go SQLite 驱动 `modernc.org/sqlite`（免 CGO，便于跨平台交叉编译），开启 `PRAGMA journal_mode=WAL;`、`PRAGMA busy_timeout=5000;`、`PRAGMA foreign_keys=ON;`。

### 4.1 磁盘 Blob 存储（`data/blobs/`）
- 图片、SVG 等二进制资源**不写入 SQLite**，统一按 SHA-256 存入 `data/blobs/<xx>/<sha256>`。
- 跨会话相同图片天然去重；前端与导出流式打包均直接按 hash 读取，不占用浏览器长期内存。

### 4.2 SQLite 表结构
- `meta` (`key TEXT PRIMARY KEY, value TEXT`)：存储 `instance_id`、`schema_version`、`last_active_book_id` 等全局元数据。
- `api_tokens` (`id TEXT PRIMARY KEY, name TEXT, token_hash TEXT UNIQUE, scope TEXT, created_at TEXT, last_used_at TEXT`)：存储已颁发的 Bearer Token 哈希。
- `assets` (`hash TEXT PRIMARY KEY, kind TEXT, mime TEXT, size INTEGER, source_url TEXT, created_at TEXT`)：记录落盘 Blob 的元数据。
- `sources` (`id TEXT PRIMARY KEY, title TEXT, source_url TEXT, parse_source TEXT, message_count INTEGER, imported_at TEXT, updated_at TEXT, payload_json TEXT`)：
  - `payload_json` 存储不含图片二进制的 `SourceConversation`（资产引用替换为 `localPath: "/api/assets/<sha256>"` 与 `assetHash`）。
- `sources_fts` (`VIRTUAL TABLE USING fts5(source_id UNINDEXED, title, content)`)：针对会话标题与消息正文建立 FTS5 索引，支持跨会话快速检索。
- `books` (`id TEXT PRIMARY KEY, title TEXT, description TEXT, created_at TEXT, updated_at TEXT, payload_json TEXT`)：存储 `TextbookDocument` JSON。

---

## 5. 插件 ↔ Studio 通信协议与安全策略

### 5.1 统一 REST API（本地与远程完全一致）

| 方法与路径 | 鉴权 | 说明 |
| :--- | :--- | :--- |
| `GET /api/health` | 公开 | 返回 `{ app: "chatgpt-export-studio", version, instanceId, mode, port, requiresAuth }`，用于本地自动发现与连接检查 |
| `POST /api/pair/request` | 仅本地 `127.0.0.1` | 插件发起配对请求，返回 `id`与 6 位确认码；桌面/本地模式批准后颁发 Bearer Token |
| `GET /api/pair/status/:id` | 仅本地 `127.0.0.1` | 轮询配对状态，批准后返回一次性明文 `token` |
| `GET /api/snapshot` | Bearer Token | 返回 `{ sources, books, lastActiveBookId }` |
| `GET /api/sources?q=...` | Bearer Token | 列出或 FTS5 搜索素材 |
| `POST /api/sources/check-assets` | Bearer Token | 两阶段上传第 1 步：提交 `hashes: string[]`，返回 `missing: string[]` |
| `PUT /api/assets/:hash` | Bearer Token | 两阶段上传第 2 步：以原始二进制流上传缺失资源并校验 SHA-256 |
| `GET /api/assets/:hash` | 公开/同源/Token | 返回磁盘二进制资源并设置不可变缓存头 |
| `POST /api/sources` | Bearer Token | 批量写入/合并 `SourceConversation[]` 元数据并更新 FTS5 |
| `DELETE /api/sources/:id` | Bearer Token | 删除单个素材 |
| `GET /api/books` / `PUT /api/books/:id` / `DELETE /api/books/:id` | Bearer Token | 教材 CRUD |
| `PUT /api/state/last-active-book` | Bearer Token | 记录最近打开的教材 ID |
| `POST /api/export/zip` | Bearer Token | **通用纯后端 ZIP 打包**：接收前端算好的文本文件列表 + `{ path, assetHash }` 引用，由 Go 流式从磁盘读取 Blob 打包返回 ZIP（或桌面端直接弹出保存对话框写盘） |

### 5.2 本地自动发现与远程连接
1. **本地发现**：Studio 本地默认绑定 `127.0.0.1`，依次尝试端口 `18475`–`18479`。插件 Background SW 并发探测该端口段的 `/api/health`，验证 `app === "chatgpt-export-studio"` 后自动锁定可用实例。
2. **远程连接与权限**：
   - `manifest.host_permissions` 仅保留 `https://chatgpt.com/*`、`https://images.openai.com/*`、`https://*.oaiusercontent.com/*` 与 `http://127.0.0.1/*`；
   - `manifest.optional_host_permissions` 声明 `["https://*/*", "http://*/*"]`，用户添加远程 Studio Profile 时通过 `chrome.permissions.request({ origins })` 动态按需授权单个域名。
3. **安全防护**：
   - 所有网络请求由扩展 Background SW 发起，Content Script 绝不直接请求 Studio；
   - Go 后端校验 `Host` 与 `Origin` 头（仅放行同源、`chrome-extension://`、Wails WebView Origin 及配置的白名单），防止 CSRF / DNS Rebinding；
   - 除 `/api/health` 与静态前端外，所有读写接口要求 Bearer Token（桌面前端通过 Wails 绑定或同域会话自动获取）。

---

## 6. 分阶段实施路线

1. **阶段 1 — 抽离 `packages/core` 与插件瘦身**：
   - 将 `plugin/src/core/` 抽离至 `packages/core/`，`plugin/` 与 `studio/` 改为依赖共享包；
   - 移除 `plugin/entrypoints/studio/`、`sync-studio.mjs`、`studio-sandbox` 与 `plugin/src/extension/studio-db.ts`；
   - 验证 `typecheck`、`test`、`build` 通过后提交。
2. **阶段 2 — Go HTTP 后端 + SQLite/Blob + 前端切 API + 插件本地连接**：
   - 将原 `studio/` 前端移至 `studio/frontend/`，搭建 `studio/internal/`（SQLite/FTS5、Blob 存储、REST API、Token 配对、通用 ZIP 打包）和基础 HTTP 入口；
   - Studio 前端存储层从 IndexedDB 切换为 Go HTTP API Client，导出支持走后端流式 ZIP；
   - 插件 Background SW 实现本地自动发现、配对授权与两阶段资源推送；
   - 验证 Go 测试、TS 测试与全量构建通过后提交。
3. **阶段 3 — 接入 Wails v3 桌面壳（`studio/cmd/desktop`）**：
   - 集成 Wails v3 桌面窗口、系统托盘、本地配对确认机制与原生文件保存对话框（不含 Obsidian 集成）；
   - 验证构建与测试通过后提交。
4. **阶段 4 — 远程自托管模式（`studio/cmd/server`）与插件多 Profile**：
   - 完善 `cmd/server` 嵌入式前端单二进制入口、环境变量/CLI 配置、Token 管理与 `Dockerfile`；
   - 插件完善多 Profile（本地自动发现 / 远程 HTTPS 自定义）、`optional_host_permissions` 动态授权、状态切换与离线降级提示；
   - 更新 `README.md` 与 CI 配置，验证全量测试与构建通过后提交。
