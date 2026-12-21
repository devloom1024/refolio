import React, { useEffect, useState } from "react";
import type { ElementType, PropsWithChildren, ReactNode } from "react";
import type { InteractiveData } from "../core/contracts";
import { DilRenderer } from "../core/dil-runtime";
import { DIL_RUNTIME_CSS } from "../core/dil-styles";
import { MathFormula } from "../core/math";

const STYLE_TAG_ID = "refolio-mdx-runtime-styles";

const MDX_EXTRA_CSS = `
.mdx-widget-wrap { margin: 14px 0; }
.mdx-gallery-wrap { margin: 14px 0; }
.mdx-grid-wrap { margin: 14px 0; }
.mdx-svg-block { display: block; margin: 12px 0; }
.mdx-svg-block svg { max-width: 100%; height: auto; }
body.vscode-dark .dil-root,
body.vscode-dark .dil-math,
body.vscode-dark .mdx-widget-wrap,
body.vscode-dark .mdx-gallery-wrap,
body.vscode-dark .mdx-grid-wrap,
.vscode-dark .dil-root,
.vscode-dark .dil-math {
  --dil-bg: #0e0e0e;
  --dil-card-bg: #181818;
  --dil-surface: #212121;
  --dil-surface-2: #161616;
  --dil-surface-3: #2a2a2a;
  --dil-hover: #2c2c2c;
  --dil-border: rgba(255, 255, 255, 0.10);
  --dil-border-strong: rgba(255, 255, 255, 0.16);
  --dil-text: #ededed;
  --dil-title: #f5f5f5;
  --dil-muted: #a3a3a3;
  --dil-subtle: #7a7a7a;
  --dil-primary-bg: #ffffff;
  --dil-primary-fg: #0d0d0d;
  --dil-accent: #ededed;
  --dil-accent-bg: rgba(255, 255, 255, 0.09);
  --dil-accent-border: rgba(255, 255, 255, 0.26);
  --dil-accent-fg: #f5f5f5;
  --dil-tok-key: #e5b567;
  --dil-tok-string: #7ee787;
  --dil-tok-number: #79c0ff;
  --dil-tok-literal: #79c0ff;
  --dil-tok-keyword: #d2a8ff;
  --dil-tok-comment: #8b949e;
  --dil-tok-fn: #ffa657;
  --dil-tok-type: #79c0ff;
  --dil-tok-punct: #9ca3af;
}
`;

function useEnsureRuntimeStyles() {
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (document.getElementById(STYLE_TAG_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_TAG_ID;
    style.textContent = `${DIL_RUNTIME_CSS}\n${MDX_EXTRA_CSS}`;
    document.head.appendChild(style);
  }, []);
}

function safeImageUrl(value?: string): string {
  if (!value) return "";
  const trimmed = value.trim();
  if (/^(?:data:image\/|blob:|https?:\/\/|\/|\.\/|\.\.\/|assets\/)/i.test(trimmed)) {
    return trimmed;
  }
  return "";
}

function safeHref(value?: string): string {
  if (!value) return "";
  try {
    const parsed = new URL(value);
    return ["http:", "https:", "mailto:"].includes(parsed.protocol) ? value : "";
  } catch {
    return "";
  }
}

function sanitizeMarkup(value: string): string {
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s(?:href|xlink:href)\s*=\s*["']\s*javascript:[^"']*["']/gi, "");
}

function parseAspectRatio(raw?: string): string {
  if (!raw) return "4 / 3";
  const match = /^\s*(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)\s*$/.exec(raw);
  return match ? `${match[1]} / ${match[2]}` : "4 / 3";
}

export function Message({ role, label, children }: PropsWithChildren<{ role?: string; label?: string }>) {
  useEnsureRuntimeStyles();
  const display = role === "user" ? "你" : role === "assistant" ? "ChatGPT" : (label || role || "消息");
  return (
    <article className={`mdx-message ${role || ""}`}>
      {role !== "assistant" && <h2>{display}</h2>}
      <div>{children}</div>
    </article>
  );
}

