import { KATEX_INLINE_CSS } from "./generated-katex-css";

const dilColors = {
  "bg": ["#fcfcfc", "#0e0e0e"],
  "card-bg": ["#ffffff", "#181818"],
  "surface": ["#f3f3f3", "#212121"],
  "surface-2": ["#f5f5f5", "#161616"],
  "surface-3": ["#ececec", "#2a2a2a"],
  "hover": ["#e6e6e6", "#2c2c2c"],
  "text": ["#0d0d0d", "#ededed"],
  "title": ["#0d0d0d", "#f5f5f5"],
  "muted": ["#5d5d5d", "#a3a3a3"],
  "subtle": ["#8f8f8f", "#7a7a7a"],
  "border": ["rgba(0, 0, 0, 0.10)", "rgba(255, 255, 255, 0.10)"],
  "border-strong": ["rgba(0, 0, 0, 0.16)", "rgba(255, 255, 255, 0.16)"],
  "primary-bg": ["#0d0d0d", "#ffffff"],
  "primary-fg": ["#ffffff", "#0d0d0d"],
  "accent": ["#0d0d0d", "#ededed"],
  "accent-bg": ["rgba(0, 0, 0, 0.06)", "rgba(255, 255, 255, 0.09)"],
  "accent-border": ["rgba(0, 0, 0, 0.24)", "rgba(255, 255, 255, 0.26)"],
  "accent-fg": ["#0d0d0d", "#f5f5f5"],
  "success": ["#15803d", "#4ade80"],
  "success-bg": ["rgba(21, 128, 61, 0.10)", "rgba(74, 222, 128, 0.14)"],
  "danger": ["#dc2626", "#f87171"],
  "danger-bg": ["rgba(220, 38, 38, 0.10)", "rgba(248, 113, 113, 0.14)"],
  "warning": ["#b45309", "#fbbf24"],
  "warning-bg": ["rgba(180, 83, 9, 0.10)", "rgba(251, 191, 36, 0.14)"],
  "info": ["#0369a1", "#38bdf8"],
  "info-bg": ["rgba(3, 105, 161, 0.10)", "rgba(56, 189, 248, 0.14)"],
  "tok-key": ["#9a6700", "#e5b567"],
  "tok-string": ["#1a7f37", "#7ee787"],
  "tok-number": ["#0550ae", "#79c0ff"],
  "tok-literal": ["#0550ae", "#79c0ff"],
  "tok-keyword": ["#8250df", "#d2a8ff"],
  "tok-comment": ["#6e7781", "#8b949e"],
  "tok-fn": ["#953800", "#ffa657"],
  "tok-type": ["#0550ae", "#79c0ff"],
  "tok-punct": ["#57606a", "#9ca3af"],
} as const;

const declarations = Object.entries(dilColors).map(([token, [light, dark]]) => ({
  light: `--dil-${token}: ${light};`,
  dark: `--dil-${token}: ${dark};`,
  adaptive: `--dil-${token}: light-dark(${light}, ${dark});`
}));

