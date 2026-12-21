import { highlightCode } from "@core/code-highlight";
import type {
  GalleryImageItem,
  InteractiveData,
  PageBlock,
  PageCalloutBlock
} from "@core/contracts";
import { renderLatexToHtml } from "@core/math";
import { sanitizeMarkup } from "@core/sanitize";
import { escapeHtml, escapeInlineJson, normalizeHeadingText, uniqueSlug } from "./slug";
import type { SiteTocHeading } from "./types";

export type AssetResolver = (src: string, assetHash?: string) => string;

export type RenderedPageContent = {
  html: string;
  headings: SiteTocHeading[];
  plainText: string;
  wordCount: number;
  readingMinutes: number;
  hasInteractive: boolean;
};

function safeExternalUrl(raw: string): string {
  try {
    const u = new URL(raw);
    return ["http:", "https:", "mailto:"].includes(u.protocol) ? raw : "";
  } catch {
    return "";
  }
}

function safeImageHref(raw: string, resolveAsset: AssetResolver, assetHash?: string): string {
  const resolved = resolveAsset(raw, assetHash);
  const trimmed = resolved.trim();
  if (!trimmed) return "";
  if (/^(?:\.\/|(?:\.\.\/)+)?assets\/[a-zA-Z0-9/_.-]+$/.test(trimmed) && !trimmed.includes("..//")) {
    return trimmed;
  }
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif|avif|svg\+xml);/i.test(trimmed)) {
    return trimmed;
  }
  return safeExternalUrl(trimmed);
}

function renderHighlightedCodeHtml(code: string, language?: string): string {
  const tokens = highlightCode(code, language);
  return tokens.map((tok) => {
    const escaped = escapeHtml(tok.value);
    if (tok.kind === "plain") return escaped;
    return `<span class="tok-${tok.kind}">${escaped}</span>`;
  }).join("");
}

function renderCodeFigure(code: string, language?: string, filename?: string): string {
  const langLabel = (language || "text").trim();
  const headerLabel = filename ? `${filename}${language ? ` · ${langLabel}` : ""}` : langLabel;
  const highlighted = renderHighlightedCodeHtml(code, language);
  return [
    `<div class="site-code-block">`,
    `  <div class="site-code-head">`,
    `    <span class="site-code-lang">${escapeHtml(headerLabel)}</span>`,
    `    <button type="button" class="site-copy-btn" data-copy-code aria-label="复制代码">复制</button>`,
    `  </div>`,
    `  <pre class="site-code-pre"><code class="language-${escapeHtml(langLabel)}">${highlighted}</code></pre>`,
    `</div>`
  ].join("\n");
}

function renderInlineMarkdown(value: string, resolveAsset: AssetResolver): string {
  const placeholders: string[] = [];
  const stash = (html: string) => {
    const token = `\u0000SITE${placeholders.length}\u0000`;
    placeholders.push(html);
    return token;
  };

  let working = value.replace(/`([^`\n]+)`/g, (_m, code: string) =>
    stash(`<code class="site-inline-code">${escapeHtml(code)}</code>`)
  );
  working = working.replace(/\\\(([\s\S]+?)\\\)/g, (_m, expr: string) =>
    stash(`<span class="site-math-inline">${renderLatexToHtml(expr, false)}</span>`)
  );
  working = working.replace(/(?<!\$)\$([^$\n]+)\$(?!\$)/g, (_m, expr: string) =>
    stash(`<span class="site-math-inline">${renderLatexToHtml(expr, false)}</span>`)
  );

  let result = escapeHtml(working);

  // Images
  result = result.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt: string, rawSrc: string) => {
    const href = safeImageHref(rawSrc, resolveAsset);
    if (!href) return escapeHtml(alt);
    return `<img class="site-inline-img" src="${escapeHtml(href)}" alt="${escapeHtml(alt)}" loading="lazy" data-lightbox-src="${escapeHtml(href)}" data-lightbox-alt="${escapeHtml(alt)}">`;
  });

  // Links
  result = result.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, (_m, label: string, url: string) => {
    const safe = safeExternalUrl(url);
    if (!safe) return label;
    return `<a class="site-link" href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });

  result = result.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  result = result.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  result = result.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "<em>$1</em>");
  result = result.replace(/~~([^~]+)~~/g, "<del>$1</del>");

  return result.replace(/\u0000SITE(\d+)\u0000/g, (_m, idx) => placeholders[Number(idx)] || "");
}

