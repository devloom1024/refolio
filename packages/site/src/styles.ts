import { DIL_CONTENT_CSS } from "@refolio/core/dil/styles";
import type { SiteThemePreset } from "@core/contracts";
import { buildSiteThemeCss } from "./theme";

export const SITE_PROSE_CSS = `
/* ---------- Prose & Blocks (Shared by Published Site & Studio MDX Preview) ---------- */
.site-prose {
  display: flex;
  flex-direction: column;
  gap: var(--site-prose-gap, 14px);
  min-width: 0;
  color: var(--site-text, var(--dil-text));
  font-size: var(--site-prose-size, 15px);
  line-height: var(--site-prose-leading, 1.72);
  overflow-wrap: anywhere;
}

.site-prose > .site-block {
  min-width: 0;
}

.site-block-md {
  display: flex;
  flex-direction: column;
  gap: var(--site-prose-gap, 14px);
  min-width: 0;
}

.site-dil-mounted[hidden],
.site-dil-fallback[hidden] {
  display: none;
}

.site-dil-text > summary {
  margin-block: 0.75rem;
  color: var(--site-text-secondary, var(--dil-muted));
  cursor: pointer;
}

.site-prose p {
  margin: 0;
}

.site-prose ul,
.site-prose ol {
  margin: 0;
  padding-left: 20px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.site-prose ul {
  list-style-type: disc;
}

.site-prose ol {
  list-style-type: decimal;
}

.site-prose ul ul {
  list-style-type: circle;
  margin-top: 4px;
}

.site-prose ol ol {
  list-style-type: lower-alpha;
  margin-top: 4px;
}

.site-prose li {
  margin: 0;
}

.site-prose li > p + p {
  margin-top: 6px;
}

.site-prose hr {
  border: 0;
  border-top: 1px solid var(--site-border, var(--dil-border));
  margin: 8px 0;
  width: 100%;
}

.site-prose .site-heading {
  position: relative;
  margin: 12px 0 0;
  font-family: var(--site-font-display, inherit);
  color: var(--site-text, var(--dil-title));
  font-weight: 600;
  line-height: 1.38;
  letter-spacing: -0.012em;
  text-wrap: balance;
}

.site-prose > .site-heading:first-child,
.site-block-md > .site-heading:first-child {
  margin-top: 0;
}

.site-prose h1.site-heading {
  font-size: 22px;
}

.site-prose h2.site-heading {
  font-size: 19px;
  margin-top: 14px;
}

.site-prose h3.site-heading {
  font-size: 16.5px;
  margin-top: 10px;
}

.site-prose h4.site-heading,
.site-prose h5.site-heading,
.site-prose h6.site-heading {
  font-size: 15px;
  margin-top: 6px;
}

.site-heading-anchor {
  margin-left: 8px;
  font-size: 0.85em;
  text-decoration: none;
  color: var(--site-text-muted, var(--dil-subtle));
  opacity: 0;
  transition: opacity 0.15s ease, color 0.15s ease;
}

.site-heading:hover .site-heading-anchor,
.site-heading:focus-within .site-heading-anchor {
  opacity: 1;
}

.site-heading-anchor:hover {
  color: var(--site-accent, var(--dil-accent));
}

.site-prose .site-link {
  color: var(--site-accent, var(--dil-accent));
  text-decoration: underline;
  text-underline-offset: 3px;
}

.site-prose .site-inline-code {
  font-family: var(--site-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 0.88em;
  padding: 1px 6px;
  border-radius: 6px;
  background: var(--site-inline-code-bg, var(--dil-surface-3));
}

.site-code-block {
  border: 1px solid var(--site-border, var(--dil-border));
  border-radius: var(--site-radius, 12px);
  overflow: hidden;
  background: var(--site-code-bg, var(--dil-surface));
}

.site-code-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 7px 12px;
  border-bottom: 1px solid var(--site-border, var(--dil-border));
  background: var(--site-bg-subtle, var(--dil-surface));
  font-size: 12px;
  color: var(--site-text-muted, var(--dil-muted));
}

.site-code-lang {
  font-family: var(--site-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
}

.site-copy-btn {
  border: 1px solid var(--site-border, var(--dil-border));
  background: var(--site-surface, var(--dil-card-bg));
  color: var(--site-text-secondary, var(--dil-muted));
  border-radius: 6px;
  padding: 2px 8px;
  font-size: 11.5px;
  cursor: pointer;
}

.site-copy-btn:hover {
  color: var(--site-text, var(--dil-text));
  border-color: var(--site-border-strong, var(--dil-border-strong));
}

.site-code-pre {
  margin: 0;
  padding: 12px 14px;
  overflow-x: auto;
  overflow-y: hidden;
  font-family: var(--site-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 13px;
  line-height: 1.58;
}

/* Code highlight tokens */
.tok-keyword { color: light-dark(#7c3aed, #c4b5fd); font-weight: 500; }
.tok-string { color: light-dark(#047857, #6ee7b7); }
.tok-number, .tok-literal { color: light-dark(#b45309, #fcd34d); }
.tok-comment { color: light-dark(#64748b, #6b7280); font-style: italic; }
.tok-fn { color: light-dark(#1d4ed8, #93c5fd); }
.tok-type, .tok-key { color: light-dark(#0e7490, #67e8f9); }

.site-prose .site-blockquote {
  margin: 0;
  padding: 4px 14px;
  border-left: 3px solid var(--site-border-strong, var(--dil-border-strong));
  color: var(--site-text-secondary, var(--dil-muted));
  font-size: 14px;
}

.site-prose .site-blockquote p + p {
  margin-top: 8px;
}

.site-callout {
  padding: 12px 14px;
  border-radius: var(--site-radius, 12px);
  border: 1px solid var(--site-border, var(--dil-border));
  border-left: 3px solid var(--site-accent, var(--dil-accent));
  background: var(--site-bg-subtle, var(--dil-surface));
}

.site-callout-tip { border-left-color: #10b981; }
.site-callout-info { border-left-color: #3b82f6; }
.site-callout-warning { border-left-color: #f59e0b; }

.site-callout-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--site-text, var(--dil-title));
  margin-bottom: 4px;
}

.site-callout-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 14px;
}

.site-table-wrap {
  overflow-x: auto;
  overflow-y: hidden;
  max-width: 100%;
}

.site-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
}

.site-table th,
.site-table td {
  padding: 9px 10px;
  border-bottom: 1px solid var(--site-border, var(--dil-border));
  text-align: left;
  vertical-align: middle;
}

.site-table th {
  font-weight: 600;
  font-size: 14px;
  color: var(--site-text, var(--dil-title));
  border-bottom-color: var(--site-border, var(--dil-border));
  word-break: keep-all;
}

.site-table th:first-child,
.site-table td:first-child {
  min-width: 6.5em;
}

.site-math-block {
  overflow-x: auto;
  overflow-y: hidden;
  padding: 6px 4px;
  text-align: center;
}

.site-math-block .katex-display {
  margin: 0;
}

.site-figure,
.site-svg-figure,
.site-gallery {
  margin: 0;
}

.site-lightbox-trigger {
  display: block;
  width: 100%;
  padding: 0;
  border: 1px solid var(--site-border, var(--dil-border));
  border-radius: var(--site-radius, 12px);
  overflow: hidden;
  background: var(--site-bg-subtle, var(--dil-surface));
  cursor: zoom-in;
}

.site-lightbox-trigger img,
.site-inline-img {
  display: block;
  max-width: 100%;
  height: auto;
  margin: 0 auto;
}

.site-figcaption {
  margin-top: 8px;
  font-size: 12.5px;
  color: var(--site-text-muted, var(--dil-muted));
  text-align: center;
}

.site-gallery-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px;
}

.site-gallery-stack .site-gallery-grid {
  grid-template-columns: 1fr;
}

.site-gallery-item {
  margin: 0;
}

.site-svg-figure {
  border: 1px solid var(--site-border, var(--dil-border));
  border-radius: var(--site-radius, 12px);
  padding: 16px;
  background: var(--site-surface, var(--dil-card-bg));
}

.site-svg-title {
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 10px;
  color: var(--site-text-secondary, var(--dil-muted));
}

.site-svg-inner {
  overflow-x: auto;
  overflow-y: hidden;
  display: flex;
  justify-content: center;
}

.site-svg-inner svg {
  max-width: 100%;
  height: auto;
}

/* ---------- DIL Interactive Island (Borderless Embed) ---------- */
.site-dil-embed {
  min-width: 0;
}

.site-dil-embed .dil-root {
  font-family: var(--site-font-sans, inherit);
}

.site-dil-island {
  min-width: 0;
}

.site-dil-fallback {
  padding: 12px 14px;
  border: 1px dashed var(--site-border, var(--dil-border));
  border-radius: var(--site-radius, 12px);
  background: var(--site-bg-subtle, var(--dil-surface));
}

@media (max-width: 640px) {
  .site-table th,
  .site-table td {
    padding: 8px 10px;
    font-size: 13.5px;
  }
}
`;

