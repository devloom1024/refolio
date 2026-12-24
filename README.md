# Refolio

[English](./README_EN.md) | 简体中文

**Refolio** 是一套本地优先（Local-first）的 **多源内容编排与离线富媒体出版工作台**，由 **Refolio 桌面端 / 自托管服务端（Wails v3 + Go + SQLite/FTS5）** 与 **Refolio Clipper 浏览器采集扩展（Chrome MV3）** 组成。

当前已完整支持 ChatGPT 全场景会话采集（普通会话 `/c/*`、项目 / GPTs 会话 `/g/*/c/*`、共享链接 `/share/*`、批量标签页与链接抓取），并面向多源采集架构演进（后续可扩展至 Claude Code、其他 AI 工具与任意网页）。采集后的内容沉淀在统一的本地素材库中，支持 FTS5 全文检索、原子块级编排（`Project → Section → Page → Block`）与流式打包，完整保留 **交互实验、柱状图、流程图、时间轴、SVG 图解、Bento 图集与离线原始高清图片**，一键出版 **无损原始数据包（`*-source.zip`）、离线 HTML、VS Code MDX 与 Obsidian 知识库**。

---

## 核心特性

- **原生桌面端（macOS `.app`/`.dmg` + Windows 无终端 GUI）与远程自托管**  
  同一套 Go 后端内核（SQLite WAL + FTS5 全文搜索 + SHA-256 磁盘 Blob 去重 + 通用流式 ZIP 打包）同时构建为：
  - **Refolio 桌面应用**（`Refolio.app` / `Refolio.exe`）：双击直开原生 GUI（无终端弹窗）、系统托盘常驻、Dock 点击重开、单实例自动唤醒、原生保存对话框；
  - **Refolio Server**（`refolio-server` / Docker）：内嵌前端静态资源的纯 Go 单二进制，支持远程自托管与 Bearer Token 鉴权。
- **瘦浏览器采集扩展（Refolio Clipper）+ 本地自动发现**  
  优先通过同源后端 JSON 接口（`/backend-api/conversation/:id` 与 `/backend-api/share/:id`）完整读取会话树及交互元数据（`model_dil_v2` / `source.dil`），接口不可用时自动降级 DOM 解析。所有网络通信统一经 Background Service Worker 代理：自动探测本机 Refolio（`127.0.0.1:18475-18479`）并一键配对；离线时自动回退导出 `*-source.zip`。
- **高保真还原交互式 DIL 组件与可视化图表**  
  内置 React `DilRenderer` 运行时，支持滑块、按钮、单选/复选、分段控件、动态 SVG、横向柱状图、流程图、时间轴、Bento 拼图与灯箱预览，自动适配系统浅色 / 深色主题。
- **原生 Markdown 优先的智能 MDX 拆解（零 `npm install`）**  
  将 DIL 树智能拆解为干净的原生 Markdown + 外置 `.svg` + 轻量 `<InteractiveWidget />`，附带预编译纯 JS 的 `runtime/components.js`，解压即可在 **VS Code `MDX Preview`**（Trusted Mode）中直接预览交互。
- **Obsidian 原生 Markdown 资源包**  
  复用同一拆解引擎，导出零 JSX 的纯净 `.md` 文档：LaTeX 公式（`$...$` / `$$...$$`）、外置 `.svg`、GFM 表格与原生 Callout（`> [!note]`），放入 Vault 零插件即读。
- **原子块项目编排与原始高清图离线化**  
  支持跨会话合并、分组/页面/原子块级裁剪、图片画廊拆分、Markdown 内联改写与一键还原；桌面端与服务端默认数据目录统一为 `~/.refolio`。

---

## 五种导出格式对比

| 导出格式 | 下载文件名 | 适用场景 | 推荐打开方式 |
| :--- | :--- | :--- | :--- |
| **原始数据包** | `<标题>-source.zip` | 无损存档、跨会话合并与在 Refolio 中二次编辑 | 直接拖入 **Refolio** 窗口 |
| **HTML 资源包** | `<标题>-html.zip` | 100% 离线高保真归档与分享，完整保留全部交互实验与原图 | 解压后直接双击 `index.html` 在浏览器打开 |
| **MDX 资源包** | `<标题>-mdx.zip` | 开发者文档、课程网站（Next.js / Astro / Docusaurus）或本地富交互编辑 | 解压后用 VS Code 打开并通过 `MDX Preview` 预览 |
| **Markdown 资源包** | `<标题>-markdown.zip` | Obsidian / Typora / 笔记软件离线知识库归档 | 解压后直接放进 Obsidian Vault 打开 `conversation.md` / `index.md` |
| **Markdown** | `<标题>.md` | 快速复制、轻量纯文本归档 | 任意 Markdown 编辑器 |

Studio 可直接导入插件素材包、Studio 工作区项目包（均为 `*-source.zip`）和会话 JSON。项目包包含 `projects/<slug>/project.yaml`、MDX 页面和相关资源。需继续编辑时，请选择源包导出。

### 导出资源包结构一览

```text
# HTML 资源包 (*-html.zip)          # MDX 资源包 (*-mdx.zip)              # Markdown 资源包 (*-markdown.zip)
├── index.html                      ├── conversation.mdx                  ├── conversation.md
├── data.js                         ├── conversation-data.json            ├── manifest.json
├── runtime.js                      ├── manifest.json                     └── assets/
├── manifest.json                   ├── jsconfig.json                         ├── images/img-*.jpg
└── assets/                         ├── package.json                          └── svg/*-diagram-*.svg
    └── images/img-*.jpg            ├── README.md
                                    ├── runtime/components.js
                                    └── assets/
                                        ├── images/img-*.jpg
                                        ├── svg/*-diagram-*.svg
                                        └── widgets/*-widget-*.js
```