// Standalone pages have a system fallback. Embedded content follows the host's color-scheme.
export const DIL_CONTENT_CSS = `${KATEX_INLINE_CSS}
/* KaTeX draws rules with borders that follow the formula's text color. */
.katex span { border-color: currentColor; }
:root {
  ${declarations.map(({ light }) => light).join("\n  ")}
}
@media (prefers-color-scheme: dark) {
  :root {
    ${declarations.map(({ dark }) => dark).join("\n    ")}
  }
}
@supports (color: light-dark(white, black)) {
  :root {
    ${declarations.map(({ adaptive }) => adaptive).join("\n    ")}
  }
}
.dil-root [data-theme="dark"] {
  --dil-text: #ededed;
  --dil-title: #ffffff;
  --dil-muted: rgba(255, 255, 255, 0.78);
  --dil-subtle: rgba(255, 255, 255, 0.62);
  --dil-border: rgba(255, 255, 255, 0.24);
  --dil-border-strong: rgba(255, 255, 255, 0.36);
  --dil-surface: rgba(255, 255, 255, 0.12);
  --dil-surface-2: rgba(255, 255, 255, 0.08);
  --dil-surface-3: rgba(255, 255, 255, 0.16);
  color: var(--dil-text);
}
.dil-root [data-theme="light"] {
  --dil-text: #0d0d0d;
  --dil-title: #0d0d0d;
  --dil-muted: #5d5d5d;
  --dil-subtle: #8f8f8f;
  --dil-border: rgba(0, 0, 0, 0.10);
  --dil-border-strong: rgba(0, 0, 0, 0.18);
  --dil-surface: #f3f3f3;
  --dil-surface-2: #f5f5f5;
  --dil-surface-3: #ececec;
  color: var(--dil-text);
}
.dil-root { color: var(--dil-text); font: 15px/1.72 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; max-width: 100%; }
.dil-toolbar { display: flex; justify-content: flex-end; margin: -4px 0 8px; }
.dil-toolbar-toggle { border: 1px solid var(--dil-border); background: transparent; color: var(--dil-muted); border-radius: 9999px; padding: 2px 10px; font-size: 11.5px; cursor: pointer; transition: background 0.15s, color 0.15s; }
.dil-toolbar-toggle:hover { background: var(--dil-surface-3); color: var(--dil-text); }
.dil-stage { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.dil-card { display: flex; flex-direction: column; border: 1px solid var(--dil-border); border-radius: 18px; background: var(--dil-card-bg); min-width: 0; overflow: hidden; }
.dil-box { min-width: 0; }
.dil-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.dil-grid { display: grid; gap: 10px; min-width: 0; max-width: 100%; }
.dil-grid-item { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.dil-divider { border: 0; border-top: 1px solid var(--dil-border); margin: 6px 0; width: 100%; align-self: stretch; }
.dil-title { margin: 10px 0 4px; color: var(--dil-title); line-height: 1.38; font-weight: 600; text-wrap: balance; }
.dil-title-2xl { font-size: 22px; }
.dil-title-xl { font-size: 19px; }
.dil-title-lg { font-size: 16.5px; }
.dil-title-md { font-size: 15px; }
.dil-title-sm { font-size: 14px; }
.dil-text { margin: 2px 0; overflow-wrap: anywhere; }
.dil-text.is-inline { display: inline; margin: 0; }
.dil-pressable { appearance: none; border: 0; background: transparent; padding: 0; color: inherit; font: inherit; text-align: inherit; cursor: pointer; }
.dil-pressable.is-inline { display: inline; }
.dil-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }
.dil-caption { font-size: 12.5px; color: var(--dil-muted); line-height: 1.5; }
.dil-label { font-size: 13.5px; font-weight: 500; color: var(--dil-muted); }
.dil-icon { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; line-height: 1; }
.dil-icon-svg svg { display: block; }
.dil-inline-code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; background: var(--dil-surface-3); padding: 1px 6px; border-radius: 6px; }
.dil-code-block { overflow: auto; margin: 0; padding: 12px 14px; border-radius: 12px; background: var(--dil-surface); border: 1px solid var(--dil-border); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; line-height: 1.55; }
.dil-code-widget { border-radius: 16px; border: 1px solid var(--dil-border); background: var(--dil-surface); overflow: hidden; }
.dil-code-widget-header { display: flex; align-items: center; justify-content: space-between; padding: 8px 14px 4px; font-size: 12px; font-weight: 600; color: var(--dil-text); letter-spacing: 0.02em; }
.dil-code-widget-lang { display: inline-flex; align-items: center; gap: 6px; }
.dil-code-copy-wrap { position: relative; display: inline-flex; align-items: center; }
.dil-code-copy-btn { border: 0; background: transparent; color: var(--dil-muted); font-size: 11.5px; font-weight: 500; min-width: 24px; min-height: 24px; padding: 2px 8px; border-radius: 9999px; cursor: pointer; transition: background 0.15s, color 0.15s; }
.dil-code-copy-btn:hover { background: var(--dil-hover); color: var(--dil-text); }
.dil-code-copy-btn[data-failed] { color: var(--dil-danger); }
.dil-code-widget .dil-code-block { border: 0; border-radius: 0; background: transparent; padding: 8px 14px 14px; }
.dil-tok-key { color: var(--dil-tok-key); }
.dil-tok-string { color: var(--dil-tok-string); }
.dil-tok-number { color: var(--dil-tok-number); }
.dil-tok-literal { color: var(--dil-tok-literal); }
.dil-tok-keyword { color: var(--dil-tok-keyword); }
.dil-tok-comment { color: var(--dil-tok-comment); font-style: italic; }
.dil-tok-fn { color: var(--dil-tok-fn); }
.dil-tok-type { color: var(--dil-tok-type); }
.dil-tok-punct { color: var(--dil-tok-punct); }
.dil-list { margin: 2px 0; padding-left: 20px; list-style-type: revert; display: flex; flex-direction: column; gap: 3px; }
.dil-list-item { margin: 0; }
.dil-list-item .dil-text { margin: 0; }
.dil-table-wrap { overflow-x: auto; max-width: 100%; }
.dil-table { width: 100%; border-collapse: collapse; font-size: 14px; }
.dil-table th, .dil-table td { border-bottom: 1px solid var(--dil-border); padding: 9px 10px; text-align: left; vertical-align: middle; }
.dil-table th { font-weight: 600; font-size: 14px; color: var(--dil-title); border-bottom-color: var(--dil-border); }
.dil-table th .dil-text, .dil-table td .dil-text { margin: 0; }
.dil-svg { display: block; max-width: 100%; height: auto; color: var(--dil-text); }
.dil-chart-card { display: flex; flex-direction: column; gap: 10px; padding: 14px 16px; border: 1px solid var(--dil-border); border-radius: 14px; background: var(--dil-card-bg); min-width: 0; }
.dil-chart-header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; min-height: 22px; }
.dil-chart-title-wrap { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; min-width: 0; }
.dil-chart-title { font-size: 13.5px; font-weight: 600; color: var(--dil-title); }
.dil-chart-legend { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; font-size: 12px; color: var(--dil-muted); }
.dil-chart-legend-item { display: inline-flex; align-items: center; gap: 6px; }
.dil-chart-legend-dot { width: 8px; height: 8px; border-radius: 9999px; flex-shrink: 0; }
.dil-chart-readout { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 2px 9px; border-radius: 9999px; background: var(--dil-surface); border: 1px solid var(--dil-border); font-size: 12px; font-variant-numeric: tabular-nums; color: var(--dil-text); }
.dil-chart-readout-x { color: var(--dil-muted); }
.dil-chart-readout-val { display: inline-flex; align-items: center; gap: 4px; font-weight: 500; }
.dil-chart-svg { display: block; width: 100%; height: auto; overflow: visible; }
.dil-chart-grid-line { stroke: var(--dil-border); stroke-dasharray: 3 3; stroke-width: 1; }
.dil-chart-axis-line { stroke: var(--dil-border-strong); stroke-width: 1; }
.dil-chart-crosshair { stroke: var(--dil-border-strong); stroke-dasharray: 2 2; stroke-width: 1; }
.dil-chart-tick { fill: var(--dil-muted); font-size: 11px; font-variant-numeric: tabular-nums; }
.dil-chart-axis-label { fill: var(--dil-muted); font-size: 12px; font-weight: 500; }
.dil-chart-fallback { padding: 12px 14px; border: 1px dashed var(--dil-border-strong); border-radius: 12px; background: var(--dil-surface); }
.dil-button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 7px 14px; border-radius: 9999px; font-size: 13px; font-weight: 500; cursor: pointer; transition: background 0.15s, border-color 0.15s, opacity 0.15s; border: 1px solid var(--dil-primary-bg); background: var(--dil-primary-bg); color: var(--dil-primary-fg); max-width: 100%; }
.dil-button:hover { opacity: 0.88; }
.dil-button:disabled { opacity: 0.4; cursor: not-allowed; }
.dil-button.is-block { width: 100%; }
.dil-btn-sm { padding: 5px 10px; font-size: 12.5px; }
.dil-btn-outline { background: transparent; color: var(--dil-text); border-color: var(--dil-border-strong); }
.dil-btn-outline:hover { background: var(--dil-surface-3); opacity: 1; }
.dil-btn-ghost { background: transparent; color: var(--dil-muted); border-color: transparent; }
.dil-btn-ghost:hover { background: var(--dil-surface-3); color: var(--dil-text); opacity: 1; }
.dil-slider-wrap { display: flex; flex-direction: column; gap: 4px; width: 100%; }
.dil-slider { width: 100%; accent-color: var(--dil-primary-bg); cursor: pointer; }
.dil-slider-marks { display: flex; justify-content: space-between; font-size: 11.5px; color: var(--dil-muted); }
.dil-checkbox { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; font-size: 14px; position: relative; }
.dil-checkbox-input { position: absolute; opacity: 0; width: 18px; height: 18px; margin: 0; cursor: pointer; }
.dil-checkbox-circle { display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; flex-shrink: 0; border-radius: 9999px; border: 1.5px solid var(--dil-border-strong); background: transparent; color: var(--dil-primary-fg); font-size: 11px; font-weight: 700; transition: background 0.15s, border-color 0.15s; }
.dil-checkbox:hover .dil-checkbox-circle { border-color: var(--dil-muted); }
.dil-checkbox:has(.dil-checkbox-input:focus-visible) .dil-checkbox-circle { outline: 2px solid var(--dil-primary-bg); outline-offset: 2px; }
.dil-checkbox.is-checked .dil-checkbox-circle { background: var(--dil-primary-bg); border-color: var(--dil-primary-bg); }
.dil-checkbox.is-struck .dil-checkbox-label { text-decoration: line-through; color: var(--dil-muted); }
.dil-radio-group { display: flex; flex-direction: column; gap: 6px; }
.dil-radio { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-radius: 12px; border: 1px solid var(--dil-border); cursor: pointer; font-size: 13.5px; background: transparent; color: var(--dil-text); transition: background 0.15s, border-color 0.15s; }
.dil-radio:hover { background: var(--dil-surface-3); }
.dil-radio:has(input:focus-visible) { outline: 2px solid var(--dil-primary-bg); outline-offset: 2px; }
.dil-radio.is-checked { border-color: var(--dil-accent-border); background: var(--dil-accent-bg); }
.dil-segmented { display: inline-flex; flex-wrap: wrap; gap: 3px; padding: 3px; border-radius: 9999px; background: var(--dil-surface-3); border: 1px solid var(--dil-border); }
.dil-seg-btn { border: 0; background: transparent; color: var(--dil-muted); min-height: 24px; padding: 5px 12px; border-radius: 9999px; font-size: 13px; cursor: pointer; font-weight: 500; transition: background 0.15s, color 0.15s; }
.dil-seg-btn.is-active { background: var(--dil-primary-bg); color: var(--dil-primary-fg); }
.dil-select, .dil-input { width: 100%; padding: 7px 14px; border-radius: 9999px; border: 1px solid var(--dil-border-strong); background: transparent; color: var(--dil-title); font-size: 13.5px; max-width: 100%; transition: border-color 0.15s, background 0.15s; }
.dil-select:focus-visible, .dil-input:focus-visible, .dil-button:focus-visible, .dil-code-copy-btn:focus-visible, .dil-seg-btn:focus-visible, .dil-pressable:focus-visible, .dil-async-image:focus-visible, .dil-bento-tile:focus-visible { outline: 2px solid var(--dil-primary-bg); outline-offset: 2px; }
.dil-select:focus, .dil-input:focus { border-color: var(--dil-muted); background: var(--dil-surface-3); }
.dil-input::placeholder { color: var(--dil-subtle); }
.dil-math-block { margin: 10px 0; padding: 6px 4px; text-align: center; overflow-x: auto; overflow-y: hidden; color: inherit; }
.dil-math-block .katex-display { margin: 0; }
.dil-math-block .katex { font-size: 1.14em; }
.dil-math-inline { display: inline; color: inherit; }
.dil-math-inline .katex { font-size: 1.04em; }
.dil-math-fallback { font-family: ui-serif, Georgia, Cambria, serif; }
.dil-inline-link { color: inherit; text-decoration: none; display: inline-flex; align-items: baseline; gap: 3px; border-radius: 4px; transition: opacity 0.15s; }
.dil-inline-link:hover { text-decoration: underline; text-underline-offset: 3px; }
.dil-link-arrow { font-size: 0.8em; opacity: 0.65; }
.dil-cite-pill { display: inline-flex; align-items: center; gap: 3px; padding: 1px 7px; border-radius: 9999px; font-size: 11px; font-weight: 500; line-height: 1.5; background: var(--dil-surface); color: var(--dil-muted); text-decoration: none; border: 1px solid var(--dil-border); margin: 0 2px 0 4px; vertical-align: 1px; transition: background 0.15s, color 0.15s; }
.dil-cite-pill:hover { background: var(--dil-hover); color: var(--dil-text); }
.dil-link-pill { display: inline-flex; align-items: center; gap: 4px; padding: 2px 9px; border-radius: 9999px; font-size: 12px; background: var(--dil-surface-3); color: var(--dil-text); text-decoration: none; border: 1px solid var(--dil-border); margin: 2px 4px 2px 0; }
.dil-link-pill:hover { background: var(--dil-hover); }
.dil-link-pill.is-static { color: var(--dil-muted); }
.dil-file-cite { display: inline-flex; align-items: center; gap: 3px; padding: 1px 8px; border-radius: 9999px; font-size: 11.5px; background: var(--dil-surface-3); color: var(--dil-muted); border: 1px solid var(--dil-border); margin: 0 3px; vertical-align: baseline; }
.dil-async-image { display: block; width: 100%; margin: 0; padding: 0; border: 0; border-radius: 14px; overflow: hidden; background: var(--dil-surface-3); cursor: zoom-in; }
.dil-async-image img { display: block; width: 100%; height: 100%; object-fit: cover; transition: transform 0.2s ease; }
.dil-async-image:hover img { transform: scale(1.02); }
.dil-bento-grid { display: grid; grid-template-columns: 2fr 1fr; grid-template-rows: 1fr 1fr; gap: 4px; width: 100%; aspect-ratio: 16 / 10; border-radius: 16px; overflow: hidden; background: var(--dil-surface-3); }
.dil-image-pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px; width: 100%; border-radius: 16px; overflow: hidden; background: var(--dil-surface-3); }
.dil-image-pair .dil-bento-tile { aspect-ratio: 4 / 3; }
.dil-bento-tile { position: relative; display: block; width: 100%; height: 100%; padding: 0; border: 0; background: var(--dil-surface-3); overflow: hidden; cursor: zoom-in; }
.dil-bento-hero { grid-row: 1 / span 2; }
.dil-bento-tile img { display: block; width: 100%; height: 100%; object-fit: cover; transition: transform 0.2s ease; }
.dil-bento-tile:hover img { transform: scale(1.02); }
.dil-bento-count { position: absolute; right: 8px; bottom: 8px; display: inline-flex; align-items: center; gap: 4px; padding: 3px 9px; border-radius: 9999px; background: rgba(0, 0, 0, 0.72); color: #ffffff; font-size: 12px; font-weight: 500; backdrop-filter: blur(4px); }
.dil-image-fallback { display: flex; align-items: center; justify-content: center; gap: 6px; padding: 16px; border-radius: 14px; background: var(--dil-surface-3); border: 1px dashed var(--dil-border-strong); color: var(--dil-muted); font-size: 13px; text-align: center; }
dialog.dil-lightbox { padding: 0; border: 0; background: transparent; color: inherit; max-width: min(780px, calc(100vw - 32px)); width: 100%; max-height: 90vh; margin: auto; overflow: visible; opacity: 0; transform: scale(0.97); transition: opacity 0.16s ease, transform 0.16s ease, display 0.16s ease, overlay 0.16s ease; transition-behavior: allow-discrete; }
dialog.dil-lightbox[open] { display: flex; opacity: 1; transform: scale(1); }
@starting-style { dialog.dil-lightbox[open] { opacity: 0; transform: scale(0.97); } }
dialog.dil-lightbox:modal { overscroll-behavior: contain; }
dialog.dil-lightbox::backdrop { background: rgba(0, 0, 0, 0.82); overflow: hidden; overscroll-behavior: contain; opacity: 0; transition: opacity 0.16s ease, display 0.16s ease, overlay 0.16s ease; transition-behavior: allow-discrete; }
dialog.dil-lightbox[open]::backdrop { opacity: 1; }
@starting-style { dialog.dil-lightbox[open]::backdrop { opacity: 0; } }
.dil-lightbox-panel { width: 100%; max-height: 90vh; display: flex; flex-direction: column; gap: 10px; background: var(--dil-surface); border: 1px solid var(--dil-border-strong); border-radius: 16px; padding: 12px; overflow: hidden; }
.dil-lightbox-header { display: flex; align-items: center; justify-content: space-between; font-size: 12.5px; color: var(--dil-muted); }
.dil-lightbox-counter { margin: 0; font-size: 12.5px; font-weight: 500; color: var(--dil-muted); }
.dil-lightbox-close { border: 0; background: var(--dil-surface-3); color: var(--dil-text); min-width: 28px; min-height: 28px; border-radius: 9999px; cursor: pointer; }
.dil-lightbox-close:focus-visible, .dil-lightbox-thumb:focus-visible { outline: 2px solid var(--dil-primary-bg); outline-offset: 2px; }
.dil-lightbox-body { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; overflow: hidden; background: var(--dil-surface-2); border-radius: 10px; }
.dil-lightbox-body img { max-width: 100%; max-height: 60vh; object-fit: contain; }
.dil-lightbox-footer { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 12.5px; color: var(--dil-muted); }
.dil-lightbox-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dil-lightbox-source { color: var(--dil-text); text-decoration: none; white-space: nowrap; }
.dil-lightbox-thumbs { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px; }
.dil-lightbox-thumb { width: 56px; height: 42px; flex-shrink: 0; padding: 0; border-radius: 8px; overflow: hidden; border: 2px solid transparent; background: var(--dil-surface-3); cursor: pointer; }
.dil-lightbox-thumb.is-active { border-color: var(--dil-primary-bg); }
.dil-lightbox-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.dil-fallback-md { white-space: pre-wrap; word-break: break-word; font-family: ui-monospace, monospace; font-size: 13px; background: var(--dil-surface-2); color: var(--dil-text); padding: 12px; border-radius: 12px; border: 1px solid var(--dil-border); }
@media (prefers-reduced-motion: reduce) {
  .dil-async-image img, .dil-bento-tile img { transition: none; }
  .dil-async-image:hover img, .dil-bento-tile:hover img { transform: none; }
  dialog.dil-lightbox { transform: none; }
  dialog.dil-lightbox[open] { transform: none; }
}
`;

export const DIL_RUNTIME_CSS = `:root { color-scheme: light dark; }\n${DIL_CONTENT_CSS}`;
