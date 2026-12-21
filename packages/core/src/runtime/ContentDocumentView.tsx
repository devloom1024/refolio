import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ContentBlock, GalleryImageItem, ImageGalleryLayout } from "../core/contracts";
import { DilRenderer } from "../core/dil-runtime";
import { MathFormula, renderLatexToHtml } from "../core/math";
import { sanitizeMarkup, setSafeMarkup } from "../core/sanitize";

export type { ContentBlock } from "../core/contracts";

function SafeMarkup({
  as = "div",
  className,
  markup,
  preserveSafeStyle = true
}: {
  as?: "div" | "span";
  className?: string;
  markup: string;
  preserveSafeStyle?: boolean;
}) {
  const ref = useRef<HTMLDivElement | HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setSafeMarkup(el, markup, { preserveSafeStyle });
  }, [markup, preserveSafeStyle]);

  if (as === "span") {
    return <span ref={ref as React.RefObject<HTMLSpanElement>} className={className} />;
  }
  return <div ref={ref as React.RefObject<HTMLDivElement>} className={className} />;
}

function safeUrl(value: string): string {
  try {
    const url = new URL(value);
    return ["http:", "https:", "mailto:"].includes(url.protocol) ? value : "";
  } catch {
    return "";
  }
}

function safeImageUrl(value: string): string {
  const trimmed = value.trim();
  if (/^\/api\/assets\/[a-f0-9]{64}(?:\?token=[a-zA-Z0-9_.-]+)?$/i.test(trimmed)) {
    return trimmed;
  }
  if (/^(?:\.\/|(?:\.\.\/)+)?assets\/[a-zA-Z0-9/_.-]+$/.test(trimmed)) {
    const subPath = trimmed.slice(trimmed.indexOf("assets/"));
    if (!subPath.includes("..")) return trimmed;
  }
  if (/^(?:blob:|data:image\/)/i.test(trimmed)) return trimmed;
  return safeUrl(trimmed);
}

function htmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderInlineMarkdownWithMath(value: string): string {
  const placeholders: string[] = [];
  const stash = (html: string) => {
    const token = `\u0000MATH${placeholders.length}\u0000`;
    placeholders.push(html);
    return token;
  };

  let working = value.replace(/`([^`]+)`/g, (_match, code: string) =>
    stash(`<code class="dil-inline-code">${htmlEscape(code)}</code>`)
  );
  working = working.replace(/\\\(([\s\S]+?)\\\)/g, (_match, expr: string) =>
    stash(`<span class="dil-math dil-math-inline">${renderLatexToHtml(expr, false)}</span>`)
  );
  working = working.replace(/\$\$([\s\S]+?)\$\$/g, (_match, expr: string) =>
    stash(`<span class="dil-math dil-math-inline">${renderLatexToHtml(expr, false)}</span>`)
  );

  let result = htmlEscape(working);
  result = result.replace(/!\[([^\]]*)\]\(((?:https?:|\/api\/assets\/|(?:\.\.\/)+assets\/|\.\/assets\/|assets\/)[^\s)]+)\)/g, (_match, alt, url) => {
    const safe = safeImageUrl(url);
    return safe ? `<img src="${htmlEscape(safe)}" alt="${htmlEscape(alt)}" referrerpolicy="no-referrer">` : htmlEscape(alt);
  });
  result = result.replace(/\[([^\]]+)\]\((https?:[^\s)]+)\)/g, (_match, label, url) => `<a class="dil-inline-link" href="${htmlEscape(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`);
  result = result.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  result = result.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  result = result.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  result = result.replace(/_([^_]+)_/g, "<em>$1</em>");
  return result.replace(/\u0000MATH(\d+)\u0000/g, (_m, idx) => placeholders[Number(idx)] || "");
}

