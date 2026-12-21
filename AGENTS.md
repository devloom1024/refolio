# AGENTS.md

Project instructions and Web Platform standards for **Refolio** (`packages/core`, `packages/ui`, `plugin`, `studio/frontend`, `studio`).

## Workspace Structure & Verification Commands

- `packages/core`: Shared TypeScript models, parsers, DIL interactive runtime, and export generators (including offline HTML & MDX runtimes built via `npm run build:runtime`).
- `packages/ui`: Shared shadcn/ui component library built on **Base UI** (`@base-ui/react`, `base-nova` style) for both `plugin` and `studio/frontend`.
- `plugin`: Chrome MV3 extension built with WXT + React 19 + Tailwind CSS v4.
- `studio/frontend`: Local/Remote/Desktop Web Studio built with Vite + React 19 + Tailwind CSS v4 (embedded into the Go/Wails v3 desktop & server binaries under `studio/`).
- `studio`: Go HTTP API server and Wails v3 macOS/desktop wrapper.

Run verification before completing changes:
- `npm run build:runtime` (whenever `packages/core/src/runtime` or `packages/core/src/core/dil-runtime.tsx` changes)
- `npm run typecheck`
- `npm test`
- `npm run build`

## Shared UI Component Governance (`packages/ui` — shadcn + Base UI)

- **Single Source of Truth:** Shared UI primitives for `plugin/` and `studio/frontend/` MUST be imported from `@refolio/ui/components/*` (`packages/ui/src/components/ui/`), backed by **Base UI** (`@base-ui/react`) and installed via the shadcn CLI (`npx shadcn@latest add <component>` from `packages/ui/`). Do NOT duplicate primitive UI components inside `plugin/src/components/` or `studio/frontend/src/components/`.
- **Directory Protection (`packages/ui/src/components/ui/`):** Treat `packages/ui/src/components/ui/` as **CLI-managed / read-only by default**:
  - Do NOT add business logic, domain state, or ad-hoc hand-rolled rewrites inside `packages/ui/src/components/ui/`.
  - To add or upgrade primitives, use `npx shadcn@latest add ...` in `packages/ui/`.
  - Both apps import `@refolio/ui/styles.css` for the shared Nova Neutral theme, dark variant, and Tailwind source scanning. Update shared tokens in `packages/ui/src/styles.css`, keeping dark values inside `@variant dark` so the tokens and `dark:` utilities follow the same color scheme. Keep app-specific styles in each app's stylesheet.
  - For app-specific composition (e.g., `ConfirmDialog`, `QuickInitModal`, `ExportModal`), build wrapper components under `studio/frontend/src/components/` or `plugin/src/components/` composing primitives from `@refolio/ui/components/*`.
- **Boundary with `packages/core`:** `packages/core` (the offline exported HTML & MDX runtime) MUST NOT import `@base-ui/react` or `packages/ui`. It must stay lightweight and zero-external-CDN, using native Web Platform primitives (`<dialog>`, `Element.setHTML()`, `<th scope="col">`, `file://` clipboard fallback, etc.).
- Import shared document content from `@refolio/core/content` and the DIL renderer from `@refolio/core/dil`. Keep message roles, trimming, and document chrome in host adapters. Embedded renderers load `DIL_CONTENT_CSS` from `@refolio/core/dil/styles` and inherit the host's `color-scheme`. Standalone readers use `DIL_RUNTIME_CSS` to supply their own system default.
- Studio and the Plugin sandbox opt into the shared `@refolio/ui/dil-controls` adapter through `DilControlsProvider`. Keep the provider out of Site and the standalone export runtimes so their DIL controls use the native fallback.

## Browser Support Policy

This repository targets **three distinct web runtimes**. Apply feature fallbacks according to the target package rather than using one-size-fits-all polyfills:

1. **`plugin/` (Chrome MV3 Extension — SidePanel & Sandbox)**
   - **Target:** Modern Chromium (Chrome 134+ / MV3).
   - **Policy:** Allow Baseline Newly Available and Chromium-supported modern APIs (`popover`, `position-area`, `field-sizing: content`, `light-dark()`, `scheduler.yield()`, `AbortSignal.timeout()`, `<dialog closedby>`, `Origin.from()`) directly without external polyfills. Always feature-detect APIs that may be absent in unit-test environments (`jsdom`) or restricted contexts.