function parseTableRow(line: string): string[] {
  let working = line.trim();
  if (working.startsWith("|")) working = working.slice(1);
  if (working.endsWith("|") && !working.endsWith("\\|")) working = working.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < working.length; i += 1) {
    const ch = working[i]!;
    if (ch === "\\" && working[i + 1] === "|") {
      cur += "|";
      i += 1;
    } else if (ch === "|") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function renderTableHtml(headers: string[], rows: string[][], resolveAsset: AssetResolver): string {
  const thead = headers
    .map((h) => `<th scope="col">${renderInlineMarkdown(h, resolveAsset)}</th>`)
    .join("");
  const tbody = rows
    .map((row) => `<tr>${headers.map((_h, idx) => `<td>${renderInlineMarkdown(row[idx] || "", resolveAsset)}</td>`).join("")}</tr>`)
    .join("\n");
  return `<div class="site-table-wrap" tabindex="0" role="region" aria-label="数据表格"><table class="site-table"><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table></div>`;
}

function renderMarkdownToHtml(
  markdown: string,
  resolveAsset: AssetResolver,
  headings: SiteTocHeading[],
  usedHeadingIds: Set<string>,
  collectHeading: (level: number, text: string) => boolean = (level) => level === 2 || level === 3,
  skipLeadingTitle?: string
): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let paragraph: string[] = [];
  let listItems: Array<{ ordered: boolean; text: string }> = [];
  let quoteLines: string[] = [];
  let codeFence: { fence: string; lang: string; lines: string[] } | undefined;
  let mathFence: { delim: "$$" | "\\]"; lines: string[] } | undefined;
  let pendingLeadingTitle = skipLeadingTitle || "";

  const flushParagraph = () => {
    if (!paragraph.length) return;
    const joined = paragraph.join("\n").trim();
    if (joined) {
      out.push(`<p>${renderInlineMarkdown(joined, resolveAsset).replace(/\n/g, "<br>\n")}</p>`);
    }
    paragraph = [];
  };

  const flushList = () => {
    if (!listItems.length) return;
    const ordered = listItems[0]!.ordered;
    const tag = ordered ? "ol" : "ul";
    out.push(`<${tag}>${listItems.map((item) => `<li>${renderInlineMarkdown(item.text, resolveAsset)}</li>`).join("")}</${tag}>`);
    listItems = [];
  };

  const flushQuote = () => {
    if (!quoteLines.length) return;
    const body = quoteLines.join("\n").trim();
    quoteLines = [];
    if (!body) return;
    out.push(`<blockquote class="site-blockquote">${renderMarkdownToHtml(body, resolveAsset, headings, usedHeadingIds, () => false)}</blockquote>`);
  };

  const flushAll = () => {
    flushParagraph();
    flushList();
    flushQuote();
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (codeFence) {
      if (trimmed.startsWith(codeFence.fence) && trimmed.replace(/[`~]/g, "").trim() === "") {
        const body = codeFence.lines.join("\n");
        if (codeFence.lang.toLowerCase() === "svg" && /<svg[\s>]/i.test(body)) {
          out.push(`<figure class="site-svg-figure">${sanitizeMarkup(body)}</figure>`);
        } else {
          out.push(renderCodeFigure(body, codeFence.lang));
        }
        codeFence = undefined;
      } else {
        codeFence.lines.push(line);
      }
      continue;
    }

    if (mathFence) {
      if (trimmed === mathFence.delim) {
        out.push(`<div class="site-math-block">${renderLatexToHtml(mathFence.lines.join("\n"), true)}</div>`);
        mathFence = undefined;
      } else {
        mathFence.lines.push(line);
      }
      continue;
    }

    // Fenced code start
    const fenceOpen = /^(`{3,}|~{3,})([^\n]*)$/.exec(trimmed);
    if (fenceOpen) {
      flushAll();
      codeFence = { fence: fenceOpen[1]!, lang: fenceOpen[2]!.trim(), lines: [] };
      continue;
    }

    // Display math single-line or multi-line
    if (/^\$\$[\s\S]+\$\$$/.test(trimmed) && trimmed.length >= 4) {
      flushAll();
      out.push(`<div class="site-math-block">${renderLatexToHtml(trimmed.slice(2, -2).trim(), true)}</div>`);
      continue;
    }
    if (/^\\\[[\s\S]+\\\]$/.test(trimmed) && trimmed.length >= 4) {
      flushAll();
      out.push(`<div class="site-math-block">${renderLatexToHtml(trimmed.slice(2, -2).trim(), true)}</div>`);
      continue;
    }
    if (trimmed === "$$" || trimmed === "\\[") {
      flushAll();
      mathFence = { delim: trimmed === "$$" ? "$$" : "\\]", lines: [] };
      continue;
    }

    if (!trimmed) {
      flushAll();
      continue;
    }

    // Horizontal rule
    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      flushAll();
      out.push("<hr>");
      continue;
    }

    // Heading
    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      flushAll();
      const rawLevel = headingMatch[1]!.length;
      const level = Math.min(6, Math.max(2, rawLevel)); // Page title is H1; shift content H1 -> H2
      const rawText = headingMatch[2]!.replace(/\s+#+\s*$/, "").trim();
      const text = stripMarkdownForText(rawText);
      if (pendingLeadingTitle && out.length === 0) {
        const normalized = normalizeHeadingText(text);
        pendingLeadingTitle = "";
        if (normalized && normalized === skipLeadingTitle) {
          continue;
        }
      }
      const id = uniqueSlug(rawText, usedHeadingIds, "section");
      const inOutline = (level === 2 || level === 3) && text && collectHeading(rawLevel, text);
      if (inOutline) headings.push({ id, level, text });
      out.push(
        `<h${level} id="${escapeHtml(id)}" tabindex="-1" class="site-heading"${inOutline ? ' data-site-outline-heading' : ''}>`
        + `${renderInlineMarkdown(rawText, resolveAsset)}`
        + `<a class="site-heading-anchor" href="#${escapeHtml(id)}" data-copy-anchor="#${escapeHtml(id)}" aria-label="复制标题链接">#</a>`
        + `</h${level}>`
      );
      continue;
    }

    // GFM table
    if (
      line.includes("|")
      && i + 1 < lines.length
      && /^\s*\|?\s*:?-{3,}:?(?:\s*\|\s*:?-{3,}:?)*\s*\|?\s*$/.test(lines[i + 1]!.trim())
    ) {
      flushAll();
      const headers = parseTableRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i]!.trim() && lines[i]!.includes("|")) {
        rows.push(parseTableRow(lines[i]!));
        i += 1;
      }
      i -= 1;
      out.push(renderTableHtml(headers, rows, resolveAsset));
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      flushParagraph();
      flushList();
      quoteLines.push(trimmed.replace(/^>\s?/, ""));
      continue;
    }

    // Unordered or ordered list
    const ulMatch = /^[-*+]\s+(.+)$/.exec(trimmed);
    const olMatch = /^\d+\.\s+(.+)$/.exec(trimmed);
    if (ulMatch || olMatch) {
      flushParagraph();
      flushQuote();
      const ordered = Boolean(olMatch);
      if (listItems.length > 0 && listItems[0]!.ordered !== ordered) {
        flushList();
      }
      listItems.push({ ordered, text: (ulMatch ? ulMatch[1] : olMatch![1])! });
      continue;
    }

    flushList();
    flushQuote();
    paragraph.push(line);
  }

  flushAll();
  if (codeFence) {
    out.push(renderCodeFigure(codeFence.lines.join("\n"), codeFence.lang));
  }
  if (mathFence) {
    out.push(`<div class="site-math-block">${renderLatexToHtml(mathFence.lines.join("\n"), true)}</div>`);
  }
  return out.join("\n");
}