function renderMarkdownWithMathToHtml(value: string): string {
  const lines = value.replace(/\r\n/g, "\n").split("\n");
  const output: string[] = [];
  let paragraph: string[] = [];
  let list: string[] = [];
  let quoteLines: string[] = [];
  let code: { lang: string; lines: string[] } | undefined;
  let mathBlock: { delim: "\\]" | "$$"; lines: string[] } | undefined;

  const flushParagraph = () => {
    if (paragraph.length) output.push(`<p class="dil-text">${renderInlineMarkdownWithMath(paragraph.join("\n")).replace(/\n/g, "<br>\n")}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (list.length) output.push(`<ul class="dil-list">${list.map((item) => `<li class="dil-list-item">${renderInlineMarkdownWithMath(item)}</li>`).join("")}</ul>`);
    list = [];
  };
  const flushQuote = () => {
    if (!quoteLines.length) return;
    const stripped = quoteLines.map((l) => l.replace(/^\s*>\s?/, ""));
    const firstLine = (stripped[0] || "").trim();
    const calloutMatch = /^\[!(note|tip|info|warning)\][ \t]*(.*)$/i.exec(firstLine);
    if (calloutMatch) {
      const variant = calloutMatch[1]!.toLowerCase();
      const title = calloutMatch[2]?.trim() || ({
        note: "笔记",
        tip: "提示",
        info: "说明",
        warning: "注意"
      }[variant] || "提示");
      const bodyMd = stripped.slice(1).join("\n").trim();
      const bodyHtml = bodyMd ? renderMarkdownWithMathToHtml(bodyMd) : "";
      output.push(
        `<div class="export-callout is-${variant}">`
        + `<div class="export-callout-title">${renderInlineMarkdownWithMath(title)}</div>`
        + (bodyHtml ? `<div class="export-callout-body">${bodyHtml}</div>` : "")
        + `</div>`
      );
    } else {
      const innerMd = stripped.join("\n").trim();
      const innerHtml = innerMd ? renderMarkdownWithMathToHtml(innerMd) : "";
      if (innerHtml) output.push(`<blockquote class="export-blockquote">${innerHtml}</blockquote>`);
    }
    quoteLines = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (code) {
      if (trimmed.startsWith("```")) {
        const body = code.lines.join("\n");
        if (code.lang === "svg" && /<svg[\s>]/i.test(body)) output.push(`<div class="dil-svg-wrap">${sanitizeMarkup(body)}</div>`);
        else output.push(`<pre class="dil-code-block"><code>${htmlEscape(body)}</code></pre>`);
        code = undefined;
      } else {
        code.lines.push(line);
      }
      continue;
    }

    if (mathBlock) {
      if (trimmed === mathBlock.delim) {
        const expr = mathBlock.lines.join("\n").trim();
        output.push(`<div class="dil-math dil-math-block">${renderLatexToHtml(expr, true)}</div>`);
        mathBlock = undefined;
      } else if (trimmed.endsWith(mathBlock.delim)) {
        mathBlock.lines.push(line.slice(0, line.lastIndexOf(mathBlock.delim)));
        const expr = mathBlock.lines.join("\n").trim();
        output.push(`<div class="dil-math dil-math-block">${renderLatexToHtml(expr, true)}</div>`);
        mathBlock = undefined;
      } else {
        mathBlock.lines.push(line);
      }
      continue;
    }

    if (trimmed.startsWith(">")) {
      flushParagraph();
      flushList();
      quoteLines.push(line);
      continue;
    }
    flushQuote();

    if (trimmed.startsWith("```")) {
      flushParagraph();
      flushList();
      code = { lang: trimmed.slice(3).trim().toLowerCase(), lines: [] };
      continue;
    }

    const singleBracketMath = /^\\\[([\s\S]+)\\\]$/.exec(trimmed);
    if (singleBracketMath) {
      flushParagraph();
      flushList();
      output.push(`<div class="dil-math dil-math-block">${renderLatexToHtml(singleBracketMath[1]!, true)}</div>`);
      continue;
    }
    const singleDollarMath = /^\$\$([\s\S]+)\$\$$/.exec(trimmed);
    if (singleDollarMath) {
      flushParagraph();
      flushList();
      output.push(`<div class="dil-math dil-math-block">${renderLatexToHtml(singleDollarMath[1]!, true)}</div>`);
      continue;
    }
    if (trimmed === "\\[" || trimmed.startsWith("\\[")) {
      flushParagraph();
      flushList();
      const rest = trimmed.slice(2).trim();
      mathBlock = { delim: "\\]", lines: rest ? [rest] : [] };
      continue;
    }
    if (trimmed === "$$") {
      flushParagraph();
      flushList();
      mathBlock = { delim: "$$", lines: [] };
      continue;
    }

    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      const level = heading[1]!.length;
      const sizeClass = level <= 1 ? "dil-title-xl" : level === 2 ? "dil-title-lg" : "dil-title-md";
      output.push(`<h${level} class="dil-title ${sizeClass}">${renderInlineMarkdownWithMath(heading[2]!)}</h${level}>`);
      continue;
    }
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushParagraph();
      flushList();
      output.push('<hr class="dil-divider">');
      continue;
    }
    const item = /^\s*[-*+]\s+(.+)$/.exec(line);
    if (item) {
      flushParagraph();
      list.push(item[1]!);
      continue;
    }
    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }
    flushList();
    paragraph.push(line);
  }

  if (code) {
    const body = code.lines.join("\n");
    if (code.lang === "svg" && /<svg[\s>]/i.test(body)) output.push(`<div class="dil-svg-wrap">${sanitizeMarkup(body)}</div>`);
    else output.push(`<pre class="dil-code-block"><code>${htmlEscape(body)}</code></pre>`);
  }
  if (mathBlock) {
    const expr = mathBlock.lines.join("\n").trim();
    output.push(`<div class="dil-math dil-math-block">${renderLatexToHtml(expr, true)}</div>`);
  }
  flushQuote();
  flushParagraph();
  flushList();
  return output.join("\n");
}

