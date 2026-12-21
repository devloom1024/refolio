import React, { Component, createContext, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactElement, ReactNode } from "react";
import { highlightCode } from "./code-highlight";
import type { ClientDefinedWidgetData, InteractiveData } from "./contracts";
import { DilControl, type DilControlProps, type DilOption } from "./dil-controls";
import { MathFormula } from "./math";

export { DilControlsProvider, type DilControls, type DilControlProps } from "./dil-controls";

const SvgContext = createContext(false);
type TopLevelItemWrapper = (index: number, child: ReactNode) => ReactNode;
const TopLevelWrapperContext = createContext<TopLevelItemWrapper | null>(null);
const RadioGroupContext = createContext<{
  name: string;
  value: string;
  disabled: boolean;
  onChange?: (value: string) => void;
} | null>(null);

const SVG_TAGS = new Set([
  "svg", "g", "rect", "circle", "ellipse", "line", "path", "polygon", "polyline",
  "defs", "marker", "linearGradient", "radialGradient", "stop", "clipPath", "mask",
  "use", "tspan", "foreignObject", "pattern", "filter", "feGaussianBlur", "feDropShadow"
]);

const GAP_SCALE: Record<string, string> = {
  "0": "0px",
  "0.5": "2px",
  "1": "4px",
  "1.5": "6px",
  "2": "8px",
  "2.5": "10px",
  "3": "12px",
  "4": "16px",
  "5": "20px",
  "6": "24px",
  "8": "32px"
};

const RADIUS_SCALE: Record<string, string> = {
  none: "0px",
  sm: "4px",
  md: "8px",
  lg: "12px",
  xl: "16px",
  "2xl": "20px",
  full: "9999px"
};

const TEXT_COLOR_MAP: Record<string, string> = {
  default: "var(--dil-text, #1f2937)",
  primary: "var(--dil-title, #0f172a)",
  secondary: "var(--dil-muted, #64748b)",
  subtle: "var(--dil-subtle, #94a3b8)",
  muted: "var(--dil-muted, #64748b)",
  success: "var(--dil-success, #15803d)",
  danger: "var(--dil-danger, #dc2626)",
  error: "var(--dil-danger, #dc2626)",
  warning: "var(--dil-warning, #b45309)",
  info: "var(--dil-info, #0369a1)"
};

const BG_COLOR_MAP: Record<string, string> = {
  card: "var(--dil-card-bg, #ffffff)",
  surface: "var(--dil-surface, #f3f3f3)",
  "surface-secondary": "var(--dil-surface-2, #f5f5f5)",
  "surface-tertiary": "var(--dil-surface-3, #ececec)",
  primary: "var(--dil-primary-bg, #0f172a)",
  secondary: "var(--dil-surface-3, #ececec)",
  success: "var(--dil-success-bg, #dcfce7)",
  danger: "var(--dil-danger-bg, #fee2e2)",
  warning: "var(--dil-warning-bg, #fef3c7)",
  info: "var(--dil-info-bg, #e0f2fe)"
};

const ICON_GLYPHS: Record<string, string> = {
  "arrow-down": "↓",
  "arrow-up": "↑",
  "arrow-left": "←",
  "arrow-right": "→",
  "arrow-down-up": "↓↑",
  "arrow-up-down": "↑↓",
  "arrows-up-down": "↓↑",
  "arrow-up-right": "↗",
  atom: "⚛",
  "circuit-board": "⊞",
  "battery-charging": "🔋",
  battery: "🔋",
  zap: "⚡",
  bolt: "⚡",
  lightbulb: "💡",
  check: "✓",
  "check-circle": "✓",
  "check-circle-2": "✓",
  x: "✕",
  "x-circle": "✕",
  info: "ℹ",
  "alert-triangle": "⚠",
  warning: "⚠",
  flame: "🔥",
  magnet: "🧲",
  sliders: "🎚",
  play: "▶",
  pause: "⏸",
  refresh: "↻",
  "rotate-ccw": "↺",
  copy: "⧉",
  clipboard: "⧉",
  "clipboard-copy": "⧉",
  "clipboard-check": "✓",
  book: "📘",
  "book-open": "📖",
  file: "📄",
  link: "🔗",
  sparkles: "✦",
  cpu: "▣"
};

function renderSvgIcon(name: string, size: string, color?: string): ReactElement | null {
  const strokeProps = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    style: color ? { color } : undefined,
    "aria-hidden": true
  };
  switch (name) {
    case "github":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" style={color ? { color } : undefined} aria-hidden="true">
          <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
        </svg>
      );
    case "database":
      return (
        <svg {...strokeProps}>
          <ellipse cx="12" cy="5" rx="8" ry="3" />
          <path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5" />
          <path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3" />
        </svg>
      );
    case "layers":
      return (
        <svg {...strokeProps}>
          <polygon points="12 2 2 7 12 12 22 7 12 2" />
          <polyline points="2 12 12 17 22 12" />
          <polyline points="2 17 12 22 22 17" />
        </svg>
      );
    case "network":
      return (
        <svg {...strokeProps}>
          <rect x="9" y="2" width="6" height="5" rx="1" />
          <rect x="2" y="16" width="6" height="5" rx="1" />
          <rect x="16" y="16" width="6" height="5" rx="1" />
          <path d="M12 7v4M5 16v-3a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3" />
        </svg>
      );
    case "brain":
      return (
        <svg {...strokeProps}>
          <path d="M9.5 3a3.5 3.5 0 0 0-3.4 4.3A3.5 3.5 0 0 0 5 14a3.5 3.5 0 0 0 3.5 6.5H12V3h-2.5Z" />
          <path d="M14.5 3a3.5 3.5 0 0 1 3.4 4.3A3.5 3.5 0 0 1 19 14a3.5 3.5 0 0 1-3.5 6.5H12V3h2.5Z" />
        </svg>
      );
    case "file-text":
      return (
        <svg {...strokeProps}>
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="8" y1="13" x2="16" y2="13" />
          <line x1="8" y1="17" x2="14" y2="17" />
        </svg>
      );
    case "code":
      return (
        <svg {...strokeProps}>
          <polyline points="16 18 22 12 16 6" />
          <polyline points="8 6 2 12 8 18" />
        </svg>
      );
    case "terminal":
      return (
        <svg {...strokeProps}>
          <polyline points="4 17 10 11 4 5" />
          <line x1="12" y1="19" x2="20" y2="19" />
        </svg>
      );
    case "git-branch":
      return (
        <svg {...strokeProps}>
          <line x1="6" y1="3" x2="6" y2="15" />
          <circle cx="18" cy="6" r="3" />
          <circle cx="6" cy="18" r="3" />
          <path d="M18 9a9 9 0 0 1-9 9" />
        </svg>
      );
    case "search":
      return (
        <svg {...strokeProps}>
          <circle cx="11" cy="11" r="7" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
        </svg>
      );
    case "globe":
      return (
        <svg {...strokeProps}>
          <circle cx="12" cy="12" r="9" />
          <line x1="3" y1="12" x2="21" y2="12" />
          <path d="M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
        </svg>
      );
    case "folder":
      return (
        <svg {...strokeProps}>
          <path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
        </svg>
      );
    case "external-link":
      return (
        <svg {...strokeProps}>
          <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
          <polyline points="15 3 21 3 21 9" />
          <line x1="10" y1="14" x2="21" y2="3" />
        </svg>
      );
    case "chevron-down":
      return (
        <svg {...strokeProps}>
          <polyline points="6 9 12 15 18 9" />
        </svg>
      );
    case "chevron-up":
      return (
        <svg {...strokeProps}>
          <polyline points="18 15 12 9 6 15" />
        </svg>
      );
    case "chevron-left":
      return (
        <svg {...strokeProps}>
          <polyline points="15 18 9 12 15 6" />
        </svg>
      );
    case "chevron-right":
      return (
        <svg {...strokeProps}>
          <polyline points="9 18 15 12 9 6" />
        </svg>
      );
    case "plus":
      return (
        <svg {...strokeProps}>
          <line x1="12" y1="5" x2="12" y2="19" />
          <line x1="5" y1="12" x2="19" y2="12" />
        </svg>
      );
    case "minus":
      return (
        <svg {...strokeProps}>
          <line x1="5" y1="12" x2="19" y2="12" />
        </svg>
      );
    case "eye":
      return (
        <svg {...strokeProps}>
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      );
    case "eye-off":
      return (
        <svg {...strokeProps}>
          <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
          <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c6.5 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
          <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3.5 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
          <line x1="2" y1="2" x2="22" y2="22" />
        </svg>
      );
    case "help-circle":
      return (
        <svg {...strokeProps}>
          <circle cx="12" cy="12" r="10" />
          <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
          <line x1="12" y1="17" x2="12.01" y2="17" />
        </svg>
      );
    default:
      return null;
  }
}