export const SITE_THEME_CSS = `
:root {
  color-scheme: light dark;
  --site-bg: light-dark(#ffffff, #15181c);
  --site-bg-subtle: light-dark(#f4f5f6, #0f1114);
  --site-sidebar-bg: light-dark(#fafbfc, #121519);
  --site-surface: light-dark(#ffffff, #1b1f25);
  --site-surface-hover: light-dark(#eef1f3, #22262e);
  --site-border: light-dark(rgba(22, 25, 29, 0.08), rgba(236, 239, 244, 0.09));
  --site-border-strong: light-dark(rgba(22, 25, 29, 0.16), rgba(236, 239, 244, 0.18));
  --site-scrollbar-thumb: light-dark(#8b949e, #76808d);
  --site-text: light-dark(#16191d, #eceff4);
  --site-text-secondary: light-dark(#4b5563, #a3adb9);
  --site-text-muted: light-dark(#64707d, #838e9b);
  --site-accent: light-dark(#1e6b5a, #43b39a);
  --site-accent-fg: light-dark(#ffffff, #091915);
  --site-accent-soft: light-dark(rgba(30, 107, 90, 0.09), rgba(67, 179, 154, 0.14));
  --site-code-bg: light-dark(#f4f5f6, #111419);
  --site-inline-code-bg: light-dark(rgba(22, 25, 29, 0.06), rgba(236, 239, 244, 0.09));
  --site-shadow: light-dark(0 1px 2px rgba(22, 25, 29, 0.04), 0 1px 2px rgba(0, 0, 0, 0.35));
  --site-shadow-lg: light-dark(0 20px 50px rgba(22, 25, 29, 0.14), 0 24px 60px rgba(0, 0, 0, 0.55));
  --site-font-sans: "Inter", -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif;
  --site-font-display: var(--site-font-sans);
  --site-font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  --site-heading-weight: 750;
  --site-safe-top: env(safe-area-inset-top, 0px);
  --site-safe-bottom: env(safe-area-inset-bottom, 0px);
  --site-safe-left: env(safe-area-inset-left, 0px);
  --site-safe-right: env(safe-area-inset-right, 0px);
  --site-header-h: 54px;
  --site-reader-nav-h: 0px;
  --site-content-width: 760px;
  --site-prose-size: 15px;
  --site-prose-leading: 1.72;
  --site-prose-gap: 14px;
  --site-layout-width: 1440px;
  --site-page-gutter: clamp(20px, 4vw, 48px);
  --site-sidebar-w: 264px;
  --site-toc-w: 220px;
  --site-radius: 10px;
}

:root:has(> head > meta[name="color-scheme"][content="dark"]) {
  color-scheme: dark;
}

:root:has(> head > meta[name="color-scheme"][content="light"]) {
  color-scheme: light;
}

[data-site-theme="editorial"] {
  --site-bg: light-dark(#faf8f4, #141311);
  --site-bg-subtle: light-dark(#f3efe7, #1a1815);
  --site-sidebar-bg: var(--site-bg);
  --site-surface: light-dark(#fdfcf9, #1d1b17);
  --site-surface-hover: light-dark(#ece6db, #26231e);
  --site-border: light-dark(rgba(54, 46, 36, 0.10), rgba(242, 236, 224, 0.10));
  --site-border-strong: light-dark(rgba(54, 46, 36, 0.18), rgba(242, 236, 224, 0.18));
  --site-scrollbar-thumb: light-dark(#877d70, #8a8173);
  --site-text: light-dark(#1e1b17, #f1ece2);
  --site-text-secondary: light-dark(#564e44, #bab1a3);
  --site-text-muted: light-dark(#786f62, #918779);
  --site-code-bg: light-dark(#f2eee6, #181613);
  --site-font-display: "Songti SC", "Noto Serif SC", Georgia, Cambria, "Times New Roman", serif;
  --site-heading-weight: 700;
  --site-content-width: 720px;
  --site-prose-size: 16px;
  --site-prose-leading: 1.9;
  --site-prose-gap: 18px;
  --site-sidebar-w: 236px;
  --site-toc-w: 212px;
  --site-radius: 6px;
}

/* Bridge DIL interactive tokens to active site theme & custom theme overrides */
:root[data-site-theme] {
  --dil-bg: var(--site-bg);
  --dil-card-bg: var(--site-surface);
  --dil-surface: var(--site-bg-subtle);
  --dil-surface-2: var(--site-bg-subtle);
  --dil-surface-3: var(--site-surface-hover);
  --dil-hover: var(--site-surface-hover);
  --dil-text: var(--site-text);
  --dil-title: var(--site-text);
  --dil-muted: var(--site-text-secondary);
  --dil-subtle: var(--site-text-muted);
  --dil-border: var(--site-border);
  --dil-border-strong: var(--site-border-strong);
  --dil-primary-bg: var(--site-accent);
  --dil-primary-fg: var(--site-accent-fg);
  --dil-accent: var(--site-accent);
  --dil-accent-bg: var(--site-accent-soft);
  --dil-accent-border: color-mix(in srgb, var(--site-accent) 45%, transparent);
  --dil-accent-fg: var(--site-accent);
}

*, *::before, *::after {
  box-sizing: border-box;
}

html {
  scroll-behavior: smooth;
  scroll-padding-top: calc(var(--site-safe-top) + var(--site-header-h) + var(--site-reader-nav-h) + 16px);
  background: var(--site-bg);
  color: var(--site-text);
  accent-color: var(--site-accent);
  scrollbar-width: thin;
  scrollbar-color: var(--site-scrollbar-thumb) var(--site-bg);
  font-family: var(--site-font-sans);
  -webkit-font-smoothing: antialiased;
}

@supports not (scrollbar-color: auto) {
  html {
    scrollbar-width: auto;
  }
  html::-webkit-scrollbar {
    width: 8px;
    height: 8px;
  }
  html::-webkit-scrollbar-track {
    background: var(--site-bg);
  }
  html::-webkit-scrollbar-thumb {
    background: var(--site-scrollbar-thumb);
    border-radius: 999px;
  }
}

@media (prefers-reduced-motion: reduce) {
  html {
    scroll-behavior: auto;
  }
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}

body {
  margin: 0;
  min-height: 100vh;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  background: var(--site-bg);
  color: var(--site-text);
  line-height: 1.72;
  font-size: 15.5px;
}

a {
  color: inherit;
}

:focus-visible {
  outline: 2px solid var(--site-accent);
  outline-offset: 2px;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

/* ---------- Top Header ---------- */
.site-header {
  position: sticky;
  top: 0;
  z-index: 30;
  padding-top: var(--site-safe-top);
  padding-inline: var(--site-safe-left) var(--site-safe-right);
  border-bottom: 1px solid var(--site-border);
  background: color-mix(in srgb, var(--site-bg) 90%, transparent);
  backdrop-filter: blur(12px);
}

/* Progressive enhancement: hairline reading progress bar under header */
@supports (animation-timeline: scroll(root block)) {
  .site-header::after {
    content: "";
    position: absolute;
    left: 0;
    right: 0;
    bottom: -1px;
    height: 2px;
    background: var(--site-accent);
    transform-origin: 0 50%;
    transform: scaleX(0);
    animation: site-read-progress linear both;
    animation-timeline: scroll(root block);
    pointer-events: none;
  }
  @keyframes site-read-progress {
    to { transform: scaleX(1); }
  }
}

.site-header-inner {
  max-width: 1400px;
  height: var(--site-header-h);
  margin: 0 auto;
  padding: 0 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.site-brand-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.site-brand {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  font-family: var(--site-font-display);
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.01em;
  text-decoration: none;
  color: var(--site-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.site-brand-mark {
  width: 24px;
  height: 24px;
  border-radius: 6px;
  background: var(--site-accent);
  color: var(--site-accent-fg, #ffffff);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 800;
  flex-shrink: 0;
}

.site-theme-logo {
  inline-size: 28px;
  block-size: 28px;
  flex: none;
  object-fit: contain;
  border-radius: 6px;
}

.site-theme-cover {
  display: block;
  max-inline-size: 100%;
  max-block-size: 320px;
  width: 100%;
  aspect-ratio: 3 / 1;
  object-fit: cover;
  border-radius: var(--site-radius);
  margin-block-end: 24px;
}

.site-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.site-nav-links {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-right: 6px;
}

.site-nav-links a {
  font-size: 13.5px;
  color: var(--site-text-secondary);
  text-decoration: none;
  transition: color 0.15s ease;
}

.site-nav-links a:hover {
  color: var(--site-text);
}

.site-icon-btn,
.site-search-trigger {
  height: 34px;
  border: 1px solid var(--site-border);
  border-radius: 9px;
  background: var(--site-surface);
  color: var(--site-text-secondary);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: 13px;
  padding: 0 10px;
  transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.site-icon-btn {
  width: 34px;
  padding: 0;
}

.site-nav-trigger {
  display: none;
  flex: none;
  border-color: transparent;
  background: transparent;
  color: var(--site-text);
}

.site-nav-trigger:hover {
  background: var(--site-surface-hover);
  border-color: transparent;
}

.site-icon-btn:hover,
.site-search-trigger:hover {
  background: var(--site-surface-hover);
  border-color: var(--site-border-strong);
  color: var(--site-text);
}

.site-search-kbd {
  font-family: var(--site-font-mono);
  font-size: 11px;
  padding: 1px 5px;
  border-radius: 5px;
  border: 1px solid var(--site-border);
  background: var(--site-bg-subtle);
  color: var(--site-text-muted);
}

.site-reader-actions {
  display: none;
}

.site-outline-trigger {
  appearance: none;
  width: 100%;
  height: 38px;
  padding: 0 14px;
  border: 0;
  background: transparent;
  color: var(--site-text);
  font: inherit;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  cursor: pointer;
  transition: background 0.14s ease;
}

.site-outline-trigger:hover,
.site-outline-trigger:active {
  background: var(--site-surface-hover);
}

.site-outline-current-wrap {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.site-outline-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--site-accent);
  opacity: 0.85;
  flex: none;
}

.site-outline-current {
  font-size: 13px;
  font-weight: 500;
  color: var(--site-text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: left;
}

.site-outline-action {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--site-accent);
}

.site-outline-action svg {
  transition: transform 0.2s cubic-bezier(0.32, 0.72, 0, 1);
}

.site-outline-trigger[aria-expanded="true"] .site-outline-action svg {
  transform: rotate(180deg);
}

/* Color scheme icon branching without requiring JS */
.site-theme-icon-light { display: none; }
.site-theme-icon-dark { display: inline-flex; }

@media (prefers-color-scheme: dark) {
  .site-theme-icon-light { display: inline-flex; }
  .site-theme-icon-dark { display: none; }
}
:root:has(> head > meta[name="color-scheme"][content="dark"]) .site-theme-icon-light { display: inline-flex; }
:root:has(> head > meta[name="color-scheme"][content="dark"]) .site-theme-icon-dark { display: none; }
:root:has(> head > meta[name="color-scheme"][content="light"]) .site-theme-icon-light { display: none; }
:root:has(> head > meta[name="color-scheme"][content="light"]) .site-theme-icon-dark { display: inline-flex; }

/* ---------- Portal / Home ---------- */
.site-home-main {
  flex: 1 0 auto;
  width: 100%;
  max-width: 1104px;
  margin: 0 auto;
  padding: 40px var(--site-page-gutter) 64px;
}

.site-course-home {
  max-width: 960px;
  padding: 32px var(--site-page-gutter) 72px;
}

.site-course-main {
  min-width: 0;
  width: 100%;
  max-width: var(--site-content-width);
  margin-inline: auto;
}

.site-course-nav {
  margin-bottom: 20px;
}

.site-course-back {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: var(--site-text-muted);
  text-decoration: none;
  transition: color 0.15s ease;
}

.site-course-back:hover {
  color: var(--site-accent);
}

.site-course-stats {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--site-text-muted);
}

.site-outline-section:target h2 {
  color: var(--site-accent);
}

.site-hero {
  margin-bottom: 36px;
}

.site-project-heading {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.site-project-heading :is(h1, h2) {
  min-width: 0;
  overflow-wrap: anywhere;
}

.site-project-logo {
  flex: none;
  inline-size: 2.5rem;
  block-size: 2.5rem;
  object-fit: contain;
  border-radius: 0.625rem;
}

.site-project-initial {
  display: grid;
  place-items: center;
  background: color-mix(in srgb, currentColor 8%, transparent);
  font-size: 1rem;
  font-weight: 650;
}

.site-hero h1 {
  margin: 0;
  font-family: var(--site-font-display);
  font-size: clamp(28px, 4vw, 40px);
  font-weight: var(--site-heading-weight);
  line-height: 1.18;
  letter-spacing: -0.025em;
}

.site-hero-desc {
  margin: 12px 0 0;
  max-width: 660px;
  font-size: 16px;
  color: var(--site-text-secondary);
}

.site-tag-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 24px 0 28px;
}

.site-tag-pill {
  border: 1px solid var(--site-border);
  background: var(--site-surface);
  color: var(--site-text-secondary);
  border-radius: 999px;
  padding: 5px 12px;
  font-size: 12.5px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.site-tag-pill:hover {
  border-color: var(--site-border-strong);
  color: var(--site-text);
}

.site-tag-pill[aria-pressed="true"] {
  background: var(--site-accent);
  border-color: var(--site-accent);
  color: var(--site-bg);
}

.site-project-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr));
  gap: 14px;
}

.site-project-grid:has(> .site-project-card:only-child) > .site-project-card {
  max-width: 520px;
}

.site-project-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 14px;
  padding: 16px 18px;
  border-radius: 8px;
  border: 1px solid var(--site-border);
  background: var(--site-surface);
  text-decoration: none;
  box-shadow: var(--site-shadow);
  transition: border-color 0.16s ease, background 0.16s ease;
}

.site-project-card:hover {
  border-color: var(--site-accent);
  background: var(--site-bg-subtle);
}

.site-project-card[hidden] {
  display: none;
}

.site-project-card h2 {
  margin: 0;
  font-family: var(--site-font-display);
  font-size: 18px;
  font-weight: 700;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.site-project-card p {
  margin: 8px 0 0;
  font-size: 13.5px;
  color: var(--site-text-secondary);
  line-height: 1.6;
}

.site-project-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--site-text-muted);
  padding-top: 10px;
  border-top: 1px solid var(--site-border);
}

.site-card-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}

.site-mini-tag {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--site-bg-subtle);
  border: 1px solid var(--site-border);
  color: var(--site-text-secondary);
}

/* ---------- Project Overview & Archival Index Outline ---------- */
.site-project-cta {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-top: 20px;
  padding: 8px 18px;
  border-radius: 8px;
  background: var(--site-accent);
  color: var(--site-accent-fg, #ffffff);
  text-decoration: none;
  font-size: 14px;
  font-weight: 600;
  transition: opacity 0.15s ease;
}

.site-project-cta:hover {
  opacity: 0.9;
}

.site-outline-sections {
  display: flex;
  flex-direction: column;
  gap: 28px;
  margin-top: 36px;
}

.site-outline-section {
  border-top: 1px solid var(--site-border);
  padding-top: 18px;
}

.site-outline-section h2 {
  margin: 0 0 10px;
  font-family: var(--site-font-display);
  font-size: 16px;
  font-weight: 700;
  color: var(--site-text);
}

.site-outline-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.site-outline-list li {
  border-bottom: 1px solid var(--site-border);
}

.site-outline-list a {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  min-height: 44px;
  padding: 10px 4px;
  text-decoration: none;
  font-size: 14px;
  color: var(--site-text);
}

.site-outline-list a span:first-child {
  min-width: 0;
  overflow-wrap: anywhere;
}

.site-outline-list a:hover {
  color: var(--site-accent);
  background: var(--site-bg-subtle);
}

.site-outline-meta {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--site-text-muted);
  white-space: nowrap;
}

/* ---------- 3-Column Tutorial Reader ---------- */
.site-reader-shell {
  flex: 1 0 auto;
  width: 100%;
  max-width: var(--site-layout-width);
  margin: 0 auto;
  display: grid;
  grid-template-columns: var(--site-sidebar-w) minmax(0, 1fr);
  gap: 0;
  align-items: start;
}

.site-reader-shell:is(.has-outline, :has(> .site-toc)) {
  grid-template-columns: var(--site-sidebar-w) minmax(0, 1fr) var(--site-toc-w);
}

.site-sidebar {
  position: sticky;
  top: calc(var(--site-safe-top) + var(--site-header-h) + var(--site-reader-nav-h));
  height: calc(100vh - var(--site-safe-top) - var(--site-header-h) - var(--site-reader-nav-h));
  height: calc(100dvh - var(--site-safe-top) - var(--site-header-h) - var(--site-reader-nav-h));
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: none;
  border-right: 1px solid var(--site-border);
  padding: 24px 16px 36px;
  background: var(--site-sidebar-bg);
}

.site-sidebar-project {
  display: block;
  font-family: var(--site-font-display);
  font-size: 14px;
  font-weight: 700;
  text-decoration: none;
  color: var(--site-text);
  padding: 6px 8px 12px;
  margin-bottom: 10px;
  border-bottom: 1px solid var(--site-border);
  overflow-wrap: anywhere;
}

.site-sidebar-home {
  display: block;
  margin: 0 8px 8px;
  font-size: 12px;
  color: var(--site-text-muted);
  text-decoration: none;
}

.site-sidebar-home:hover,
.site-sidebar-project[aria-current="page"] {
  color: var(--site-accent);
}

.site-sidebar-group {
  margin-bottom: 16px;
}

.site-sidebar-group-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--site-text-muted);
  padding: 4px 10px;
  margin-bottom: 4px;
}

summary.site-sidebar-group-title {
  cursor: pointer;
  overflow-wrap: anywhere;
}

.site-sidebar-links {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.site-sidebar-link {
  display: block;
  padding: 6px 10px;
  border-radius: 7px;
  font-size: 13.5px;
  line-height: 1.45;
  overflow-wrap: anywhere;
  color: var(--site-text-secondary);
  text-decoration: none;
  transition: background 0.14s ease, color 0.14s ease;
}

.site-sidebar-link:hover {
  background: var(--site-surface-hover);
  color: var(--site-text);
}

.site-sidebar-link[aria-current="page"] {
  background: var(--site-accent-soft);
  color: var(--site-accent);
  font-weight: 600;
}

@media (forced-colors: active) {
  .site-sidebar-link[aria-current="page"] {
    outline: 1px solid Highlight;
  }
}

.site-article-wrap {
  min-width: 0;
  padding: 28px var(--site-page-gutter) 72px;
}

.site-article {
  max-width: var(--site-content-width);
  margin: 0 auto;
}

.site-breadcrumbs {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--site-text-muted);
  margin-bottom: 14px;
}

.site-breadcrumbs a {
  text-decoration: none;
}

.site-breadcrumbs a:hover {
  color: var(--site-text);
}

.site-article-header {
  padding-bottom: 16px;
  margin-bottom: 20px;
  border-bottom: 1px solid var(--site-border);
}

.site-article-header h1 {
  margin: 0;
  font-family: var(--site-font-display);
  font-size: clamp(22px, 2.4vw, 28px);
  font-weight: 650;
  line-height: 1.3;
  letter-spacing: -0.018em;
  overflow-wrap: anywhere;
}

[data-site-theme="editorial"] .site-article-header h1 {
  font-size: clamp(24px, 3.2vw, 34px);
  font-weight: var(--site-heading-weight);
  line-height: 1.25;
}

.site-article-summary {
  margin: 10px 0 0;
  font-size: 15px;
  color: var(--site-text-secondary);
}

.site-article-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 12px;
  font-size: 12.5px;
  color: var(--site-text-muted);
}

${SITE_PROSE_CSS}

/* ---------- Prev/Next & Attribution ---------- */
.site-attribution {
  margin-top: 28px;
  padding: 12px 14px;
  border-radius: 10px;
  background: var(--site-bg-subtle);
  border: 1px solid var(--site-border);
  font-size: 12.5px;
  color: var(--site-text-muted);
}

.site-pager {
  margin-top: 40px;
  padding-top: 22px;
  border-top: 1px solid var(--site-border);
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.site-pager-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 14px 16px;
  border-radius: 12px;
  border: 1px solid var(--site-border);
  background: var(--site-surface);
  text-decoration: none;
  transition: border-color 0.15s ease;
}

.site-pager-card:hover {
  border-color: var(--site-accent);
}

.site-pager-next {
  text-align: right;
}

.site-pager-label {
  font-size: 11.5px;
  color: var(--site-text-muted);
}

.site-pager-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--site-text);
}

/* ---------- Right TOC & Scrollspy ---------- */
.site-toc {
  position: sticky;
  top: calc(var(--site-safe-top) + var(--site-header-h));
  height: calc(100vh - var(--site-safe-top) - var(--site-header-h));
  height: calc(100dvh - var(--site-safe-top) - var(--site-header-h));
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: none;
  padding: 28px 16px 40px;
  font-size: 12.5px;
}

.site-sidebar::-webkit-scrollbar,
.site-toc::-webkit-scrollbar {
  display: none;
}

.site-toc-title {
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  color: var(--site-text-muted);
  margin: 0 0 10px;
}

.site-toc-nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
  border-left: 1px solid var(--site-border);
}

.site-toc-link {
  display: block;
  padding: 4px 0 4px 12px;
  margin-left: -1px;
  border-left: 2px solid transparent;
  color: var(--site-text-muted);
  text-decoration: none;
  line-height: 1.45;
  transition: color 0.15s ease, border-color 0.15s ease;
}

.site-toc-link.is-h3 {
  padding-left: 22px;
  font-size: 12px;
}

.site-toc-link:hover {
  color: var(--site-text);
}

.site-toc-link[aria-current="location"] {
  color: var(--site-accent);
  border-left-color: var(--site-accent);
  font-weight: 600;
}

/* ---------- Footer ---------- */
.site-footer {
  border-top: 1px solid var(--site-border);
  padding: 24px 20px;
  text-align: center;
  font-size: 12.5px;
  color: var(--site-text-muted);
}

/* ---------- Native Modal Dialogs (Search / Lightbox / Mobile Drawer) ---------- */
dialog.site-dialog {
  padding: 0;
  border: 1px solid var(--site-border-strong);
  border-radius: 16px;
  background: var(--site-surface);
  color: var(--site-text);
  box-shadow: var(--site-shadow-lg);
  max-width: calc(100vw - 24px);
}

dialog.site-dialog:modal {
  overscroll-behavior: contain;
}

dialog.site-dialog::backdrop {
  background: rgba(15, 23, 42, 0.54);
  backdrop-filter: blur(3px);
  overflow: hidden;
  overscroll-behavior: contain;
}

.site-search-dialog {
  width: min(600px, calc(100vw - 24px));
  margin-top: min(12vh, 96px);
}

.site-search-box {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--site-border);
}

.site-search-input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--site-text);
  font-size: 15px;
}

.site-search-results {
  max-height: 55vh;
  overflow-y: auto;
  padding: 8px;
}

.site-search-item {
  display: block;
  padding: 10px 12px;
  border-radius: 10px;
  text-decoration: none;
  color: inherit;
}

.site-search-item:hover,
.site-search-item[aria-selected="true"] {
  background: var(--site-surface-hover);
}

.site-search-item-title {
  font-size: 14px;
  font-weight: 600;
}

.site-search-item-meta {
  font-size: 11.5px;
  color: var(--site-text-muted);
  margin-top: 2px;
}

.site-search-item-excerpt {
  font-size: 12.5px;
  color: var(--site-text-secondary);
  margin-top: 4px;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.site-search-empty {
  padding: 28px 16px;
  text-align: center;
  font-size: 13.5px;
  color: var(--site-text-muted);
}

.site-lightbox-dialog {
  width: min(92vw, 1080px);
  max-height: 90vh;
}

.site-lightbox-inner {
  display: flex;
  flex-direction: column;
  padding: 14px;
  gap: 10px;
}

.site-lightbox-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
  color: var(--site-text-secondary);
}

.site-lightbox-img {
  max-width: 100%;
  max-height: 76vh;
  object-fit: contain;
  margin: 0 auto;
  border-radius: 10px;
}

/* ---------- Left Swipeable Navigation Drawer ---------- */
@property --drawer-backdrop {
  syntax: "<number>";
  inherits: true;
  initial-value: 0;
}

dialog.site-drawer-dialog {
  --drawer-w: min(320px, 84vw);
  --drawer-backdrop: 0;
  inset: 0;
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  overflow: hidden;
}

dialog.site-drawer-dialog::backdrop {
  background: rgba(15, 23, 42, 0.56);
  backdrop-filter: blur(3px);
  opacity: var(--drawer-backdrop, 1);
}

.site-drawer-scroller {
  position: relative;
  display: grid;
  grid-template-columns: var(--drawer-w) 100%;
  width: 100%;
  height: 100%;
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior: none;
  scrollbar-width: none;
  scroll-snap-type: x mandatory;
}

.site-drawer-scroller::-webkit-scrollbar {
  display: none;
}

@media (prefers-reduced-motion: no-preference) {
  .site-drawer-scroller {
    scroll-behavior: smooth;
  }
}

.site-drawer-scroller::after {
  content: "";
  display: block;
  width: 100%;
  height: 100%;
  scroll-snap-align: end;
  scroll-initial-target: nearest;
}

@supports (animation-timeline: scroll()) and (timeline-scope: --drawer-fade) {
  dialog.site-drawer-dialog {
    timeline-scope: --drawer-fade;
    animation: site-drawer-backdrop-fade linear both;
    animation-timeline: --drawer-fade;
  }

  .site-drawer-scroller {
    scroll-timeline: --drawer-fade x;
  }

  @keyframes site-drawer-backdrop-fade {
    0% { --drawer-backdrop: 1; }
    100% { --drawer-backdrop: 0; }
  }
}

.site-drawer-panel {
  display: flex;
  flex-direction: column;
  width: var(--drawer-w);
  height: 100%;
  max-height: 100%;
  background: var(--site-sidebar-bg);
  color: var(--site-text);
  border-right: 1px solid var(--site-border);
  box-shadow: var(--site-shadow-lg);
  scroll-snap-align: start;
  overflow: hidden;
}

.site-drawer-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: calc(12px + var(--site-safe-top)) 12px 12px calc(16px + var(--site-safe-left));
  border-bottom: 1px solid var(--site-border);
  font-weight: 700;
}

.site-drawer-project-title {
  font-family: var(--site-font-display);
  font-size: 15px;
  font-weight: 700;
  color: var(--site-text);
  text-decoration: none;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.site-drawer-project-title:hover,
.site-drawer-project-title[aria-current="page"] {
  color: var(--site-accent);
}

.site-drawer-close {
  flex: none;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--site-text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease;
}

.site-drawer-close:hover,
.site-drawer-close:active {
  background: var(--site-surface-hover);
  color: var(--site-text);
}

.site-drawer-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior-y: contain;
  -webkit-overflow-scrolling: touch;
  padding: 12px 12px calc(28px + var(--site-safe-bottom)) calc(12px + var(--site-safe-left));
}

.site-drawer-body .site-sidebar-link {
  padding: 8px 10px;
  font-size: 14px;
}

/* ---------- Bottom Sheet Outline ---------- */
dialog.site-sheet-dialog {
  margin: auto auto 0;
  width: min(600px, 100vw);
  max-width: 100vw;
  max-height: min(66svh, 520px);
  padding: 0;
  border: 0;
  border-top: 1px solid var(--site-border-strong);
  border-radius: 18px 18px 0 0;
  background: var(--site-surface);
  color: var(--site-text);
  box-shadow: var(--site-shadow-lg);
  overflow: hidden;
  opacity: 0;
  transition-property: transform, opacity, display, overlay;
  transition-duration: 0.22s, 0.18s, 0.22s, 0.22s;
  transition-timing-function: cubic-bezier(0.32, 0.72, 0, 1), ease, ease, ease;
  transition-behavior: allow-discrete;
}

@media (prefers-reduced-motion: no-preference) {
  dialog.site-sheet-dialog {
    transform: translateY(100%);
  }
}

dialog.site-sheet-dialog[open]:not([data-closing]) {
  opacity: 1;
  transform: translateY(0);
  transition-duration: 0.28s, 0.22s, 0.28s, 0.28s;
}

@starting-style {
  dialog.site-sheet-dialog[open]:not([data-closing]) {
    opacity: 0;
  }
  @media (prefers-reduced-motion: no-preference) {
    dialog.site-sheet-dialog[open]:not([data-closing]) {
      opacity: 0.92;
      transform: translateY(100%);
    }
  }
}

dialog.site-sheet-dialog::backdrop {
  background: rgba(15, 23, 42, 0.52);
  backdrop-filter: blur(3px);
  opacity: 0;
  transition-property: opacity, display, overlay;
  transition-duration: 0.22s;
  transition-timing-function: ease;
  transition-behavior: allow-discrete;
}

dialog.site-sheet-dialog[open]:not([data-closing])::backdrop {
  opacity: var(--sheet-backdrop-opacity, 1);
  transition-duration: 0.26s;
}

@starting-style {
  dialog.site-sheet-dialog[open]:not([data-closing])::backdrop {
    opacity: 0;
  }
}

dialog.site-sheet-dialog[data-dragging],
dialog.site-sheet-dialog[data-dragging]::backdrop {
  transition: none;
}

.site-sheet-panel {
  display: flex;
  flex-direction: column;
  max-height: min(66svh, 520px);
}

.site-sheet-handle {
  flex: none;
  display: flex;
  justify-content: center;
  padding: 10px 0 4px;
  touch-action: none;
  cursor: grab;
}

.site-sheet-handle span {
  width: 36px;
  height: 4px;
  border-radius: 999px;
  background: var(--site-border-strong);
}

.site-sheet-head {
  padding: 4px 12px 10px 18px;
  font-size: 14px;
  touch-action: none;
}

.site-sheet-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior-y: contain;
  -webkit-overflow-scrolling: touch;
  padding: 10px 16px calc(22px + var(--site-safe-bottom));
}

.site-sheet-body .site-toc-nav {
  gap: 2px;
}

.site-sheet-body .site-toc-link {
  padding: 8px 12px 8px 14px;
  font-size: 14px;
  border-radius: 0 8px 8px 0;
}

.site-sheet-body .site-toc-link.is-h3 {
  padding-left: 26px;
  font-size: 13.5px;
}

.site-sheet-body .site-toc-link[aria-current="location"] {
  background: var(--site-accent-soft);
}

/* ---------- Editorial preset ---------- */
[data-site-theme="editorial"] .site-home-main:not(.site-course-home) {
  max-width: 960px;
  padding-block-start: 44px;
}

[data-site-theme="editorial"] .site-theme-cover {
  border-radius: 3px;
  aspect-ratio: 3 / 1;
}

[data-site-theme="editorial"] .site-project-grid {
  grid-template-columns: minmax(0, 1fr);
  gap: 0;
  border-block-start: 1px solid var(--site-border-strong);
}

[data-site-theme="editorial"] .site-project-grid:has(> .site-project-card:only-child) > .site-project-card {
  max-width: none;
}

[data-site-theme="editorial"] .site-project-card {
  flex-direction: row;
  align-items: start;
  gap: 16px 32px;
  padding: 20px 0;
  border: 0;
  border-block-end: 1px solid var(--site-border-strong);
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

[data-site-theme="editorial"] .site-project-card:hover h2 {
  color: var(--site-accent);
}

[data-site-theme="editorial"] .site-project-card h2 {
  font-size: 22px;
  font-weight: 700;
}

[data-site-theme="editorial"] .site-project-meta {
  flex: 0 0 auto;
  flex-direction: column;
  align-items: end;
  border: 0;
  padding: 3px 0 0;
}

[data-site-theme="editorial"] .site-outline-section {
  border-radius: 0;
  border-inline: 0;
  background: transparent;
}

[data-site-theme="editorial"] .site-prose .site-heading {
  font-weight: var(--site-heading-weight);
}

[data-site-theme="editorial"] .site-prose h2.site-heading {
  font-size: 22px;
  margin-top: 20px;
}

[data-site-theme="editorial"] .site-prose h3.site-heading {
  font-size: 18px;
  margin-top: 14px;
}

/* Bookish academic rules & understated chrome for Editorial */
[data-site-theme="editorial"] .site-blockquote {
  border-left: 2px solid var(--site-accent);
  background: transparent;
  border-radius: 0;
  padding: 4px 0 4px 16px;
}

[data-site-theme="editorial"] .site-table-wrap {
  border: 0;
  border-top: 1.5px solid var(--site-border-strong);
  border-bottom: 1.5px solid var(--site-border-strong);
  border-radius: 0;
}

[data-site-theme="editorial"] .site-table th {
  background: transparent;
  border-bottom: 1px solid var(--site-border-strong);
}

[data-site-theme="editorial"] .site-pager-card {
  border: 0;
  border-radius: 0;
  background: transparent;
  padding: 10px 4px;
}

[data-site-theme="editorial"] .site-pager-card:hover .site-pager-title {
  color: var(--site-accent);
}

[data-site-theme="editorial"] .site-dil-embed .dil-card {
  border-radius: 12px;
}

@media (max-width: 540px) {
  [data-site-theme="editorial"] .site-project-card {
    flex-direction: column;
  }
  [data-site-theme="editorial"] .site-project-meta {
    flex-direction: row;
  }
}

/* ---------- Responsive ---------- */
@media (max-width: 1120px) {
  html:has(.site-reader-actions [aria-controls="site-outline-drawer"]) {
    --site-reader-nav-h: 38px;
  }
  .site-reader-shell:is(.has-outline, :has(> .site-toc)) {
    grid-template-columns: var(--site-sidebar-w) minmax(0, 1fr);
  }
  .site-toc {
    display: none;
  }
  .site-reader-actions {
    display: block;
    border-block-start: 1px solid var(--site-border);
    background: color-mix(in srgb, var(--site-bg-subtle) 86%, transparent);
  }
}

@media (max-width: 860px) {
  :root {
    --site-header-h: 50px;
  }
  .site-header-inner {
    padding: 0 12px;
    gap: 10px;
  }
  .site-brand-wrap {
    gap: 6px;
  }
  .site-nav-trigger {
    display: inline-flex;
  }
  .site-reader-shell,
  .site-reader-shell:is(.has-outline, :has(> .site-toc)) {
    grid-template-columns: minmax(0, 1fr);
  }
  .site-sidebar,
  .site-nav-links,
  .site-search-trigger kbd {
    display: none;
  }
  .site-article-wrap {
    padding: 20px var(--site-page-gutter) calc(84px + var(--site-safe-bottom));
  }
  .site-pager {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 480px) {
  .site-search-trigger {
    width: 34px;
    padding: 0;
  }
  .site-search-trigger span {
    display: none;
  }
}
`;

export function buildSiteCss(options: { theme?: SiteThemePreset; accentColor?: string } = {}): string {
  return `${DIL_CONTENT_CSS}\n${SITE_THEME_CSS}\n${buildSiteThemeCss(options.accentColor)}`;
}