function rewriteInteractiveAssets(interactive: InteractiveData, resolveAsset: AssetResolver): InteractiveData {
  if (!interactive.appData) return interactive;
  const cloned = structuredClone(interactive);
  const results = (cloned.appData?.opGenui as Record<string, unknown> | undefined)?.componentResults as Record<string, unknown> | undefined;
  if (results && typeof results === "object") {
    for (const entry of Object.values(results)) {
      const images = ((entry as Record<string, unknown>)?.state as Record<string, unknown> | undefined)?.images;
      if (!Array.isArray(images)) continue;
      for (const item of images) {
        if (!item || typeof item !== "object") continue;
        const img = item as Record<string, unknown>;
        if (typeof img.content_url === "string") img.content_url = resolveAsset(img.content_url);
        if (typeof img.thumbnail_url === "string") img.thumbnail_url = resolveAsset(img.thumbnail_url);
      }
    }
  }
  return cloned;
}

function calloutLabel(variant: PageCalloutBlock["variant"]): string {
  switch (variant) {
    case "tip": return "提示";
    case "info": return "说明";
    case "warning": return "注意";
    default: return "笔记";
  }
}

function renderGalleryHtml(images: GalleryImageItem[], layout: string, caption: string | undefined, resolveAsset: AssetResolver): string {
  const itemsHtml = images.map((img) => {
    const href = safeImageHref(img.src, resolveAsset, img.assetHash);
    if (!href) return "";
    const alt = img.alt || img.caption || "图片";
    return [
      `<figure class="site-gallery-item">`,
      `  <button type="button" class="site-lightbox-trigger" data-lightbox-src="${escapeHtml(href)}" data-lightbox-alt="${escapeHtml(alt)}" data-lightbox-caption="${escapeHtml(img.caption || "")}">`,
      `    <img src="${escapeHtml(href)}" alt="${escapeHtml(alt)}" loading="lazy">`,
      `  </button>`,
      img.caption ? `  <figcaption>${escapeHtml(img.caption)}</figcaption>` : "",
      `</figure>`
    ].filter(Boolean).join("\n");
  }).filter(Boolean).join("\n");

  return [
    `<figure class="site-gallery site-gallery-${escapeHtml(layout || "grid")}">`,
    `  <div class="site-gallery-grid">${itemsHtml}</div>`,
    caption ? `  <figcaption class="site-figcaption">${escapeHtml(caption)}</figcaption>` : "",
    `</figure>`
  ].filter(Boolean).join("\n");
}