2. **`studio/frontend/` (Wails v3 Desktop & Local/Remote Web Studio)**
   - **Target:** Modern Chromium, Firefox, and **Safari / macOS WKWebView** (Wails v3 desktop renders inside system WKWebView).
   - **Policy:** Allow Baseline Widely Available and Newly Available features; for features lacking Safari/WKWebView support (`<dialog closedby>`, Sanitizer API `Element.setHTML()`, `scheduler.yield()`, `KeyboardEvent.isComposing` Safari event-ordering quirk, `scrollbar-color` on older WebKit), provide lightweight custom fallbacks (<= 25 lines, zero external CDN dependencies) or progressive enhancement via `@supports` / feature detection.

3. **`packages/core` (Offline Exported HTML & MDX Runtime)**
   - **Target:** Arbitrary end-user browsers (Chrome, Safari, Firefox, Edge, mobile) opened both over HTTP(S) and **`file://`** local origins, with **zero external network/CDN dependencies**.
   - **Policy:** Base functionality must follow Baseline Widely Available with progressive enhancement. Never rely on external CDN imports or dynamic chunk fetches for offline single-file HTML exports. Always include:
     - `file://`-safe clipboard fallback (`document.execCommand('copy')` only when `navigator.clipboard.writeText` is unavailable or rejected).
     - Lightweight Safari/cross-browser fallbacks for `<dialog closedby>` light dismiss and HTML/SVG sanitization.

## Web Platform & UI Conventions

- **Dialogs & Overlays:**
  - In `studio/frontend/` and `plugin/`: use shared Base UI shadcn primitives (`Dialog`, `AlertDialog`, `Popover`, `Tabs`, `Progress`) from `@refolio/ui/components/*` (never `window.confirm` or hand-rolled `fixed inset-0` `<div>` backdrops).
  - In `packages/core/` (offline HTML runtime): use native `<dialog>` + `showModal()` (never redundant `role="dialog"` or `aria-modal`), with `aria-labelledby`, `autofocus`, `overscroll-behavior: contain` on `dialog:modal` and `dialog::backdrop`, and `closedby="any"` (+ pointer bounds fallback for Safari).
- **Dropdowns & Popovers:** Prefer `popover="auto"` over full-screen invisible backdrop `<div>`s; gate CSS Anchor Positioning (`position-area`, `inset: auto`) inside `@supports (position-area: block-end)`.
- **IME-Safe Keyboard Handling:** Wrap single-line submit inputs in `<form onSubmit>` when possible. Any custom `keydown` handler checking `event.key === "Enter"` on text inputs/textareas MUST guard with `if (event.nativeEvent.isComposing || event.keyCode === 229) return;`.
- **HTML/SVG Sanitization:** Never sanitize untrusted HTML/SVG/MathML solely with regex. Prefer native `Element.setHTML()` when available, backed by a strict DOM/allowlist sanitizer that strips unsafe elements (`script`, `foreignObject`, `iframe`, `object`, `embed`, `animate`, `set`, etc.), `on*` event attributes, and unsafe URL schemes (`javascript:`, `vbscript:`, non-image `data:`).
- **Cross-Frame Messaging:** Never trust `window` `message` events without checking `event.source` and/or origin (use `Origin.from(event)` pinning when available, with `event.source` fallback for opaque sandboxed iframes).
- **Accessibility & Motion:**
  - Use native interactive elements (`<button>`, `<progress>`, `<label for>`) instead of clickable `<div>`/`<span>`.
  - Never hide focusable actions with `display: none` until hover (`hidden group-hover:flex`); reveal on both `:hover` and `:focus-within`.
  - Keep `:focus-visible` outlines visible and high-contrast; respect `prefers-reduced-motion` (`motion-safe:` / `@media (prefers-reduced-motion: reduce)`).
  - Keep unlayered resets inside `@layer base` when using Tailwind CSS v4.
