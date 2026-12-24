# Refolio

English | [简体中文](./README.md)

**Refolio** is a local-first **multi-source content studio and offline rich publisher**, consisting of the **Refolio Desktop App / Self-Hosted Server (Wails v3 + Go + SQLite/FTS5)** and **Refolio Clipper (Chrome MV3 extension)**.

It captures rich interactive conversations (currently ChatGPT `/c/*`, Projects/GPTs `/g/*/c/*`, `/share/*`, and batch tabs/URLs, with architecture ready to expand to Claude Code, other AI tools, and arbitrary web pages), stores them in a unified local SQLite + SHA-256 Blob library (`~/.refolio`), lets you curate atomic blocks (`Project → Section → Page → Block`), and publishes **lossless source packages (`*-source.zip`), offline interactive HTML, VS Code MDX, and Obsidian-native Markdown bundles**.

---

## Key Features

- **Native Desktop App (`Refolio.app` / `Refolio.exe`) & Self-Hosted Server (`refolio-server`)**  
  One pure-Go backend (SQLite WAL + FTS5 full-text search + content-addressed Blob deduplication + streaming ZIP packer) powers both a native Wails v3 desktop app (no terminal popup on launch, single-instance window focus, macOS Dock reopen, menu bar tray icon, native Save dialogs) and a single-binary / Docker self-hosted server.
- **Slim Browser Clipper (`Refolio Clipper`) with Local Auto-Discovery**  
  Reads full conversation trees and `model_dil_v2` / `source.dil` interactive payloads directly from same-origin JSON endpoints with DOM fallback; auto-discovers local Refolio on `127.0.0.1:18475-18479` with one-click pairing, or falls back offline to `*-source.zip`.
- **Faithful Interactive DIL Runtime & Visual Charts**  
  Built-in React `DilRenderer` executes interactive experiments (sliders, buttons, radio/checkboxes, segmented controls, dynamic SVGs) and rich visual layouts (horizontal bar charts, flowcharts, steppers, Bento galleries with lightbox), styled for light and dark themes.
- **Idiomatic Markdown-First MDX for VS Code (Zero `npm install`)**  
  Splits payloads into clean native Markdown + standalone `.svg` files + lightweight `<InteractiveWidget data={widgetN} />` islands with a precompiled pure-JS `runtime/components.js`.
- **Obsidian-Native Markdown Bundles**  
  Reuses the same AST splitter to produce clean JSX-free `.md` files with `$...$` / `$$...$$` LaTeX math, external `./assets/svg/*.svg` diagrams, GFM tables, and native Obsidian `> [!note]` callouts.

---

## Export Formats

| Format | Filename | Best For | How to Open |
| :--- | :--- | :--- | :--- |
| **Source Package** | `<title>-source.zip` | Lossless backup, multi-session merging, and re-editing | Drag directly into **Refolio** |
| **HTML Bundle** | `<title>-html.zip` | 100% offline archival & sharing with full interactivity | Unzip and double-click `index.html` |
| **MDX Bundle** | `<title>-mdx.zip` | VS Code MDX Preview, Next.js / Astro / Docusaurus docs | Open folder in VS Code with `MDX Preview` (Trusted Mode) |
| **Markdown Bundle** | `<title>-markdown.zip` | Obsidian / Typora offline knowledge base | Unzip into your Obsidian Vault and open `conversation.md` / `index.md` |
| **Markdown** | `<title>.md` | Quick plain-text / lightweight archival | Any Markdown editor |

Studio accepts Clipper source packages, Studio workspace project packages (both `*-source.zip`), and conversation JSON files. Project packages contain `projects/<slug>/project.yaml`, MDX pages, and associated assets. Choose the source package for future editing.

---

## Quick Start

### 1. Refolio Desktop App

Download from [Releases](https://github.com/devloom1024/refolio/releases) (`refolio-*-macos-arm64.dmg` / `refolio-*-windows-amd64.zip`), or build from source (requires Node.js 20+ and Go 1.26+):

```bash
npm install

# Builds native GUI bundle:
# - macOS:   studio/bin/Refolio.app
# - Windows: studio/bin/Refolio.exe (no console window)
# - Linux:   studio/bin/refolio + refolio.desktop
npm run build:desktop

# Optional macOS DMG installer
npm run package:dmg
```

Data is stored in `~/.refolio` by default.

### 2. Refolio Clipper Chrome Extension

Download `refolio-clipper-*-chrome-mv3.zip` from [Releases](https://github.com/devloom1024/refolio/releases), or build locally with `npm run build:plugin` (`plugin/.output/chrome-mv3`), then load unpacked in `chrome://extensions`.

### 3. Self-Hosted Server & Docker

```bash
npm run build:server
REFOLIO_MODE=remote REFOLIO_HOST=0.0.0.0 REFOLIO_PORT=18475 REFOLIO_AUTH_TOKEN="rfl_your_secret_token" \
  ./studio/bin/refolio-server

# Or Docker
docker build -f studio/Dockerfile -t refolio-server .
docker run -d -p 18475:18475 -v refolio-data:/data -e REFOLIO_AUTH_TOKEN="rfl_your_secret_token" refolio-server
```

### 4. Local Development (Hot Reload)

```bash
# One-command Web Studio dev mode (Go local API server + Vite HMR at http://127.0.0.1:4175)
npm run dev:web

# One-command Desktop dev mode (Vite HMR + Wails v3 desktop window)
npm run dev:desktop

# Optional custom port / data directory:
# npm run dev:web -- --port 18476 --frontend-port 4176 --data /tmp/refolio-dev
```

> Frontend-only Vite dev server remains available via `npm run dev:studio`.

---

## Verification & Testing

```bash
npm run typecheck
npm test
npm run test:go
npm run build
```

---

## Privacy & Security

**Refolio** and **Refolio Clipper** run **100% locally**:
- Zero telemetry, zero analytics, and zero third-party data transmission;
- See [PRIVACY.md](./PRIVACY.md) for full details.

---

## License

[MIT](./LICENSE) © 2026 devloom1024