function GalleryIcon({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="9" cy="10" r="1.5" />
      <path d="m21 15-4.5-4.5L7 20" />
    </svg>
  );
}

function GalleryLightbox({
  images,
  activeIndex,
  onClose,
  onSelect
}: {
  images: Array<{ src: string; alt: string; sourceUrl?: string }>;
  activeIndex: number;
  onClose: () => void;
  onSelect: (index: number) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const current = images[activeIndex] || images[0];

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

    // Safari / older browser light-dismiss fallback when closedby="any" is unsupported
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
      onClick={(e) => e.stopPropagation()}
    >
      <div className="dil-lightbox-panel">
        <div className="dil-lightbox-header">
          <h1 id={titleId} className="dil-lightbox-counter">
            {images.length > 1 ? `${activeIndex + 1} / ${images.length}` : "图片预览"}
          </h1>
          <button type="button" className="dil-lightbox-close" autoFocus onClick={requestClose} aria-label="关闭大图">✕</button>
        </div>
        <div className="dil-lightbox-body">
          <img src={current.src} alt={current.alt} referrerPolicy="no-referrer" />
        </div>
        <div className="dil-lightbox-footer">
          <span className="dil-lightbox-title">{current.alt || "图片预览"}</span>
          {current.sourceUrl && safeUrl(current.sourceUrl) && (
            <a className="dil-lightbox-source" href={current.sourceUrl} target="_blank" rel="noopener noreferrer">
              查看来源 ↗
            </a>
          )}
        </div>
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
                <img src={img.src} alt={img.alt} referrerPolicy="no-referrer" />
              </button>
            ))}
          </div>
        )}
      </div>
    </dialog>
  );
}

function ImageGalleryView({
  layout,
  images
}: {
  layout: ImageGalleryLayout;
  images: GalleryImageItem[];
}) {
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const safeImages = useMemo(
    () => images
      .map((img) => ({
        src: safeImageUrl(img.src),
        alt: img.alt || "",
        sourceUrl: img.sourceUrl
      }))
      .filter((img) => Boolean(img.src)),
    [images]
  );

  if (!safeImages.length) {
    return <span className="dil-caption">（暂无可显示的图片）</span>;
  }

  const openLightbox = (e: React.MouseEvent, idx: number) => {
    e.stopPropagation();
    setLightboxIndex(idx);
  };

  if (safeImages.length === 1) {
    const only = safeImages[0]!;
    return (
      <>
        <button
          type="button"
          className="dil-async-image"
          style={{ aspectRatio: "16 / 10" }}
          title={only.alt}
          onClick={(e) => openLightbox(e, 0)}
        >
          <img src={only.src} alt={only.alt} loading="lazy" referrerPolicy="no-referrer" />
        </button>
        {lightboxIndex !== null && (
          <GalleryLightbox images={safeImages} activeIndex={lightboxIndex} onClose={() => setLightboxIndex(null)} onSelect={setLightboxIndex} />
        )}
      </>
    );
  }

  if (layout === "stack") {
    return (
      <>
        <div className="export-gallery-stack">
          {safeImages.map((img, idx) => (
            <button
              key={idx}
              type="button"
              className="dil-async-image"
              title={img.alt}
              onClick={(e) => openLightbox(e, idx)}
            >
              <img src={img.src} alt={img.alt} loading="lazy" referrerPolicy="no-referrer" />
            </button>
          ))}
        </div>
        {lightboxIndex !== null && (
          <GalleryLightbox images={safeImages} activeIndex={lightboxIndex} onClose={() => setLightboxIndex(null)} onSelect={setLightboxIndex} />
        )}
      </>
    );
  }

  if (safeImages.length === 2 || layout === "grid") {
    return (
      <>
        <div className="dil-image-pair">
          {safeImages.slice(0, 4).map((img, idx) => (
            <button
              key={idx}
              type="button"
              className="dil-bento-tile"
              title={img.alt}
              onClick={(e) => openLightbox(e, idx)}
            >
              <img src={img.src} alt={img.alt} loading="lazy" referrerPolicy="no-referrer" />
              {idx === 3 && safeImages.length > 4 && (
                <span className="dil-bento-count">+{safeImages.length - 4}</span>
              )}
            </button>
          ))}
        </div>
        {lightboxIndex !== null && (
          <GalleryLightbox images={safeImages} activeIndex={lightboxIndex} onClose={() => setLightboxIndex(null)} onSelect={setLightboxIndex} />
        )}
      </>
    );
  }

  // Bento 3-up layout (1 hero left 2/3 + 2 stacked right 1/3 + count badge)
  return (
    <>
      <div className="dil-bento-grid">
        <button
          type="button"
          className="dil-bento-tile dil-bento-hero"
          title={safeImages[0]!.alt}
          onClick={(e) => openLightbox(e, 0)}
        >
          <img src={safeImages[0]!.src} alt={safeImages[0]!.alt} loading="lazy" referrerPolicy="no-referrer" />
        </button>
        <button
          type="button"
          className="dil-bento-tile"
          title={safeImages[1]!.alt}
          onClick={(e) => openLightbox(e, 1)}
        >
          <img src={safeImages[1]!.src} alt={safeImages[1]!.alt} loading="lazy" referrerPolicy="no-referrer" />
        </button>
        <button
          type="button"
          className="dil-bento-tile"
          title={safeImages[2]!.alt}
          onClick={(e) => openLightbox(e, 2)}
        >
          <img src={safeImages[2]!.src} alt={safeImages[2]!.alt} loading="lazy" referrerPolicy="no-referrer" />
          {safeImages.length > 3 && (
            <span className="dil-bento-count" aria-label={`共 ${safeImages.length} 张图片`}>
              <GalleryIcon size={13} />
              <span>{safeImages.length}</span>
            </span>
          )}
        </button>
      </div>
      {lightboxIndex !== null && (
        <GalleryLightbox images={safeImages} activeIndex={lightboxIndex} onClose={() => setLightboxIndex(null)} onSelect={setLightboxIndex} />
      )}
    </>
  );
}