function dimensionValue(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return `${value}px`;
  if (typeof value === "string" && value) return value;
  return undefined;
}

function parseRgbColor(raw: string): { r: number; g: number; b: number; a: number } | null {
  const trimmed = raw.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(trimmed);
  if (hex) {
    const h = hex[1];
    if (h.length === 3) {
      return {
        r: parseInt(h[0] + h[0], 16),
        g: parseInt(h[1] + h[1], 16),
        b: parseInt(h[2] + h[2], 16),
        a: 1
      };
    }
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1
    };
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)$/i.exec(trimmed);
  if (rgb) {
    return {
      r: Number(rgb[1]),
      g: Number(rgb[2]),
      b: Number(rgb[3]),
      a: rgb[4] != null ? Number(rgb[4]) : 1
    };
  }
  return null;
}

function resolveSurfaceTheme(themeProp: unknown, backgroundProp: unknown): "dark" | "light" | undefined {
  if (themeProp === "dark" || themeProp === "light") return themeProp;
  if (typeof backgroundProp === "string" && !(backgroundProp in BG_COLOR_MAP)) {
    const parsed = parseRgbColor(backgroundProp);
    if (parsed && parsed.a >= 0.5) {
      const luminance = 0.299 * parsed.r + 0.587 * parsed.g + 0.114 * parsed.b;
      if (luminance < 150) return "dark";
    }
  }
  return undefined;
}

function spaceValue(value: unknown): string | undefined {
  if (value == null) return undefined;
  if (typeof value === "number") return GAP_SCALE[String(value)] || `${value * 4}px`;
  if (typeof value === "string") return GAP_SCALE[value] || value;
  return undefined;
}

function colorValue(value: unknown, map: Record<string, string>): string | undefined {
  if (typeof value !== "string" || !value) return undefined;
  return map[value] || value;
}

function DilText({ props, children }: { props: Record<string, unknown>; children: ReactNode }) {
  const inSvg = useContext(SvgContext);
  if (inSvg || "x" in props || "y" in props || "textAnchor" in props || "dominantBaseline" in props) {
    return React.createElement("text", props, children);
  }
  const style: CSSProperties = {};
  if (props.color) style.color = colorValue(props.color, TEXT_COLOR_MAP);
  if (props.weight === "bold" || props.weight === "semibold") style.fontWeight = 600;
  if (props.weight === "medium") style.fontWeight = 500;
  if (props.size === "xs") style.fontSize = "12px";
  else if (props.size === "sm") style.fontSize = "13px";
  else if (props.size === "lg") style.fontSize = "17px";
  else if (props.size === "xl") style.fontSize = "20px";
  if (typeof props.width === "string" || typeof props.width === "number") {
    style.width = dimensionValue(props.width);
    style.flexShrink = 0;
  }
  if (props.flex != null) style.flex = props.flex as CSSProperties["flex"];
  if (typeof props.textAlign === "string") style.textAlign = props.textAlign as CSSProperties["textAlign"];
  if (props.tabularNums) style.fontVariantNumeric = "tabular-nums";
  if (props.underline === "dotted") {
    style.textDecoration = "underline dotted";
    style.textUnderlineOffset = "3px";
  } else if (props.underline === "solid" || props.underline === true) {
    style.textDecoration = "underline";
    style.textUnderlineOffset = "3px";
  }
  if (props.inline) {
    return <span className="dil-text is-inline" style={style}>{children}</span>;
  }
  return <div className="dil-text" style={style}>{children}</div>;
}

function DilSvg({ props, children }: { props: Record<string, unknown>; children: ReactNode }) {
  return (
    <SvgContext.Provider value={true}>
      {React.createElement("svg", { className: "dil-svg", ...props }, children)}
    </SvgContext.Provider>
  );
}

function DilRadioGroup({ children, direction, gap, value, onChange, label, disabled }: DilControlProps["radioGroup"]) {
  const [groupId] = useState(() => `dil-rg-${Math.random().toString(36).slice(2, 9)}`);
  return (
    <RadioGroupContext.Provider value={{ name: groupId, value, disabled, onChange }}>
      <div className="dil-radio-group" role="radiogroup" aria-label={label} aria-disabled={disabled || undefined} style={{ flexDirection: direction, gap }}>
        {children}
      </div>
    </RadioGroupContext.Provider>
  );
}

function DilRadio({ children, value, checked: standaloneChecked, onChange, label, disabled }: DilControlProps["radio"]) {
  const group = useContext(RadioGroupContext);
  const checked = group ? group.value === value : standaloneChecked;
  return (
    <label className={`dil-radio${checked ? " is-checked" : ""}`}>
      <input
        type="radio"
        name={group?.name}
        value={value}
        checked={checked}
        aria-label={label}
        disabled={disabled || group?.disabled}
        onChange={() => {
          group?.onChange?.(value);
          onChange?.(value);
        }}
      />
      <span>{children}</span>
    </label>
  );
}

function controlAccessibility(props: Record<string, unknown>) {
  const label = props["aria-label"] ?? props.ariaLabel ?? props.label;
  return { label: typeof label === "string" ? label : undefined, disabled: Boolean(props.disabled) };
}

function controlChange<T>(props: Record<string, unknown>) {
  return typeof props.onChange === "function" ? props.onChange as (value: T) => void : undefined;
}

function stringControl(props: Record<string, unknown>) {
  return { ...controlAccessibility(props), value: String(props.value ?? ""), onChange: controlChange<string>(props) };
}

function normalizeOptions(raw: unknown): DilOption[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    if (typeof item === "string" || typeof item === "number") return { value: String(item), label: String(item) };
    if (item && typeof item === "object") {
      const obj = item as Record<string, unknown>;
      const value = obj.value != null ? String(obj.value) : obj.id != null ? String(obj.id) : String(obj.label ?? "");
      const label = obj.label != null ? String(obj.label) : value;
      return { value, label, disabled: Boolean(obj.disabled) };
    }
    return { value: "", label: "" };
  }).filter((item) => item.label || item.value);
}

let lastCopyAnnouncement = "";

function legacyCopyText(text: string): boolean {
  if (typeof document === "undefined") return false;
  const previousFocus = document.activeElement as HTMLElement | null;
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.style.cssText = "position:fixed;inset-block-start:0;opacity:0;pointer-events:none";
  document.body.append(field);
  field.select();
  try {
    return typeof document.execCommand === "function" && document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
    previousFocus?.focus?.({ preventScroll: true });
  }
}

function DilCodeBlock({ code, language }: { code: string; language?: string }) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [liveMessage, setLiveMessage] = useState("");
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const tokens = useMemo(() => highlightCode(code, language), [code, language]);
  const lang = language?.trim();

  useEffect(() => () => clearTimeout(resetTimerRef.current), []);

  const reportCopy = (ok: boolean) => {
    clearTimeout(resetTimerRef.current);
    setCopyState(ok ? "copied" : "failed");
    let msg = ok ? "已复制" : "复制失败";
    if (msg === lastCopyAnnouncement) msg += "\u00A0";
    lastCopyAnnouncement = msg;
    setLiveMessage(msg);
    resetTimerRef.current = setTimeout(() => {
      setCopyState("idle");
      setLiveMessage("");
    }, 2000);
  };

  const onCopy = () => {
    const fallback = () => reportCopy(legacyCopyText(code));
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(code).then(() => reportCopy(true)).catch(fallback);
    } else {
      fallback();
    }
  };

  return (
    <div className="dil-code-widget" data-language={lang || undefined}>
      <div className="dil-code-widget-header">
        <span className="dil-code-widget-lang">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="16 18 22 12 16 6" />
            <polyline points="8 6 2 12 8 18" />
          </svg>
          <span>{lang ? lang.toUpperCase() : "CODE"}</span>
        </span>
        <span className="dil-code-copy-wrap">
          <button
            type="button"
            className="dil-code-copy-btn"
            data-copied={copyState === "copied" ? "" : undefined}
            data-failed={copyState === "failed" ? "" : undefined}
            onClick={onCopy}
            aria-label={lang ? `复制 ${lang} 代码` : "复制代码"}
            title={copyState === "copied" ? "已复制" : copyState === "failed" ? "复制失败" : "复制代码"}
          >
            {copyState === "copied" ? "✓ 已复制" : copyState === "failed" ? "复制失败" : "复制"}
          </button>
          <span className="dil-sr-only" role="status">{liveMessage}</span>
        </span>
      </div>
      <pre className="dil-code-block">
        <code>
          {tokens.map((tok, idx) =>
            tok.kind === "plain"
              ? tok.value
              : <span key={idx} className={`dil-tok-${tok.kind}`}>{tok.value}</span>
          )}
        </code>
      </pre>
    </div>
  );
}