---

## 快速开始

### 1. 安装 Refolio 桌面端

前往 [Releases](https://github.com/devloom1024/refolio/releases) 下载对应平台安装包：
- **macOS (Apple Silicon)**：`refolio-*-macos-arm64.dmg`（或 `*-macos-arm64-app.zip`），拖入 `/Applications` 直接双击启动，无需终端窗口。
- **Windows (x64)**：`refolio-*-windows-amd64.zip`，解压后直接运行 `Refolio.exe`。

或从源码构建（需要 Node.js 20+、Go 1.26+）：

```bash
npm install

# 构建当前平台原生桌面应用
# - macOS:   studio/bin/Refolio.app（内置 Info.plist、icon.icns 与 ad-hoc 签名）
# - Windows: studio/bin/Refolio.exe（无控制台窗口）
# - Linux:   studio/bin/refolio + refolio.desktop
npm run build:desktop

# macOS 额外打包可分发 .dmg 安装镜像
npm run package:dmg

# macOS 直接启动桌面端
open studio/bin/Refolio.app
```

> 默认数据目录统一为 `~/.refolio`（包含 `studio.db`、`blobs/` 与 `logs/refolio.log`）。

### 2. 安装 Refolio Clipper 浏览器扩展

- **方式一（推荐）**：从 [Releases](https://github.com/devloom1024/refolio/releases) 或 Actions 下载 `refolio-clipper-*-chrome-mv3.zip` 并解压；
- **方式二（源码构建）**：运行 `npm run build:plugin`，构建产物位于 `plugin/.output/chrome-mv3`。

在 Chrome（或 Edge / Brave / Arc）打开 `chrome://extensions`，开启 **开发者模式**，点击 **加载已解压的扩展程序** 并选择上述目录即可。

### 3. 远程自托管服务（单二进制或 Docker）

```bash
# 构建无头服务端（内嵌前端静态资源，输出 studio/bin/refolio-server）
npm run build:server
REFOLIO_MODE=remote REFOLIO_HOST=0.0.0.0 REFOLIO_PORT=18475 REFOLIO_AUTH_TOKEN="rfl_your_secret_token" \
  ./studio/bin/refolio-server

# 或使用 Docker（在仓库根目录执行）
docker build -f studio/Dockerfile -t refolio-server .
docker run -d -p 18475:18475 -v refolio-data:/data -e REFOLIO_AUTH_TOKEN="rfl_your_secret_token" refolio-server
```

### 4. 本地开发热重载

```bash
# Web 一键开发模式（自动启动 Go 本地 API 服务 + Vite 前端热更新，浏览器打开 http://127.0.0.1:4175）
npm run dev:web

# 桌面端一键开发模式（自动启动 Vite 前端热更新 + Wails v3 桌面窗口）
npm run dev:desktop

# 如需自定义端口或数据目录，可通过 -- 透传参数：
# npm run dev:web -- --port 18476 --frontend-port 4176 --data /tmp/refolio-dev
# npm run dev:desktop -- --data /tmp/refolio-dev
```

> 如需单独启动前端 Vite 开发服务器（自动代理 `/api` 与 `/site` 到本地后端），仍可运行 `npm run dev:studio`。

---

## 开发与校验

```bash
# 类型检查（packages/core + packages/ui + plugin + studio/frontend）
npm run typecheck

# 运行全部 TypeScript 单元测试（Vitest）
npm test

# 运行 Go 后端集成测试（SQLite/FTS5 + Blob + 配对鉴权 + 流式 ZIP + 配置兼容）
npm run test:go

# 全量生产构建（运行时 + Studio 前端 + Refolio Clipper 扩展）
npm run build
```

### 仓库结构

```text
.
├── packages/
│   ├── core/                # 共享 TS 核心（契约、解析、DIL 运行时、MDX/Markdown/HTML 导出生成）
│   └── ui/                  # 共享 shadcn/ui + Base UI 组件原语
├── plugin/                  # Refolio Clipper（Chrome MV3 采集扩展）
│   ├── entrypoints/         # background / content / sidepanel / sandbox
│   ├── public/icon/         # 扩展图标资产
│   └── src/extension/       # 采集适配器与 Refolio 自动发现/配对/推送客户端
├── studio/                  # Refolio 核心（Wails v3 桌面端 + Go 远程服务端 + React 前端）
│   ├── build/               # 源图标、macOS Info.plist 与 Linux .desktop 打包模板
│   ├── cmd/desktop/         # Wails v3 桌面壳（单实例唤醒、Dock 重开、托盘、日志落盘、原生保存）
│   ├── cmd/server/          # 远程无头服务端（支持 -tags embed_webui 嵌入前端）
│   ├── internal/            # 纯 Go 后端（SQLite/FTS5、Blob 去重存储、REST API、鉴权、流式 ZIP）
│   ├── frontend/            # React + Vite 三栏编排工作台
│   └── Dockerfile           # 远程自托管容器镜像
├── scripts/                 # 桌面端原生打包与服务端构建脚本
├── docs/                    # 架构设计文档
├── .github/workflows/       # CI 与跨平台 Release 工作流
├── PRIVACY.md               # 隐私政策
├── CHANGELOG.md             # 变更日志
└── LICENSE                  # MIT 开源协议
```

---

## 隐私与安全

**Refolio** 与 **Refolio Clipper** 遵循本地优先与零遥测原则：
- 不收集、不统计、不向任何第三方服务器上传你的对话内容、素材或登录凭据；
- 仅在你主动操作受支持页面时读取当前会话并离线下载图片，或推送至你明确授权的本地/自托管 Refolio 实例；
- 完整说明见 [PRIVACY.md](./PRIVACY.md)。

---

## License

[MIT](./LICENSE) © 2026 devloom1024