export function ContentBlockRenderer({ block }: { block: ContentBlock }) {
  switch (block.type) {
    case "dil":
      return <DilRenderer interactive={block.interactive} fallbackMarkdown={block.fallbackMarkdown} />;
    case "text":
      return <p className="export-text">{block.value}</p>;
    case "markdown":
      return <SafeMarkup className="dil-root dil-stage" markup={renderMarkdownWithMathToHtml(block.value)} />;
    case "table":
      return (
        <div className="dil-table-wrap">
          <table className="dil-table">
            {block.headers.length > 0 && (
              <thead>
                <tr>{block.headers.map((header, index) => <th key={index} scope="col">{header}</th>)}</tr>
              </thead>
            )}
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "formula":
      return <MathFormula value={block.value} display={block.display} />;
    case "mathml":
      return <SafeMarkup as="span" markup={block.markup} />;
    case "svg":
      return <SafeMarkup className="dil-svg-wrap" markup={block.markup} />;
    case "image": {
      const url = safeImageUrl(block.src);
      return url
        ? <figure className="dil-async-image"><img src={url} alt={block.alt || ""} referrerPolicy="no-referrer" /></figure>
        : <span className="dil-caption">{block.alt || "图片地址不受支持"}</span>;
    }
    case "image-gallery":
      return <ImageGalleryView layout={block.layout} images={block.images} />;
    case "link": {
      const url = safeUrl(block.href);
      return url
        ? <a className="dil-link-pill" href={url} target="_blank" rel="noopener noreferrer">{block.label || url}</a>
        : <span>{block.label}</span>;
    }
    case "unknown":
      return <p className="dil-caption">（{block.component}）{block.fallback || "暂不支持的组件"}</p>;
  }
}

export function ContentDocumentView({ blocks }: { blocks: readonly ContentBlock[] }) {
  return (
    <>
      {blocks.map((block, index) => <ContentBlockRenderer key={index} block={block} />)}
    </>
  );
}

export const CONTENT_BLOCK_CSS = `
.export-text { margin: 0; white-space: pre-wrap; line-height: 1.7; overflow-wrap: anywhere; }
.export-blockquote { margin: 6px 0; padding: 6px 14px; border-left: 3px solid var(--dil-border-strong); color: var(--dil-muted); font-size: 14px; }
.export-blockquote .dil-text { margin: 0; }
.export-callout { margin: 8px 0; padding: 12px 14px; border-radius: 14px; border: 1px solid var(--dil-border); background: var(--dil-surface); }
.export-callout.is-tip { border-color: var(--dil-success); background: var(--dil-success-bg); }
.export-callout.is-info { border-color: var(--dil-info); background: var(--dil-info-bg); }
.export-callout.is-warning { border-color: var(--dil-warning); background: var(--dil-warning-bg); }
.export-callout-title { font-size: 13.5px; font-weight: 600; color: var(--dil-title); margin-bottom: 4px; }
.export-callout-body .dil-text { margin: 2px 0; font-size: 14px; }
.export-gallery-stack { display: flex; flex-direction: column; gap: 10px; }
`;