type ChartSeriesSpec = {
  dataKey: string;
  label: string;
  color?: string;
  valuePrefix?: string;
  valueSuffix?: string;
};

type ChartsWidgetV2Spec = {
  chartType: "line" | "area" | "bar" | "scatter";
  title?: string;
  subtitle?: string;
  xKey: string;
  xAxisLabel?: string;
  yAxisLabel?: string;
  xAxisScale?: string;
  yAxisMin?: number;
  yAxisMax?: number;
  series: ChartSeriesSpec[];
  data: Array<Record<string, unknown>>;
};

const CHART_PALETTE = [
  "#1e6b5a",
  "#2563eb",
  "#d97706",
  "#7c3aed",
  "#e11d48",
  "#0891b2"
];

function stripGenuiControlMarkers(raw: string): string {
  return raw.replace(/[\uE200-\uE20F]/g, "");
}

function extractGenuiJsonPayload(raw: string): unknown {
  const cleaned = stripGenuiControlMarkers(raw).trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

function parseChartsWidgetV2(widget: ClientDefinedWidgetData): ChartsWidgetV2Spec | null {
  const isChartCandidate =
    widget.widgetType === "charts_widget_v2"
    || widget.language === "recharts-json"
    || widget.category === "visualization"
    || (typeof widget.matchedText === "string" && widget.matchedText.includes("charts_widget_v2"));
  if (!isChartCandidate) return null;

  let payload: unknown = null;
  if (typeof widget.content === "string") {
    payload = extractGenuiJsonPayload(widget.content);
  } else if (widget.content && typeof widget.content === "object") {
    payload = widget.content;
  }
  if (!payload && typeof widget.matchedText === "string") {
    payload = extractGenuiJsonPayload(widget.matchedText);
  }
  if (!payload || typeof payload !== "object") return null;

  const obj = payload as Record<string, unknown>;
  const wrapper = obj.charts_widget_v2 && typeof obj.charts_widget_v2 === "object"
    ? (obj.charts_widget_v2 as Record<string, unknown>)
    : obj;
  const content = wrapper.content && typeof wrapper.content === "object"
    ? (wrapper.content as Record<string, unknown>)
    : wrapper;

  const rawData = Array.isArray(content.data) ? content.data.filter((d): d is Record<string, unknown> => Boolean(d && typeof d === "object")) : [];
  const rawSeries = Array.isArray(content.series) ? content.series : [];
  const xKey = typeof content.xKey === "string" ? content.xKey.trim() : "";
  if (!xKey || rawData.length === 0 || rawSeries.length === 0) return null;

  const series: ChartSeriesSpec[] = rawSeries
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object" && typeof (s as Record<string, unknown>).dataKey === "string"))
    .map((s) => ({
      dataKey: String(s.dataKey),
      label: typeof s.label === "string" && s.label.trim() ? s.label.trim() : String(s.dataKey),
      ...(typeof s.color === "string" && s.color.trim() ? { color: s.color.trim() } : {}),
      ...(typeof s.valuePrefix === "string" ? { valuePrefix: s.valuePrefix } : {}),
      ...(typeof s.valueSuffix === "string" ? { valueSuffix: s.valueSuffix } : {})
    }));
  if (series.length === 0) return null;

  const rawType = typeof content.chartType === "string" ? content.chartType.toLowerCase() : "line";
  const chartType: ChartsWidgetV2Spec["chartType"] =
    rawType === "bar" || rawType === "area" || rawType === "scatter" ? rawType : "line";

  return {
    chartType,
    ...(typeof content.title === "string" && content.title.trim() ? { title: content.title.trim() } : {}),
    ...(typeof content.subtitle === "string" && content.subtitle.trim() ? { subtitle: content.subtitle.trim() } : {}),
    xKey,
    ...(typeof content.xAxisLabel === "string" && content.xAxisLabel.trim() ? { xAxisLabel: content.xAxisLabel.trim() } : {}),
    ...(typeof content.yAxisLabel === "string" && content.yAxisLabel.trim() ? { yAxisLabel: content.yAxisLabel.trim() } : {}),
    ...(typeof content.xAxisScale === "string" ? { xAxisScale: content.xAxisScale } : {}),
    ...(typeof content.yAxisMin === "number" && Number.isFinite(content.yAxisMin) ? { yAxisMin: content.yAxisMin } : {}),
    ...(typeof content.yAxisMax === "number" && Number.isFinite(content.yAxisMax) ? { yAxisMax: content.yAxisMax } : {}),
    series,
    data: rawData
  };
}

function formatChartNumber(value: number): string {
  if (!Number.isFinite(value)) return "";
  const abs = Math.abs(value);
  if (abs === 0) return "0";
  if (abs >= 1000) return String(Math.round(value * 10) / 10);
  if (abs >= 10) return String(Math.round(value * 100) / 100);
  return String(Math.round(value * 1000) / 1000);
}

function DilChartWidget({ spec }: { spec: ChartsWidgetV2Spec }) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const gradPrefix = useId().replace(/[^a-zA-Z0-9_-]/g, "");

  const width = 640;
  const height = spec.xAxisLabel ? 268 : 244;
  const padLeft = 58;
  const padRight = 22;
  const padTop = 18;
  const padBottom = spec.xAxisLabel ? 54 : 34;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  // Gather numeric Y range across all series
  const yValues: number[] = [];
  for (const row of spec.data) {
    for (const s of spec.series) {
      const v = Number(row[s.dataKey]);
      if (Number.isFinite(v)) yValues.push(v);
    }
  }
  const dataYMin = yValues.length ? Math.min(...yValues) : 0;
  const dataYMax = yValues.length ? Math.max(...yValues) : 1;

  let yMin = spec.yAxisMin ?? (spec.chartType === "bar" ? Math.min(0, dataYMin) : dataYMin);
  let yMax = spec.yAxisMax ?? dataYMax;
  if (yMin === yMax) {
    const delta = Math.abs(yMin) > 0 ? Math.abs(yMin) * 0.2 : 1;
    yMin -= delta;
    yMax += delta;
  } else if (spec.yAxisMin === undefined && spec.yAxisMax === undefined) {
    const span = yMax - yMin;
    if (spec.chartType !== "bar") yMin -= span * 0.08;
    yMax += span * 0.08;
  }

  const yTickCount = 4;
  const yTicks = Array.from({ length: yTickCount + 1 }, (_, i) => yMin + ((yMax - yMin) * i) / yTickCount);
  const yToPx = (v: number) => padTop + plotH - ((v - yMin) / (yMax - yMin)) * plotH;

  // Determine linear vs categorical X positions
  const xNums = spec.data.map((row) => Number(row[spec.xKey]));
  const useLinearX = spec.chartType !== "bar" && spec.xAxisScale === "linear" && xNums.every((n) => Number.isFinite(n));
  const xMin = useLinearX ? Math.min(...xNums) : 0;
  const xMax = useLinearX ? Math.max(...xNums) : Math.max(1, spec.data.length - 1);
  const xToPx = (idx: number) => {
    if (spec.data.length === 1) return padLeft + plotW / 2;
    if (spec.chartType === "bar") {
      const slot = plotW / spec.data.length;
      return padLeft + slot * (idx + 0.5);
    }
    if (useLinearX && xMax > xMin) {
      return padLeft + ((xNums[idx]! - xMin) / (xMax - xMin)) * plotW;
    }
    return padLeft + (idx / (spec.data.length - 1)) * plotW;
  };

  // Pick evenly spaced X tick indices to avoid crowding
  const maxXTicks = 8;
  const xTickStep = spec.data.length > maxXTicks ? Math.ceil(spec.data.length / maxXTicks) : 1;
  const xTickIndices: number[] = [];
  for (let i = 0; i < spec.data.length; i += xTickStep) xTickIndices.push(i);
  if (spec.data.length > 1 && xTickIndices[xTickIndices.length - 1] !== spec.data.length - 1) {
    xTickIndices.push(spec.data.length - 1);
  }

  const primarySuffix = spec.series.length === 1 ? (spec.series[0]?.valueSuffix || "") : "";
  const primaryPrefix = spec.series.length === 1 ? (spec.series[0]?.valuePrefix || "") : "";
  const activeRow = activeIndex !== null ? spec.data[activeIndex] : null;

  const ariaLabel = spec.title || spec.xAxisLabel || spec.series.map((s) => s.label).join(" / ");

  return (
    <div className="dil-chart-card" onMouseLeave={() => setActiveIndex(null)}>
      <div className="dil-chart-header">
        <div className="dil-chart-title-wrap">
          {spec.title && <div className="dil-chart-title">{spec.title}</div>}
          <div className="dil-chart-legend" aria-label="图例">
            {spec.series.map((s, sIdx) => {
              const color = s.color || CHART_PALETTE[sIdx % CHART_PALETTE.length]!;
              return (
                <span key={s.dataKey} className="dil-chart-legend-item">
                  <span className="dil-chart-legend-dot" style={{ background: color }} aria-hidden="true" />
                  <span>{s.label}</span>
                </span>
              );
            })}
          </div>
        </div>
        {activeRow && (
          <div className="dil-chart-readout" aria-live="polite">
            <span className="dil-chart-readout-x">
              {spec.xAxisLabel ? `${spec.xAxisLabel.replace(/\s*\([^)]*\)$/, "")} ` : ""}
              {String(activeRow[spec.xKey] ?? "")}
            </span>
            {spec.series.map((s, sIdx) => {
              const val = Number(activeRow[s.dataKey]);
              if (!Number.isFinite(val)) return null;
              const color = s.color || CHART_PALETTE[sIdx % CHART_PALETTE.length]!;
              return (
                <span key={s.dataKey} className="dil-chart-readout-val">
                  <span className="dil-chart-legend-dot" style={{ background: color }} aria-hidden="true" />
                  <span>{`${s.valuePrefix || ""}${formatChartNumber(val)}${s.valueSuffix || ""}`}</span>
                </span>
              );
            })}
          </div>
        )}
      </div>

      <svg
        className="dil-chart-svg"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={ariaLabel}
      >
        <defs>
          {spec.series.map((s, sIdx) => {
            const color = s.color || CHART_PALETTE[sIdx % CHART_PALETTE.length]!;
            return (
              <linearGradient key={s.dataKey} id={`${gradPrefix}-area-${sIdx}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={color} stopOpacity="0.22" />
                <stop offset="100%" stopColor={color} stopOpacity="0.02" />
              </linearGradient>
            );
          })}
        </defs>

        {/* Horizontal gridlines & Y ticks */}
        {yTicks.map((tick, idx) => {
          const y = yToPx(tick);
          return (
            <g key={idx}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                className="dil-chart-grid-line"
              />
              <text
                x={padLeft - 8}
                y={y + 4}
                textAnchor="end"
                className="dil-chart-tick"
              >
                {`${primaryPrefix}${formatChartNumber(tick)}${primarySuffix}`}
              </text>
            </g>
          );
        })}

        {/* Baseline X axis */}
        <line
          x1={padLeft}
          x2={width - padRight}
          y1={padTop + plotH}
          y2={padTop + plotH}
          className="dil-chart-axis-line"
        />

        {/* Active vertical guide */}
        {activeIndex !== null && (
          <line
            x1={xToPx(activeIndex)}
            x2={xToPx(activeIndex)}
            y1={padTop}
            y2={padTop + plotH}
            className="dil-chart-crosshair"
          />
        )}

        {/* Series geometries */}
        {spec.chartType === "bar" ? (
          spec.data.map((row, idx) => {
            const slotW = plotW / spec.data.length;
            const groupW = Math.min(48, slotW * 0.68);
            const barW = Math.max(4, (groupW - (spec.series.length - 1) * 3) / spec.series.length);
            const baseZero = yToPx(Math.max(yMin, Math.min(yMax, 0)));
            return (
              <g key={idx}>
                {spec.series.map((s, sIdx) => {
                  const v = Number(row[s.dataKey]);
                  if (!Number.isFinite(v)) return null;
                  const yVal = yToPx(v);
                  const barTop = Math.min(yVal, baseZero);
                  const barH = Math.max(1, Math.abs(baseZero - yVal));
                  const barX = xToPx(idx) - groupW / 2 + sIdx * (barW + 3);
                  const color = s.color || CHART_PALETTE[sIdx % CHART_PALETTE.length]!;
                  return (
                    <rect
                      key={s.dataKey}
                      x={barX}
                      y={barTop}
                      width={barW}
                      height={barH}
                      rx={3}
                      fill={color}
                      opacity={activeIndex === null || activeIndex === idx ? 0.9 : 0.45}
                    />
                  );
                })}
              </g>
            );
          })
        ) : (
          spec.series.map((s, sIdx) => {
            const color = s.color || CHART_PALETTE[sIdx % CHART_PALETTE.length]!;
            const pts = spec.data
              .map((row, idx) => {
                const v = Number(row[s.dataKey]);
                if (!Number.isFinite(v)) return null;
                return { idx, x: xToPx(idx), y: yToPx(v), v };
              })
              .filter((p): p is { idx: number; x: number; y: number; v: number } => p !== null);

            if (pts.length === 0) return null;
            const linePath = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
            const areaPath = spec.chartType === "area" && pts.length > 1
              ? `${linePath} L${pts[pts.length - 1]!.x.toFixed(1)},${(padTop + plotH).toFixed(1)} L${pts[0]!.x.toFixed(1)},${(padTop + plotH).toFixed(1)} Z`
              : "";

            return (
              <g key={s.dataKey}>
                {areaPath && <path d={areaPath} fill={`url(#${gradPrefix}-area-${sIdx})`} />}
                {spec.chartType !== "scatter" && (
                  <path
                    d={linePath}
                    fill="none"
                    stroke={color}
                    strokeWidth={2.25}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
                {pts.map((p) => {
                  const isActive = activeIndex === p.idx;
                  return (
                    <circle
                      key={p.idx}
                      cx={p.x}
                      cy={p.y}
                      r={isActive ? 5 : (spec.chartType === "scatter" ? 4 : 3.2)}
                      fill={isActive ? color : "var(--dil-card-bg, #ffffff)"}
                      stroke={color}
                      strokeWidth={2}
                    />
                  );
                })}
              </g>
            );
          })
        )}

        {/* X axis ticks */}
        {xTickIndices.map((idx) => {
          const x = xToPx(idx);
          const rawVal = spec.data[idx]?.[spec.xKey];
          const label = typeof rawVal === "number" ? formatChartNumber(rawVal) : String(rawVal ?? "");
          return (
            <text
              key={idx}
              x={x}
              y={padTop + plotH + 18}
              textAnchor="middle"
              className="dil-chart-tick"
            >
              {label}
            </text>
          );
        })}

        {/* X axis title */}
        {spec.xAxisLabel && (
          <text
            x={padLeft + plotW / 2}
            y={height - 8}
            textAnchor="middle"
            className="dil-chart-axis-label"
          >
            {spec.xAxisLabel}
          </text>
        )}

        {/* Interactive hover hit zones */}
        {spec.data.map((_, idx) => {
          const cx = xToPx(idx);
          const prevX = idx > 0 ? xToPx(idx - 1) : padLeft;
          const nextX = idx < spec.data.length - 1 ? xToPx(idx + 1) : width - padRight;
          const left = idx === 0 ? padLeft : (prevX + cx) / 2;
          const right = idx === spec.data.length - 1 ? width - padRight : (cx + nextX) / 2;
          return (
            <rect
              key={idx}
              x={left}
              y={padTop}
              width={Math.max(8, right - left)}
              height={plotH}
              fill="transparent"
              style={{ cursor: "crosshair" }}
              onMouseEnter={() => setActiveIndex(idx)}
            />
          );
        })}
      </svg>
    </div>
  );
}

function renderDilPrimitive(
  type: string,
  rawProps: Record<string, unknown> | null,
  children: ReactNode,
  clientDefinedWidgets?: Record<string, ClientDefinedWidgetData>
): ReactElement | null {
  const props = rawProps || {};
  const key = props.key as React.Key | undefined;

  if (type === "svg") return <DilSvg key={key} props={omitKey(props)}>{children}</DilSvg>;
  if (type === "text") return <DilText key={key} props={omitKey(props)}>{children}</DilText>;
  if (SVG_TAGS.has(type)) return React.createElement(type, props, children);

  switch (type) {
    case "card": {
      const theme = resolveSurfaceTheme(props.theme, props.background);
      const style: CSSProperties = {
        gap: spaceValue(props.gap) || "10px",
        padding: spaceValue(props.padding) || "14px",
        background: colorValue(props.background, BG_COLOR_MAP) || "var(--dil-card-bg, #ffffff)",
        borderRadius: RADIUS_SCALE[String(props.radius || "xl")] || "14px"
      };
      return <section key={key} className="dil-card" data-theme={theme} style={style}>{children}</section>;
    }
    case "box":
    case "col": {
      const size = dimensionValue(props.size);
      const width = dimensionValue(props.width) ?? size;
      const height = dimensionValue(props.height) ?? size;
      const theme = resolveSurfaceTheme(props.theme, props.background);
      const style: CSSProperties = {
        display: "flex",
        flexDirection: type === "col" ? "column" : (props.direction === "row" ? "row" : "column"),
        gap: spaceValue(props.gap),
        padding: spaceValue(props.padding),
        background: colorValue(props.background, BG_COLOR_MAP),
        borderRadius: props.radius ? (RADIUS_SCALE[String(props.radius)] || String(props.radius)) : undefined,
        border: props.border ? "1px solid var(--dil-border, rgba(0, 0, 0, 0.10))" : undefined,
        overflow: props.clip ? "hidden" : undefined,
        flex: props.flex != null ? (props.flex as CSSProperties["flex"]) : undefined,
        minWidth: props.flex != null ? 0 : undefined,
        width,
        height,
        alignItems: size ? "center" : mapAlign(props.align),
        justifyContent: size ? "center" : mapJustify(props.justify),
        flexShrink: size || width ? 0 : undefined
      };
      return <div key={key} className="dil-box" data-theme={theme} style={style}>{children}</div>;
    }
    case "pressable": {
      const onClick = typeof props.onClick === "function" ? props.onClick as () => void : undefined;
      if (onClick) {
        return (
          <button
            key={key}
            type="button"
            className={`dil-pressable${props.inline ? " is-inline" : ""}`}
            onClick={onClick}
          >
            {children}
          </button>
        );
      }
      if (props.inline) {
        return <span key={key} className="dil-pressable is-inline">{children}</span>;
      }
      return <div key={key} className="dil-pressable">{children}</div>;
    }
    case "__chatgptClientDefinedWidget": {
      const invocationId = typeof props.invocationId === "string" ? props.invocationId : "";
      const widget = invocationId ? clientDefinedWidgets?.[invocationId] : undefined;
      if (!widget) return null;
      const chartSpec = parseChartsWidgetV2(widget);
      if (chartSpec) {
        return <DilChartWidget key={key} spec={chartSpec} />;
      }
      const isCodeBlock = widget.widgetType === "code_block" || widget.category === "code_block" || typeof widget.content === "string";
      if (isCodeBlock && typeof widget.content === "string") {
        return <DilCodeBlock key={key} code={widget.content} language={widget.language} />;
      }
      if (widget.matchedText) {
        const cleaned = stripGenuiControlMarkers(widget.matchedText).trim();
        if (cleaned.startsWith("genui{") || widget.category === "visualization") {
          return (
            <div key={key} className="dil-chart-fallback">
              <div className="dil-caption">暂不支持的内嵌组件（{widget.widgetType || widget.category || "genui"}）</div>
            </div>
          );
        }
        return <DilCodeBlock key={key} code={cleaned} />;
      }
      return null;
    }
    case "row": {
      const style: CSSProperties = {
        display: "flex",
        flexDirection: "row",
        flexWrap: props.wrap === false ? "nowrap" : "wrap",
        alignItems: mapAlign(props.align) || "center",
        justifyContent: mapJustify(props.justify),
        gap: spaceValue(props.gap) || "8px"
      };
      return <div key={key} className="dil-row" style={style}>{children}</div>;
    }
    case "grid": {
      const cols = typeof props.columns === "number" && props.columns > 0 ? props.columns : 2;
      const style: CSSProperties = {
        display: "grid",
        gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
        gap: spaceValue(props.gap) || "12px"
      };
      return <div key={key} className="dil-grid" style={style}>{children}</div>;
    }
    case "grid-item":
      return <div key={key} className="dil-grid-item">{children}</div>;
    case "spacer":
      return <div key={key} className="dil-spacer" style={{ flex: 1 }} />;
    case "divider": {
      const dividerColor = colorValue(props.color, TEXT_COLOR_MAP);
      const style: CSSProperties | undefined = dividerColor ? { borderTopColor: dividerColor } : undefined;
      return <hr key={key} className="dil-divider" style={style} />;
    }
    case "title": {
      const size = String(props.size || "md");
      const Tag = size === "2xl" || size === "xl" ? "h2" : size === "lg" ? "h3" : "h4";
      const style: CSSProperties = {
        color: colorValue(props.color, TEXT_COLOR_MAP),
        textAlign: typeof props.textAlign === "string" ? (props.textAlign as CSSProperties["textAlign"]) : undefined,
        fontVariantNumeric: props.tabularNums ? "tabular-nums" : undefined
      };
      return React.createElement(Tag, { key, className: `dil-title dil-title-${size}`, style }, children);
    }
    case "caption": {
      const style: CSSProperties = {
        color: colorValue(props.color, TEXT_COLOR_MAP) || "var(--dil-muted, #64748b)",
        textAlign: typeof props.textAlign === "string" ? (props.textAlign as CSSProperties["textAlign"]) : undefined
      };
      return <div key={key} className="dil-caption" style={style}>{children}</div>;
    }
    case "label":
      return <span key={key} className="dil-label">{children}</span>;
    case "bold":
      return <strong key={key}>{children}</strong>;
    case "italic":
      return <em key={key}>{children}</em>;
    case "code":
      return <code key={key} className="dil-inline-code">{children}</code>;
    case "code-block": {
      const lang = typeof props.language === "string" ? props.language : undefined;
      if (typeof children === "string") {
        return <DilCodeBlock key={key} code={children} language={lang} />;
      }
      return <pre key={key} className="dil-code-block"><code>{children}</code></pre>;
    }
    case "list": {
      const ordered = props.marker === "number" || props.marker === "decimal" || props.ordered === true;
      return ordered
        ? <ol key={key} className="dil-list">{children}</ol>
        : <ul key={key} className="dil-list">{children}</ul>;
    }
    case "list-item":
      return <li key={key} className="dil-list-item">{children}</li>;
    case "table":
      return <div key={key} className="dil-table-wrap"><table className="dil-table"><tbody>{children}</tbody></table></div>;
    case "table-row":
      return <tr key={key}>{children}</tr>;
    case "table-cell":
      return props.header ? <th key={key} scope="col">{children}</th> : <td key={key}>{children}</td>;
    case "button": {
      const control = {
        ...controlAccessibility(props),
        children,
        variant: String(props.variant || "solid"),
        color: String(props.color || "primary"),
        size: String(props.size || "md"),
        block: Boolean(props.block),
        onClick: typeof props.onClick === "function" ? props.onClick as () => void : undefined
      };
      return (
        <DilControl key={key} name="button" controlProps={control} fallback={
          <button
            type="button"
            disabled={control.disabled}
            aria-label={control.label}
            className={`dil-button dil-btn-${control.variant} dil-btn-${control.color} dil-btn-${control.size}${control.block ? " is-block" : ""}`}
            onClick={control.onClick}
          >
            {children}
          </button>
        } />
      );
    }
    case "slider": {
      const min = Number(props.min ?? 0);
      const value = Number(props.value ?? min);
      const control = {
        ...controlAccessibility(props),
        min,
        max: Number(props.max ?? 100),
        step: Number(props.step ?? 1),
        value: Number.isFinite(value) ? value : min,
        onChange: controlChange<number>(props),
        marks: Array.isArray(props.marks)
          ? props.marks.filter((m): m is { value: number; label?: string } => Boolean(m && typeof m === "object" && "value" in m))
          : []
      };
      return (
        <DilControl key={key} name="slider" controlProps={control} fallback={
          <div className="dil-slider-wrap">
            <input
              type="range"
              className="dil-slider"
              aria-label={control.label}
              disabled={control.disabled}
              min={control.min}
              max={control.max}
              step={control.step}
              value={control.value}
              onChange={(event) => control.onChange?.(Number(event.target.value))}
            />
            {control.marks.length > 0 && (
              <div className="dil-slider-marks">
                {control.marks.map((mark, index) => <span key={index}>{mark.label ?? String(mark.value)}</span>)}
              </div>
            )}
          </div>
        } />
      );
    }
    case "checkbox": {
      const control = {
        ...controlAccessibility(props),
        children,
        checked: Boolean(props.checked),
        lineThrough: Boolean(props.lineThrough),
        onChange: controlChange<boolean>(props)
      };
      return (
        <DilControl key={key} name="checkbox" controlProps={control} fallback={
          <label className={`dil-checkbox${control.checked ? " is-checked" : ""}${control.lineThrough ? " is-struck" : ""}`}>
            <input
              type="checkbox"
              className="dil-checkbox-input"
              aria-label={control.label}
              disabled={control.disabled}
              checked={control.checked}
              onChange={(event) => control.onChange?.(event.target.checked)}
            />
            <span className="dil-checkbox-circle" aria-hidden="true">{control.checked ? "✓" : ""}</span>
            {children != null && <span className="dil-checkbox-label">{children}</span>}
          </label>
        } />
      );
    }
    case "radio-group": {
      const control: DilControlProps["radioGroup"] = {
        ...stringControl(props),
        children,
        direction: props.direction === "row" ? "row" : "column",
        gap: spaceValue(props.gap) || "6px"
      };
      return <DilControl key={key} name="radioGroup" controlProps={control} fallback={<DilRadioGroup {...control} />} />;
    }
    case "radio": {
      const control = { ...stringControl(props), children, checked: Boolean(props.checked) };
      return <DilControl key={key} name="radio" controlProps={control} fallback={<DilRadio {...control} />} />;
    }
    case "segmented-control": {
      const control = { ...stringControl(props), options: normalizeOptions(props.options) };
      return (
        <DilControl key={key} name="segmented" controlProps={control} fallback={
          <div className="dil-segmented" role="group" aria-label={control.label}>
            {control.options.map((opt) => (
              <button
                key={opt.value}
                type="button"
                disabled={control.disabled || opt.disabled}
                aria-pressed={opt.value === control.value}
                className={`dil-seg-btn${opt.value === control.value ? " is-active" : ""}`}
                onClick={() => control.onChange?.(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        } />
      );
    }
    case "select": {
      const control = { ...stringControl(props), options: normalizeOptions(props.options) };
      return (
        <DilControl key={key} name="select" controlProps={control} fallback={
          <select
            className="dil-select"
            aria-label={control.label}
            disabled={control.disabled}
            value={control.value}
            onChange={(event) => control.onChange?.(event.target.value)}
          >
            {control.options.map((opt) => (
              <option key={opt.value} value={opt.value} disabled={opt.disabled}>{opt.label}</option>
            ))}
          </select>
        } />
      );
    }
    case "input": {
      const control = {
        ...stringControl(props),
        type: String(props.inputType || props.type || "text"),
        placeholder: typeof props.placeholder === "string" ? props.placeholder : undefined,
        readOnly: Boolean(props.readOnly)
      };
      return (
        <DilControl key={key} name="input" controlProps={control} fallback={
          <input
            type={control.type}
            className="dil-input"
            aria-label={control.label}
            disabled={control.disabled}
            readOnly={control.readOnly}
            placeholder={control.placeholder}
            value={control.value}
            onChange={(event) => control.onChange?.(event.target.value)}
          />
        } />
      );
    }
    case "math": {
      const raw = typeof props.value === "string"
        ? props.value
        : typeof props.value === "number"
          ? String(props.value)
          : typeof children === "string"
            ? children
            : Array.isArray(children)
              ? children.filter((item) => typeof item === "string" || typeof item === "number").join("")
              : "";
      return <MathFormula key={key} value={raw} display={props.block ? "block" : "inline"} />;
    }
    case "icon": {
      const name = String(props.name || "");
      const size = props.size === "3xl"
        ? "28px"
        : props.size === "2xl"
          ? "22px"
          : props.size === "xl"
            ? "18px"
            : props.size === "lg"
              ? "16px"
              : props.size === "sm"
                ? "13px"
                : "14px";
      const iconColor = colorValue(props.color, TEXT_COLOR_MAP);
      const svgIcon = renderSvgIcon(name, size, iconColor);
      if (svgIcon) {
        return (
          <span key={key} className="dil-icon dil-icon-svg" aria-hidden="true" style={{ color: iconColor }}>
            {svgIcon}
          </span>
        );
      }
      const glyph = ICON_GLYPHS[name] || "•";
      return (
        <span
          key={key}
          className="dil-icon"
          aria-hidden="true"
          style={{ fontSize: size, color: iconColor }}
        >
          {glyph}
        </span>
      );
    }
    default:
      return <div key={key} className="dil-unknown-tag" data-dil-tag={type}>{children}</div>;
  }
}

function createHostComponents(appData?: Record<string, unknown>) {
  const opGenui = appData?.opGenui && typeof appData.opGenui === "object"
    ? appData.opGenui as Record<string, unknown>
    : undefined;
  const results = opGenui?.componentResults && typeof opGenui.componentResults === "object"
    ? opGenui.componentResults as Record<string, Record<string, unknown>>
    : {};

  const resolveState = (props: Record<string, unknown>) => {
    const id = typeof props.__resolutionId === "string" ? props.__resolutionId : "";
    const entry = id ? results[id] : undefined;
    return entry?.state && typeof entry.state === "object" ? entry.state as Record<string, unknown> : undefined;
  };

  const hasRenderableChildren = (value: unknown): boolean => {
    if (value === null || value === undefined || typeof value === "boolean") return false;
    if (typeof value === "string") return value.trim().length > 0;
    if (Array.isArray(value)) return value.some(hasRenderableChildren);
    return true;
  };

  const Link = (props: Record<string, unknown>) => {
    const state = resolveState(props);
    const url = String(state?.url || props.url || "");
    const isHttp = /^https?:/i.test(url);
    if (hasRenderableChildren(props.children)) {
      const tooltip = String(state?.title && state.title !== state.domain ? state.title : url);
      return isHttp ? (
        <a className="dil-inline-link" href={url} target="_blank" rel="noopener noreferrer" title={tooltip || undefined}>
          {props.children as ReactNode}
          <span className="dil-link-arrow" aria-hidden="true">↗</span>
        </a>
      ) : (
        <span className="dil-inline-link is-static" title={url || undefined}>{props.children as ReactNode}</span>
      );
    }
    const title = String(props.title || state?.title || url || "链接");
    return isHttp
      ? <a className="dil-link-pill" href={url} target="_blank" rel="noopener noreferrer">🔗 {title}</a>
      : <span className="dil-link-pill is-static" title={url}>📎 {title}</span>;
  };

  const Cite = (props: Record<string, unknown>) => {
    const state = resolveState(props);
    const rawItems = Array.isArray(state?.items) ? state.items : [];
    const items = rawItems
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map((item) => ({
        url: String(item.url || ""),
        label: String(item.source_label || item.source_name || item.domain || item.title || "").trim(),
        title: String(item.title || item.source_label || item.url || "").trim()
      }))
      .filter((item) => Boolean(item.label || item.url));

    if (!items.length) return null;
    const first = items[0];
    const displayLabel = first.label || "来源";
    const extraCount = items.length > 1 ? ` +${items.length - 1}` : "";
    const tooltip = items.map((item) => item.title).filter(Boolean).join("\n");
    const isHttp = /^https?:/i.test(first.url);

    return isHttp ? (
      <a className="dil-cite-pill" href={first.url} target="_blank" rel="noopener noreferrer" title={tooltip || undefined}>
        {displayLabel}{extraCount}
      </a>
    ) : (
      <span className="dil-cite-pill" title={tooltip || undefined}>
        {displayLabel}{extraCount}
      </span>
    );
  };

  const MemoryCite = (props: Record<string, unknown>) => {
    const state = resolveState(props);
    const label = String(state?.label || state?.title || props.label || props.title || "").trim();
    if (!label) return null;
    return <span className="dil-cite-pill is-memory" title={label}>{label}</span>;
  };

  const FileCite = (props: Record<string, unknown>) => {
    const state = resolveState(props);
    const payload = state?.file_action_payload && typeof state.file_action_payload === "object"
      ? state.file_action_payload as Record<string, unknown>
      : undefined;
    const fileName = String(state?.file_name || payload?.file_name || props.ref_id || "参考文件");
    const pageStart = payload?.page_range_start;
    const pageEnd = payload?.page_range_end;
    const pageLabel = pageStart != null ? (pageEnd != null && pageEnd !== pageStart ? ` P.${pageStart}-${pageEnd}` : ` P.${pageStart}`) : "";
    const snippet = typeof payload?.snippet === "string" ? payload.snippet : "";
    return <span className="dil-file-cite" title={snippet || fileName}>📄 {fileName}{pageLabel}</span>;
  };

  const isSafeImageSrc = (src: string): boolean => {
    const trimmed = src.trim();
    if (!trimmed) return false;
    if (/^https?:\/\//i.test(trimmed)) return true;
    if (/^\/api\/assets\/[a-f0-9]{64}(?:\?token=[a-zA-Z0-9_.-]+)?$/i.test(trimmed)) return true;
    if (/^(?:\.\/|(?:\.\.\/)+)?assets\/[a-zA-Z0-9/_.-]+$/.test(trimmed)) {
      const subPath = trimmed.slice(trimmed.indexOf("assets/"));
      if (!subPath.includes("..")) return true;
    }
    if (/^(?:blob:|data:image\/)/i.test(trimmed)) return true;
    return false;
  };

  const extractImages = (state?: Record<string, unknown>) => {
    const raw = Array.isArray(state?.images) ? state.images : [];
    return raw
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map((item) => ({
        src: String(item.content_url || item.original_content_url || item.thumbnail_url || ""),
        title: String(item.title || item.image_search_query || ""),
        sourceUrl: String(item.url || "")
      }))
      .filter((item) => isSafeImageSrc(item.src));
  };

  const parseAspectRatio = (raw: unknown): string | undefined => {
    if (typeof raw !== "string") return undefined;
    const match = /^\s*(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)\s*$/.exec(raw);
    return match ? `${match[1]} / ${match[2]}` : undefined;
  };

  const ImageLightbox = ({
    images,
    activeIndex,
    onClose,
    onSelect
  }: {
    images: Array<{ src: string; title: string; sourceUrl: string }>;
    activeIndex: number;
    onClose: () => void;
    onSelect: (index: number) => void;
  }) => {
    const dialogRef = useRef<HTMLDialogElement | null>(null);
    const titleId = useId();
    const current = images[activeIndex];

    useEffect(() => {
      const dialog = dialogRef.current;
      if (!dialog) return;

      if (typeof dialog.showModal === "function") {
        if (!dialog.open) dialog.showModal();
      } else {
        dialog.setAttribute("open", "");
      }

      const handleClose = () => {
        dialog.returnValue = "";
        onClose();
      };
      dialog.addEventListener("close", handleClose);

      let removePointerListeners: (() => void) | undefined;
      if (typeof HTMLDialogElement !== "undefined" && !("closedBy" in HTMLDialogElement.prototype)) {
        const isOutside = (e: PointerEvent) => {
          const r = dialog.getBoundingClientRect();
          return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
        };
        let pressedOutside = false;
        const onPointerDown = (e: PointerEvent) => { pressedOutside = isOutside(e); };
        const onPointerUp = (e: PointerEvent) => {
          if (pressedOutside && isOutside(e)) {
            if (typeof dialog.close === "function") dialog.close();
            else handleClose();
          }
          pressedOutside = false;
        };
        dialog.addEventListener("pointerdown", onPointerDown);
        dialog.addEventListener("pointerup", onPointerUp);
        removePointerListeners = () => {
          dialog.removeEventListener("pointerdown", onPointerDown);
          dialog.removeEventListener("pointerup", onPointerUp);
        };
      }

      return () => {
        dialog.removeEventListener("close", handleClose);
        removePointerListeners?.();
        if (dialog.open && typeof dialog.close === "function") {
          dialog.close();
        }
      };
    }, [onClose]);

    if (!current) return null;
    const hasHttpSource = /^https?:/i.test(current.sourceUrl);
    const requestClose = () => {
      const dialog = dialogRef.current;
      if (dialog && typeof dialog.close === "function" && dialog.open) {
        dialog.close();
      } else {
        onClose();
      }
    };

    return (
      <dialog
        ref={dialogRef}
        className="dil-lightbox"
        aria-labelledby={titleId}
        {...({ closedby: "any" } as Record<string, unknown>)}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="dil-lightbox-panel">
          <div className="dil-lightbox-header">
            <h1 id={titleId} className="dil-lightbox-counter">
              {images.length > 1 ? `${activeIndex + 1} / ${images.length}` : "图片预览"}
            </h1>
            <button type="button" className="dil-lightbox-close" autoFocus onClick={requestClose} aria-label="关闭">✕</button>
          </div>
          <div className="dil-lightbox-body">
            <img src={current.src} alt={current.title} referrerPolicy="no-referrer" />
          </div>
          {(current.title || hasHttpSource) && (
            <div className="dil-lightbox-footer">
              {current.title && <span className="dil-lightbox-title">{current.title}</span>}
              {hasHttpSource && (
                <a className="dil-lightbox-source" href={current.sourceUrl} target="_blank" rel="noopener noreferrer">
                  查看来源 ↗
                </a>
              )}
            </div>
          )}
          {images.length > 1 && (
            <div className="dil-lightbox-thumbs">
              {images.map((img, idx) => (
                <button
                  key={idx}
                  type="button"
                  aria-label={`查看第 ${idx + 1} 张图片`}
                  aria-pressed={idx === activeIndex}
                  className={`dil-lightbox-thumb${idx === activeIndex ? " is-active" : ""}`}
                  onClick={() => onSelect(idx)}
                >
                  <img src={img.src} alt={img.title} referrerPolicy="no-referrer" />
                </button>
              ))}
            </div>
          )}
        </div>
      </dialog>
    );
  };

  const GalleryIcon = ({ size = 14 }: { size?: number }) => (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M18 22H4a2 2 0 0 1-2-2V6" />
      <rect width="16" height="16" x="6" y="2" rx="2" />
      <circle cx="11.5" cy="7.5" r="1.5" />
      <path d="m22 13-3.5-3.5a2 2 0 0 0-2.828 0L9 16" />
    </svg>
  );

  const AsyncImage = (props: Record<string, unknown>) => {
    const [open, setOpen] = useState(false);
    const state = resolveState(props);
    const images = extractImages(state);
    const first = images[0];
    const ratio = parseAspectRatio(props.aspectRatio || state?.frame_aspect_ratio) || "4 / 3";
    if (!first) {
      return (
        <div className="dil-image-fallback" style={{ aspectRatio: ratio }}>
          <GalleryIcon size={15} />
          <span>{String(props.query || "图片")}</span>
        </div>
      );
    }
    return (
      <>
        <button
          type="button"
          className="dil-async-image"
          style={{ aspectRatio: ratio }}
          title={first.title || String(props.query || "")}
          onClick={() => setOpen(true)}
        >
          <img src={first.src} alt={first.title || String(props.query || "")} loading="lazy" referrerPolicy="no-referrer" />
        </button>
        {open && <ImageLightbox images={[first]} activeIndex={0} onClose={() => setOpen(false)} onSelect={() => undefined} />}
      </>
    );
  };

  const AsyncImageGroup = (props: Record<string, unknown>) => {
    const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
    const state = resolveState(props);
    const images = extractImages(state);
    if (!images.length) {
      return (
        <div className="dil-image-fallback">
          <GalleryIcon size={15} />
          <span>图集</span>
        </div>
      );
    }

    const layout = String(state?.layout || props.layout || "bento");
    if (images.length === 1) {
      return (
        <>
          <button
            type="button"
            className="dil-async-image"
            style={{ aspectRatio: "16 / 10" }}
            title={images[0].title}
            onClick={() => setLightboxIndex(0)}
          >
            <img src={images[0].src} alt={images[0].title} loading="lazy" referrerPolicy="no-referrer" />
          </button>
          {lightboxIndex !== null && (
            <ImageLightbox images={images} activeIndex={lightboxIndex} onClose={() => setLightboxIndex(null)} onSelect={setLightboxIndex} />
          )}
        </>
      );
    }

    if (images.length === 2 || layout !== "bento") {
      return (
        <>
          <div className="dil-image-pair">
            {images.slice(0, 4).map((img, index) => (
              <button
                key={index}
                type="button"
                className="dil-bento-tile"
                title={img.title}
                onClick={() => setLightboxIndex(index)}
              >
                <img src={img.src} alt={img.title} loading="lazy" referrerPolicy="no-referrer" />
                {index === 3 && images.length > 4 && (
                  <span className="dil-bento-count">+{images.length - 4}</span>
                )}
              </button>
            ))}
          </div>
          {lightboxIndex !== null && (
            <ImageLightbox images={images} activeIndex={lightboxIndex} onClose={() => setLightboxIndex(null)} onSelect={setLightboxIndex} />
          )}
        </>
      );
    }

    // ChatGPT Bento layout: 1 large hero tile (left 2/3) + 2 stacked tiles (right 1/3) + count badge
    return (
      <>
        <div className="dil-bento-grid">
          <button
            type="button"
            className="dil-bento-tile dil-bento-hero"
            title={images[0].title}
            onClick={() => setLightboxIndex(0)}
          >
            <img src={images[0].src} alt={images[0].title} loading="lazy" referrerPolicy="no-referrer" />
          </button>
          <button
            type="button"
            className="dil-bento-tile"
            title={images[1].title}
            onClick={() => setLightboxIndex(1)}
          >
            <img src={images[1].src} alt={images[1].title} loading="lazy" referrerPolicy="no-referrer" />
          </button>
          <button
            type="button"
            className="dil-bento-tile"
            title={images[2].title}
            onClick={() => setLightboxIndex(2)}
          >
            <img src={images[2].src} alt={images[2].title} loading="lazy" referrerPolicy="no-referrer" />
            {images.length > 3 && (
              <span className="dil-bento-count" aria-label={`共 ${images.length} 张图片`}>
                <GalleryIcon size={13} />
                <span>{images.length}</span>
              </span>
            )}
          </button>
        </div>
        {lightboxIndex !== null && (
          <ImageLightbox images={images} activeIndex={lightboxIndex} onClose={() => setLightboxIndex(null)} onSelect={setLightboxIndex} />
        )}
      </>
    );
  };

  return { Link, FileCite, AsyncImage, AsyncImageGroup, Cite, MemoryCite };
}

function compileDilRoot(interactive: InteractiveData): React.ComponentType | null {
  if (!interactive.code) return null;
  const constants = interactive.constants || {};
  const appData = interactive.appData || {};
  const clientDefinedWidgets = interactive.clientDefinedWidgets;
  const hostComponents = createHostComponents(appData);

  const renderedRef: { current: ReactNode } = { current: null };

  const DIL = {
    render(element: ReactNode) {
      renderedRef.current = element;
    },
    useState<T>(initial: T | (() => T), _options?: unknown) {
      return React.useState(initial);
    },
    useMemo: React.useMemo,
    useEffect: React.useEffect,
    useCallback: React.useCallback,
    useRef: React.useRef,
    useConstants() {
      return constants;
    },
    useAppData<T = unknown>(selector?: (data: Record<string, unknown>) => T) {
      return typeof selector === "function" ? selector(appData) : appData;
    }
  };

  const createDilElement = (type: unknown, props: Record<string, unknown> | null, ...children: ReactNode[]): ReactElement | null => {
    const keyedChildren = children.length <= 1
      ? children[0]
      : React.createElement(React.Fragment, null, ...children);
    if (typeof type === "string") {
      return renderDilPrimitive(type, props, keyedChildren, clientDefinedWidgets);
    }
    return React.createElement(type as React.ElementType, props, ...children);
  };

  const __dil = {
    Fragment: React.Fragment,
    jsx: createDilElement,
    jsxs: createDilElement
  };

  const GenUI = {
    openUrl(url: unknown) {
      if (typeof url === "string" && /^https?:/i.test(url) && typeof window !== "undefined") {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    },
    issueNewTurn(_prompt: unknown) {
      // No-op in offline exported HTML / preview snapshots.
    }
  };

  const extraNames = (interactive.requiredComponents || []).filter(
    (name) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) && !(name in hostComponents)
  );
  const extraFallback = (name: string) => (props: Record<string, unknown>) => (
    <span className="dil-link-pill is-static">{String(props.title || name)}</span>
  );

  const paramNames = [
    "DIL", "__dil", "GenUI",
    "Link", "FileCite", "AsyncImage", "AsyncImageGroup", "Cite", "MemoryCite",
    ...extraNames,
    "window", "document", "fetch", "XMLHttpRequest", "localStorage", "sessionStorage"
  ];
  const paramValues = [
    DIL, __dil, GenUI,
    hostComponents.Link, hostComponents.FileCite, hostComponents.AsyncImage, hostComponents.AsyncImageGroup, hostComponents.Cite, hostComponents.MemoryCite,
    ...extraNames.map(extraFallback),
    undefined, undefined, undefined, undefined, undefined, undefined
  ];

  const runner = new Function(...paramNames, interactive.code);
  runner(...paramValues);

  const renderedElement = renderedRef.current;
  const renderWrappedTree = (tree: ReactNode, wrapItem: TopLevelItemWrapper | null): ReactNode => {
    if (!wrapItem) return tree;
    if (React.isValidElement(tree) && tree.type === React.Fragment) {
      const rawChildren = (tree.props as { children?: ReactNode }).children;
      const list = Array.isArray(rawChildren) ? rawChildren : [rawChildren];
      return (
        <>
          {list.map((child, index) => {
            if (child === null || child === undefined || typeof child === "boolean") return null;
            return <React.Fragment key={index}>{wrapItem(index, child)}</React.Fragment>;
          })}
        </>
      );
    }
    if (tree === null || tree === undefined || typeof tree === "boolean") return null;
    return wrapItem(0, tree);
  };

  if (React.isValidElement(renderedElement) && typeof renderedElement.type === "function") {
    const RawRoot = renderedElement.type as (props: Record<string, unknown>) => ReactNode;
    return function WrappedDilRoot() {
      const wrapItem = useContext(TopLevelWrapperContext);
      const tree = RawRoot(renderedElement.props as Record<string, unknown>);
      return <>{renderWrappedTree(tree, wrapItem)}</>;
    };
  }
  if (renderedElement != null) {
    const staticEl = renderedElement;
    return function StaticDilRoot() {
      const wrapItem = useContext(TopLevelWrapperContext);
      return <>{renderWrappedTree(staticEl, wrapItem)}</>;
    };
  }
  return null;
}

class DilErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { hasError: boolean }
> {
  constructor(props: { fallback: ReactNode; children: ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

function getInteractiveFingerprint(interactive?: InteractiveData): string {
  if (!interactive?.code) return "";
  try {
    return JSON.stringify([
      interactive.code,
      interactive.constants ?? null,
      interactive.appData ?? null,
      interactive.requiredComponents ?? null,
      interactive.clientDefinedWidgets ?? null
    ]);
  } catch {
    return interactive.code;
  }
}

export function DilRenderer({
  interactive,
  fallbackMarkdown,
  className,
  wrapTopLevelItem
}: {
  interactive?: InteractiveData;
  fallbackMarkdown?: string;
  className?: string;
  wrapTopLevelItem?: TopLevelItemWrapper | null;
}) {
  const interactiveRef = useRef(interactive);
  interactiveRef.current = interactive;
  const fingerprint = getInteractiveFingerprint(interactive);

  const compiled = useMemo(() => {
    const current = interactiveRef.current;
    if (!fingerprint || !current?.code) return { component: null as React.ComponentType | null, failed: false };
    try {
      return { component: compileDilRoot(current), failed: false };
    } catch {
      return { component: null as React.ComponentType | null, failed: true };
    }
  }, [fingerprint]);

  const fallbackText = fallbackMarkdown || interactive?.fallbackMarkdown || "";
  const fallbackView = (
    <div className="dil-fallback">
      <pre className="dil-fallback-md">{fallbackText || "（暂无可展示内容）"}</pre>
    </div>
  );

  const RootComponent = compiled.component;
  const canInteractive = Boolean(RootComponent && !compiled.failed);

  return (
    <div className={`dil-root${className ? ` ${className}` : ""}`}>
      {canInteractive && RootComponent ? (
        <DilErrorBoundary fallback={fallbackView}>
          <TopLevelWrapperContext.Provider value={wrapTopLevelItem ?? null}>
            <div className="dil-stage">
              <RootComponent />
            </div>
          </TopLevelWrapperContext.Provider>
        </DilErrorBoundary>
      ) : fallbackView}
    </div>
  );
}

function omitKey(props: Record<string, unknown>): Record<string, unknown> {
  const { key: _key, ...rest } = props;
  return rest;
}

function mapAlign(value: unknown): CSSProperties["alignItems"] {
  if (value === "start") return "flex-start";
  if (value === "end") return "flex-end";
  if (value === "center") return "center";
  if (value === "stretch") return "stretch";
  return undefined;
}

function mapJustify(value: unknown): CSSProperties["justifyContent"] {
  if (value === "start") return "flex-start";
  if (value === "end") return "flex-end";
  if (value === "center") return "center";
  if (value === "between") return "space-between";
  return undefined;
}