export function TextBlock({ value }: { value: string }) {
  return <p>{value}</p>;
}

export function MarkdownBlock({ value }: { value: string }) {
  return (
    <div>
      {value.split("\n").map((line, index) => {
        const image = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(line.trim());
        if (image) return <img key={index} src={safeImageUrl(image[2])} alt={image[1]} />;
        const heading = /^(#{1,6})\s+(.+)$/.exec(line);
        if (heading) {
          const Heading = `h${heading[1].length}` as ElementType;
          return <Heading key={index}>{heading[2]}</Heading>;
        }
        return <span key={index}>{line}<br /></span>;
      })}
    </div>
  );
}

export function InteractiveDil({
  data,
  fallbackMarkdown
}: {
  id?: string;
  src?: string;
  data?: InteractiveData;
  fallbackMarkdown?: string;
}) {
  useEnsureRuntimeStyles();
  return (
    <div className="mdx-widget-wrap">
      <DilRenderer interactive={data} fallbackMarkdown={fallbackMarkdown} />
    </div>
  );
}

export function InteractiveWidget({
  title,
  data,
  fallbackMarkdown
}: {
  id?: string;
  title?: string;
  src?: string;
  data?: InteractiveData;
  fallbackMarkdown?: string;
}) {
  useEnsureRuntimeStyles();
  if (!data) {
    return (
      <div className="mdx-widget-wrap dil-root">
        <div className="dil-card">
          {title && <h3 className="dil-title dil-title-md">{title}</h3>}
          <p className="dil-caption">{fallbackMarkdown || "请传入 data 属性以渲染此交互组件。"}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="mdx-widget-wrap">
      <DilRenderer interactive={data} fallbackMarkdown={fallbackMarkdown} />
    </div>
  );
}

export function ImageGallery({
  layout = "bento",
  images
}: {
  layout?: string;
  images: Array<{ src: string; title?: string; sourceUrl?: string }>;
}) {
  useEnsureRuntimeStyles();
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const valid = (images || [])
    .map((img) => ({ ...img, resolvedSrc: safeImageUrl(img.src) }))
    .filter((img) => Boolean(img.resolvedSrc));
  if (!valid.length) return null;

  const current = lightboxIndex !== null ? valid[lightboxIndex] : null;
  const lightbox = current ? (
    <div className="dil-lightbox" role="dialog" aria-modal="true" onClick={() => setLightboxIndex(null)}>
      <div className="dil-lightbox-panel" onClick={(e) => e.stopPropagation()}>
        <div className="dil-lightbox-header">
          <span>{(lightboxIndex ?? 0) + 1} / {valid.length}</span>
          <button type="button" className="dil-lightbox-close" onClick={() => setLightboxIndex(null)}>✕</button>
        </div>
        <div className="dil-lightbox-body">
          <img src={current.resolvedSrc} alt={current.title || ""} referrerPolicy="no-referrer" />
        </div>
        {current.title && (
          <div className="dil-lightbox-footer">
            <span className="dil-lightbox-title">{current.title}</span>
            {current.sourceUrl && safeHref(current.sourceUrl) && (
              <a className="dil-lightbox-source" href={safeHref(current.sourceUrl)} target="_blank" rel="noreferrer">查看来源 ↗</a>
            )}
          </div>
        )}
        {valid.length > 1 && (
          <div className="dil-lightbox-thumbs">
            {valid.map((img, idx) => (
              <button
                key={idx}
                type="button"
                className={`dil-lightbox-thumb${idx === lightboxIndex ? " is-active" : ""}`}
                onClick={() => setLightboxIndex(idx)}
              >
                <img src={img.resolvedSrc} alt={img.title || ""} referrerPolicy="no-referrer" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  ) : null;

  if (valid.length >= 3 && layout === "bento") {
    return (
      <div className="mdx-gallery-wrap dil-root">
        <div className="dil-bento-grid">
          <button type="button" className="dil-bento-tile dil-bento-hero" title={valid[0].title} onClick={() => setLightboxIndex(0)}>
            <img src={valid[0].resolvedSrc} alt={valid[0].title || ""} loading="lazy" referrerPolicy="no-referrer" />
          </button>
          <button type="button" className="dil-bento-tile" title={valid[1].title} onClick={() => setLightboxIndex(1)}>
            <img src={valid[1].resolvedSrc} alt={valid[1].title || ""} loading="lazy" referrerPolicy="no-referrer" />
          </button>
          <button type="button" className="dil-bento-tile" title={valid[2].title} onClick={() => setLightboxIndex(2)}>
            <img src={valid[2].resolvedSrc} alt={valid[2].title || ""} loading="lazy" referrerPolicy="no-referrer" />
            {valid.length > 3 && (
              <span className="dil-bento-count" aria-label={`共 ${valid.length} 张图片`}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M18 22H4a2 2 0 0 1-2-2V6" />
                  <rect width="16" height="16" x="6" y="2" rx="2" />
                  <circle cx="11.5" cy="7.5" r="1.5" />
                  <path d="m22 13-3.5-3.5a2 2 0 0 0-2.828 0L9 16" />
                </svg>
                <span>{valid.length}</span>
              </span>
            )}
          </button>
        </div>
        {lightbox}
      </div>
    );
  }

  return (
    <div className="mdx-gallery-wrap dil-root">
      <div className="dil-image-pair">
        {valid.map((img, idx) => (
          <button key={idx} type="button" className="dil-bento-tile" title={img.title} onClick={() => setLightboxIndex(idx)}>
            <img src={img.resolvedSrc} alt={img.title || ""} loading="lazy" referrerPolicy="no-referrer" />
          </button>
        ))}
      </div>
      {lightbox}
    </div>
  );
}

export function ImageGrid({
  columns = 3,
  items
}: {
  columns?: number;
  items: Array<{ src: string; title?: string; caption?: string; aspectRatio?: string }>;
}) {
  useEnsureRuntimeStyles();
  return (
    <div className="mdx-grid-wrap dil-root">
      <div className="dil-grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {(items || []).map((item, idx) => (
          <div key={idx} className="dil-grid-item">
            <div className="dil-async-image" style={{ aspectRatio: parseAspectRatio(item.aspectRatio) }}>
              <img src={safeImageUrl(item.src)} alt={item.title || ""} loading="lazy" referrerPolicy="no-referrer" />
            </div>
            {item.title && <div className="dil-text" style={{ fontWeight: 600, fontSize: 13 }}>{item.title}</div>}
            {item.caption && <div className="dil-caption">{item.caption}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}

export function FileCite({ name, pages }: { name: string; pages?: string }) {
  useEnsureRuntimeStyles();
  return <span className="dil-file-cite">📄 {name}{pages ? ` P.${pages}` : ""}</span>;
}

export function ConversationTable({ headers, rows }: { headers: string[]; rows: string[][] }) {
  return (
    <table>
      <thead>
        <tr>{headers.map((header) => <th key={header}>{header}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((row, rowIndex) => (
          <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>
        ))}
      </tbody>
    </table>
  );
}

export function Formula({ value, display }: { value: string; display?: string }) {
  useEnsureRuntimeStyles();
  return <MathFormula value={value} display={display === "block" ? "block" : "inline"} />;
}

export function SvgBlock({ src, markup }: { src?: string; markup?: string }) {
  if (markup) return <span className="mdx-svg-block" dangerouslySetInnerHTML={{ __html: sanitizeMarkup(markup) }} />;
  return <img src={safeImageUrl(src)} alt="SVG 图形" />;
}

export function ImageBlock({ src, alt }: { src: string; alt?: string }) {
  return <img src={safeImageUrl(src)} alt={alt || ""} loading="lazy" referrerPolicy="no-referrer" />;
}

export function LinkBlock({ href, label }: { href: string; label: string }) {
  const url = safeHref(href);
  return url ? <a href={url} target="_blank" rel="noreferrer">{label}</a> : <span>{label}</span>;
}

export function UnknownBlock({ component, fallback }: { component: string; fallback?: ReactNode }) {
  return <p>（{component}）{fallback || "暂不支持的组件"}</p>;
}