function stripMarkdownForText(raw: string): string {
  return raw
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*(?:[-*+]\s+|>\s?)/gm, "")
    .replace(/(?:^|\s)[-*_]{3,}(?=\s|$)/g, " ")
    .replace(/[*_~>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function estimateReadingStats(plainText: string): { wordCount: number; readingMinutes: number } {
  const cjk = (plainText.match(/[\u4e00-\u9fff]/g) || []).length;
  const latin = (plainText.replace(/[\u4e00-\u9fff]/g, " ").match(/[A-Za-z0-9_]+/g) || []).length;
  const wordCount = cjk + latin;
  const readingMinutes = Math.max(1, Math.ceil(cjk / 320 + latin / 200));
  return { wordCount, readingMinutes };
}

export function renderPageBlocksToHtml(
  blocks: PageBlock[],
  resolveAsset: AssetResolver,
  pageTitle = ""
): RenderedPageContent {
  const headings: SiteTocHeading[] = [];
  const usedHeadingIds = new Set<string>();
  const htmlParts: string[] = [];
  const textParts: string[] = [];
  let hasInteractive = false;
  const normalizedPageTitle = normalizeHeadingText(pageTitle);
  let canDedupeLeadingTitle = Boolean(normalizedPageTitle);

  for (const block of blocks) {
    if (block.included === false) continue;
    if (htmlParts.length > 0) canDedupeLeadingTitle = false;

    switch (block.kind) {
      case "markdown": {
        if (block.title?.trim()) {
          const trimmedTitle = block.title.trim();
          const isDuplicateLeading = canDedupeLeadingTitle && normalizeHeadingText(trimmedTitle) === normalizedPageTitle;
          canDedupeLeadingTitle = false;
          if (!isDuplicateLeading) {
            const id = uniqueSlug(trimmedTitle, usedHeadingIds, "section");
            headings.push({ id, level: 2, text: trimmedTitle });
            htmlParts.push(
              `<h2 id="${escapeHtml(id)}" tabindex="-1" class="site-heading">`
              + `${escapeHtml(trimmedTitle)}`
              + `<a class="site-heading-anchor" href="#${escapeHtml(id)}" data-copy-anchor="#${escapeHtml(id)}" aria-label="复制标题链接">#</a>`
              + `</h2>`
            );
            textParts.push(trimmedTitle);
          }
        }
        const rendered = renderMarkdownToHtml(
          block.markdown,
          resolveAsset,
          headings,
          usedHeadingIds,
          (level) => level <= 3,
          canDedupeLeadingTitle ? normalizedPageTitle : undefined
        );
        if (rendered) {
          htmlParts.push(`<div class="site-block site-block-md">${rendered}</div>`);
          canDedupeLeadingTitle = false;
        }
        textParts.push(stripMarkdownForText(block.markdown));
        break;
      }

      case "code": {
        htmlParts.push(`<div class="site-block site-block-code">${renderCodeFigure(block.code, block.language, block.filename)}</div>`);
        textParts.push(block.filename || block.language || "", block.code);
        break;
      }

      case "formula": {
        htmlParts.push(`<div class="site-block site-math-block">${renderLatexToHtml(block.latex, true)}</div>`);
        textParts.push(block.latex);
        break;
      }

      case "table": {
        htmlParts.push(`<div class="site-block">${renderTableHtml(block.headers, block.rows, resolveAsset)}</div>`);
        textParts.push([...block.headers, ...block.rows.flat()].join(" "));
        break;
      }

      case "callout": {
        const variant = block.variant || "note";
        const heading = block.title?.trim() || calloutLabel(variant);
        const bodyHtml = renderMarkdownToHtml(block.markdown, resolveAsset, headings, usedHeadingIds, () => false);
        htmlParts.push([
          `<aside class="site-block site-callout site-callout-${escapeHtml(variant)}">`,
          `  <div class="site-callout-title">${escapeHtml(heading)}</div>`,
          `  <div class="site-callout-body">${bodyHtml}</div>`,
          `</aside>`
        ].join("\n"));
        textParts.push(heading, stripMarkdownForText(block.markdown));
        break;
      }

      case "image": {
        const href = safeImageHref(block.src, resolveAsset, block.assetHash);
        if (href) {
          const alt = block.alt || block.caption || "图片";
          htmlParts.push([
            `<figure class="site-block site-figure">`,
            `  <button type="button" class="site-lightbox-trigger" data-lightbox-src="${escapeHtml(href)}" data-lightbox-alt="${escapeHtml(alt)}" data-lightbox-caption="${escapeHtml(block.caption || "")}">`,
            `    <img src="${escapeHtml(href)}" alt="${escapeHtml(alt)}" loading="lazy">`,
            `  </button>`,
            block.caption ? `  <figcaption class="site-figcaption">${escapeHtml(block.caption)}</figcaption>` : "",
            `</figure>`
          ].filter(Boolean).join("\n"));
          textParts.push(block.alt || "", block.caption || "");
        }
        break;
      }

      case "image-gallery": {
        htmlParts.push(`<div class="site-block">${renderGalleryHtml(block.images, block.layout, block.caption, resolveAsset)}</div>`);
        textParts.push(block.caption || "", ...block.images.map((i) => i.caption || i.alt || ""));
        break;
      }

      case "svg": {
        const safeSvg = sanitizeMarkup(block.markup);
        htmlParts.push([
          `<figure class="site-block site-svg-figure">`,
          block.title ? `  <div class="site-svg-title">${escapeHtml(block.title)}</div>` : "",
          `  <div class="site-svg-inner">${safeSvg}</div>`,
          block.caption ? `  <figcaption class="site-figcaption">${escapeHtml(block.caption)}</figcaption>` : "",
          `</figure>`
        ].filter(Boolean).join("\n"));
        textParts.push(block.title || "", block.caption || "");
        break;
      }

      case "mathml": {
        htmlParts.push(`<div class="site-block site-math-block">${sanitizeMarkup(block.markup)}</div>`);
        break;
      }

      case "dil-widget": {
        hasInteractive = true;
        canDedupeLeadingTitle = false;
        const prepared = rewriteInteractiveAssets(block.interactive, resolveAsset);
        const titles = [pageTitle, block.title || ""].map(normalizeHeadingText);
        const fallbackHtml = prepared.fallbackMarkdown
          ? renderMarkdownToHtml(prepared.fallbackMarkdown, resolveAsset, headings, usedHeadingIds, (level, text) => {
              const label = normalizeHeadingText(text);
              return level >= 2 && !titles.includes(label) && !/^[\d\s.,/+−-]*(?:v|ma|a|ω|kω|mw|w)?$/iu.test(label);
            })
          : `<p class="site-dil-placeholder">此互动组件暂无正文预览。</p>`;
        const islandPayload = {
          title: block.title,
          interactive: prepared
        };
        htmlParts.push([
          `<section class="site-block site-dil-embed" aria-label="${escapeHtml(block.title || "互动组件")}">`,
          `  <div class="site-dil-island" data-dil-island-id="${escapeHtml(block.id)}">`,
          `    <div class="site-dil-fallback">${fallbackHtml}</div>`,
          `    <script type="application/json" class="site-dil-payload">${escapeInlineJson(islandPayload)}</script>`,
          `  </div>`,
          block.caption ? `  <div class="site-figcaption">${escapeHtml(block.caption)}</div>` : "",
          `</section>`
        ].filter(Boolean).join("\n"));
        textParts.push(block.title || "", block.caption || "", stripMarkdownForText(prepared.fallbackMarkdown || ""));
        break;
      }

      case "unknown": {
        if (block.fallback?.trim()) {
          htmlParts.push(`<div class="site-block site-unknown"><p>${escapeHtml(block.fallback)}</p></div>`);
          textParts.push(block.fallback);
        }
        break;
      }
    }
  }

  const plainText = textParts.join(" ").replace(/\s+/g, " ").trim();
  const { wordCount, readingMinutes } = estimateReadingStats(plainText);

  return {
    html: htmlParts.join("\n"),
    headings,
    plainText,
    wordCount,
    readingMinutes,
    hasInteractive
  };
}
