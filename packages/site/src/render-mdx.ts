import { highlightCode } from "@core/code-highlight";
import type { GalleryImageItem, ImageGalleryLayout, InteractiveData } from "@core/contracts";
import { renderLatexToHtml } from "@core/math";
import { getJsxAttributeString, parseMdxPage, type ParsedMdxPage } from "@core/mdx-document";
import { sanitizeMarkup } from "@core/sanitize";
import { resolveProjectWidgetPath, resolveWorkspaceAssetPath } from "@core/workspace-schema";
import { estimateReadingStats, type AssetResolver, type RenderedPageContent } from "./render-blocks";
import { escapeHtml, escapeInlineJson, normalizeHeadingText, uniqueSlug } from "./slug";
import type { SiteTocHeading } from "./types";

export type WidgetResolver = (canonicalWidgetPath: string) => InteractiveData | undefined;

export type RenderMdxOptions = {
  fileSlug?: string;
  pageTitle?: string;
  resolveAsset: AssetResolver;
  resolveWidget?: WidgetResolver;
};

export type RenderedMdxPage = RenderedPageContent & {
  parsed: ParsedMdxPage;
};

type GenericAstNode = {
  type: string;
  value?: unknown;
  depth?: number;
  ordered?: boolean;
  start?: number | null;
  checked?: boolean | null;
  lang?: string | null;
  meta?: string | null;
  url?: string;
  title?: string | null;
  alt?: string | null;
  align?: Array<"left" | "right" | "center" | null>;
  name?: string | null;
  attributes?: Array<{
    type: string;
    name?: string;
    value?: unknown;
  }>;
  children?: GenericAstNode[];
};

const CALLOUT_VARIANTS = new Set(["note", "tip", "info", "warning"]);
const GALLERY_LAYOUTS = new Set<ImageGalleryLayout>(["bento", "grid", "stack"]);

function calloutLabel(variant: string): string {
  switch (variant) {
    case "tip":
      return "提示";
    case "info":
      return "说明";
    case "warning":
      return "注意";
    default:
      return "备注";
  }
}

function safeLinkHref(raw: string): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("#")) return trimmed;
  if (/^(?:\.\/|\.\.\/|\/)[^\x00-\x1f]*$/.test(trimmed)) return trimmed;
  try {
    const u = new URL(trimmed);
    return ["http:", "https:", "mailto:"].includes(u.protocol) ? trimmed : "";
  } catch {
    return "";
  }
}

function safeImageHref(raw: string, resolveAsset: AssetResolver): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";
  const canonical = resolveWorkspaceAssetPath(trimmed);
  const resolved = canonical ? resolveAsset(canonical) : resolveAsset(trimmed);
  const candidate = (resolved || "").trim();
  if (!candidate) return "";
  if (/^(?:\.\/|(?:\.\.\/)+|\/)?assets\/[a-zA-Z0-9/_.-]+$/.test(candidate) && !candidate.includes("..//")) {
    return candidate;
  }
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif|avif|svg\+xml);/i.test(candidate)) {
    return candidate;
  }
  try {
    const u = new URL(candidate);
    return ["http:", "https:"].includes(u.protocol) ? candidate : "";
  } catch {
    return "";
  }
}

function parseCodeFilename(meta?: string | null): string | undefined {
  if (!meta) return undefined;
  const match = /(?:^|\s)(?:title|filename)=(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(meta);
  return match ? (match[1] || match[2] || match[3]) : undefined;
}

function renderCodeFigure(code: string, language?: string | null, meta?: string | null): string {
  const langLabel = (language || "text").trim();
  const filename = parseCodeFilename(meta);
  const headerLabel = filename ? `${filename}${language ? ` · ${langLabel}` : ""}` : langLabel;
  const tokens = highlightCode(code, language || undefined);
  const highlighted = tokens.map((tok) => {
    const escaped = escapeHtml(tok.value);
    return tok.kind === "plain" ? escaped : `<span class="tok-${tok.kind}">${escaped}</span>`;
  }).join("");

  return [
    `<div class="site-block site-block-code">`,
    `  <div class="site-code-block">`,
    `    <div class="site-code-head">`,
    `      <span class="site-code-lang">${escapeHtml(headerLabel)}</span>`,
    `      <button type="button" class="site-copy-btn" data-copy-code aria-label="复制代码">复制</button>`,
    `    </div>`,
    `    <pre class="site-code-pre"><code class="language-${escapeHtml(langLabel)}">${highlighted}</code></pre>`,
    `  </div>`,
    `</div>`
  ].join("\n");
}

function renderFigureHtml(
  src: string,
  alt: string,
  caption: string | undefined,
  resolveAsset: AssetResolver,
  width?: string
): string {
  const href = safeImageHref(src, resolveAsset);
  if (!href) return "";
  const resolvedAlt = alt || caption || "图片";
  const widthStyle = width && /^\d+(?:px|%|rem)?$/.test(width.trim())
    ? ` style="max-width:${escapeHtml(width.trim().match(/^\d+$/) ? `${width.trim()}px` : width.trim())}"`
    : "";
  return [
    `<figure class="site-block site-figure"${widthStyle}>`,
    `  <button type="button" class="site-lightbox-trigger" data-lightbox-src="${escapeHtml(href)}" data-lightbox-alt="${escapeHtml(resolvedAlt)}" data-lightbox-caption="${escapeHtml(caption || "")}">`,
    `    <img src="${escapeHtml(href)}" alt="${escapeHtml(resolvedAlt)}" loading="lazy">`,
    `  </button>`,
    caption ? `  <figcaption class="site-figcaption">${escapeHtml(caption)}</figcaption>` : "",
    `</figure>`
  ].filter(Boolean).join("\n");
}

function renderGalleryHtml(
  images: GalleryImageItem[],
  layout: ImageGalleryLayout,
  caption: string | undefined,
  resolveAsset: AssetResolver
): string {
  const itemsHtml = images.map((img, idx) => {
    const href = safeImageHref(img.src, resolveAsset);
    if (!href) return "";
    const alt = img.alt || img.caption || `图片 ${idx + 1}`;
    const spanClass = layout === "bento" && idx === 0 && images.length >= 3 ? " site-gallery-item-lead" : "";
    return [
      `<figure class="site-gallery-item${spanClass}">`,
      `  <button type="button" class="site-lightbox-trigger" data-lightbox-src="${escapeHtml(href)}" data-lightbox-alt="${escapeHtml(alt)}" data-lightbox-caption="${escapeHtml(img.caption || "")}">`,
      `    <img src="${escapeHtml(href)}" alt="${escapeHtml(alt)}" loading="lazy">`,
      `  </button>`,
      img.caption ? `  <figcaption class="site-figcaption">${escapeHtml(img.caption)}</figcaption>` : "",
      `</figure>`
    ].filter(Boolean).join("\n");
  }).filter(Boolean).join("\n");

  if (!itemsHtml) return "";

  return [
    `<div class="site-block">`,
    `  <figure class="site-gallery site-gallery-${escapeHtml(layout)}">`,
    `    <div class="site-gallery-grid">${itemsHtml}</div>`,
    caption ? `    <figcaption class="site-figcaption">${escapeHtml(caption)}</figcaption>` : "",
    `  </figure>`,
    `</div>`
  ].filter(Boolean).join("\n");
}

function rewriteInteractiveAssets(value: unknown, resolveAsset: AssetResolver): unknown {
  if (typeof value === "string") {
    const canonical = resolveWorkspaceAssetPath(value);
    if (canonical) return resolveAsset(canonical);
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => rewriteInteractiveAssets(item, resolveAsset));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = rewriteInteractiveAssets(v, resolveAsset);
    }
    return out;
  }
  return value;
}

function extractPlainText(node: GenericAstNode): string {
  if (typeof node.value === "string") return node.value;
  if (!Array.isArray(node.children)) return "";
  return node.children.map((c) => extractPlainText(c)).join("");
}

/**
 * Renders a Workspace MDX page AST into static HTML matching Refolio Site's exact semantic CSS classes,
 * lightbox buttons, KaTeX math, highlighted code blocks, TOC headings, and frameless DIL islands.
 * Never executes JS expressions from MDX.
 */
export function renderMdxPageToHtml(
  rawMdx: string,
  options: RenderMdxOptions
): RenderedMdxPage {
  const parsed = parseMdxPage(rawMdx, { fileSlug: options.fileSlug });
  const pageTitle = options.pageTitle ?? parsed.title;
  const normalizedPageTitle = normalizeHeadingText(pageTitle);

  const headings: SiteTocHeading[] = [];
  const usedHeadingIds = new Set<string>();
  let canDedupeLeadingTitle = Boolean(normalizedPageTitle);
  let hasInteractive = false;
  let dilCounter = 0;

  const renderInlineChildren = (children?: GenericAstNode[]): string => {
    if (!Array.isArray(children)) return "";
    return children.map((child) => renderNode(child, true)).join("");
  };

  const renderBlockChildren = (children?: GenericAstNode[], allowHeadingInToc = true): string => {
    if (!Array.isArray(children)) return "";
    return children.map((child) => renderNode(child, false, allowHeadingInToc)).filter(Boolean).join("\n");
  };

  const renderNode = (node: GenericAstNode, inline = false, allowHeadingInToc = true): string => {
    switch (node.type) {
      case "yaml":
      case "mdxjsEsm":
      case "mdxFlowExpression":
      case "mdxTextExpression":
        return "";

      case "heading": {
        const depth = Math.min(6, Math.max(1, node.depth || 2));
        const plain = extractPlainText(node).trim();
        if (depth === 1 && canDedupeLeadingTitle && normalizeHeadingText(plain) === normalizedPageTitle) {
          canDedupeLeadingTitle = false;
          return "";
        }
        canDedupeLeadingTitle = false;
        const innerHtml = renderInlineChildren(node.children);
        const tag = `h${depth}`;
        if (allowHeadingInToc && (depth === 2 || depth === 3) && plain) {
          const id = uniqueSlug(plain, usedHeadingIds, "section");
          headings.push({ id, level: depth, text: plain });
          return (
            `<${tag} id="${escapeHtml(id)}" tabindex="-1" class="site-heading">`
            + innerHtml
            + `<a class="site-heading-anchor" href="#${escapeHtml(id)}" data-copy-anchor="#${escapeHtml(id)}" aria-label="复制标题链接">#</a>`
            + `</${tag}>`
          );
        }
        return `<${tag} class="site-heading">${innerHtml}</${tag}>`;
      }

      case "paragraph": {
        canDedupeLeadingTitle = false;
        // Standalone image paragraph -> crisp figure with lightbox
        if (
          !inline
          && Array.isArray(node.children)
          && node.children.length === 1
          && node.children[0]?.type === "image"
        ) {
          const img = node.children[0]!;
          return renderFigureHtml(
            img.url || "",
            img.alt || "",
            img.title || undefined,
            options.resolveAsset
          );
        }
        const inner = renderInlineChildren(node.children);
        return inner ? `<p>${inner}</p>` : "";
      }

      case "blockquote": {
        canDedupeLeadingTitle = false;
        const inner = renderBlockChildren(node.children, false);
        return inner ? `<blockquote class="site-blockquote">${inner}</blockquote>` : "";
      }

      case "list": {
        canDedupeLeadingTitle = false;
        const tag = node.ordered ? "ol" : "ul";
        const startAttr = node.ordered && typeof node.start === "number" && node.start !== 1
          ? ` start="${node.start}"`
          : "";
        const items = (node.children || []).map((li) => renderNode(li, false, false)).filter(Boolean).join("\n");
        return items ? `<${tag}${startAttr}>\n${items}\n</${tag}>` : "";
      }

      case "listItem": {
        const checkbox = typeof node.checked === "boolean"
          ? `<input type="checkbox" disabled${node.checked ? " checked" : ""} aria-label="任务项"> `
          : "";
        const children = node.children || [];
        if (children.length === 1 && children[0]?.type === "paragraph") {
          const inner = renderInlineChildren(children[0]!.children);
          return `<li>${checkbox}${inner}</li>`;
        }
        const inner = renderBlockChildren(children, false);
        return `<li>${checkbox}${inner}</li>`;
      }

      case "thematicBreak":
        canDedupeLeadingTitle = false;
        return "<hr>";

      case "code":
        canDedupeLeadingTitle = false;
        return renderCodeFigure(String(node.value ?? ""), node.lang, node.meta);

      case "math":
        canDedupeLeadingTitle = false;
        return `<div class="site-block site-math-block">${renderLatexToHtml(String(node.value ?? ""), true)}</div>`;

      case "inlineMath":
        return renderLatexToHtml(String(node.value ?? ""), false);

      case "table": {
        canDedupeLeadingTitle = false;
        const rows = node.children || [];
        if (rows.length === 0) return "";
        const aligns = node.align || [];
        const alignAttr = (idx: number) => {
          const a = aligns[idx];
          return a ? ` style="text-align:${a}"` : "";
        };
        const headRow = rows[0]!;
        const headCells = (headRow.children || []).map(
          (cell, idx) => `<th scope="col"${alignAttr(idx)}>${renderInlineChildren(cell.children)}</th>`
        ).join("");
        const bodyRows = rows.slice(1).map((row) => {
          const tds = (row.children || []).map(
            (cell, idx) => `<td${alignAttr(idx)}>${renderInlineChildren(cell.children)}</td>`
          ).join("");
          return `<tr>${tds}</tr>`;
        }).join("");
        return [
          `<div class="site-block">`,
          `  <div class="site-table-wrap" tabindex="0" role="region" aria-label="数据表格">`,
          `    <table class="site-table">`,
          `      <thead><tr>${headCells}</tr></thead>`,
          bodyRows ? `      <tbody>${bodyRows}</tbody>` : "",
          `    </table>`,
          `  </div>`,
          `</div>`
        ].filter(Boolean).join("\n");
      }

      case "text":
        return escapeHtml(String(node.value ?? ""));

      case "inlineCode":
        return `<code class="site-inline-code">${escapeHtml(String(node.value ?? ""))}</code>`;

      case "emphasis":
        return `<em>${renderInlineChildren(node.children)}</em>`;

      case "strong":
        return `<strong>${renderInlineChildren(node.children)}</strong>`;

      case "delete":
        return `<del>${renderInlineChildren(node.children)}</del>`;

      case "break":
        return "<br>";

      case "link": {
        const href = safeLinkHref(node.url || "");
        const inner = renderInlineChildren(node.children);
        if (!href) return inner;
        const isExternal = /^https?:\/\//i.test(href);
        const relAttrs = isExternal ? ` target="_blank" rel="noopener noreferrer"` : "";
        const titleAttr = node.title ? ` title="${escapeHtml(node.title)}"` : "";
        return `<a class="site-link" href="${escapeHtml(href)}"${titleAttr}${relAttrs}>${inner}</a>`;
      }

      case "image": {
        const href = safeImageHref(node.url || "", options.resolveAsset);
        if (!href) return escapeHtml(node.alt || "");
        const alt = node.alt || node.title || "图片";
        const titleAttr = node.title ? ` title="${escapeHtml(node.title)}"` : "";
        return `<img class="site-inline-img" src="${escapeHtml(href)}" alt="${escapeHtml(alt)}"${titleAttr} loading="lazy">`;
      }

      case "html": {
        const raw = String(node.value ?? "").trim();
        if (!raw) return "";
        return sanitizeMarkup(raw);
      }

      case "mdxJsxFlowElement":
      case "mdxJsxTextElement": {
        canDedupeLeadingTitle = false;
        const name = node.name || "";

        if (name === "Callout") {
          const rawType = (getJsxAttributeString(node, "type") || "note").toLowerCase();
          const variant = CALLOUT_VARIANTS.has(rawType) ? rawType : "note";
          const heading = getJsxAttributeString(node, "title")?.trim() || calloutLabel(variant);
          const bodyHtml = renderBlockChildren(node.children, false);
          return [
            `<aside class="site-block site-callout site-callout-${escapeHtml(variant)}">`,
            `  <div class="site-callout-title">${escapeHtml(heading)}</div>`,
            `  <div class="site-callout-body">${bodyHtml}</div>`,
            `</aside>`
          ].join("\n");
        }

        if (name === "Figure") {
          const src = getJsxAttributeString(node, "src") || "";
          const alt = getJsxAttributeString(node, "alt") || "";
          const caption = getJsxAttributeString(node, "caption");
          const width = getJsxAttributeString(node, "width");
          return renderFigureHtml(src, alt, caption, options.resolveAsset, width);
        }

        if (name === "Image") {
          const src = getJsxAttributeString(node, "src") || "";
          const alt = getJsxAttributeString(node, "alt") || "";
          const caption = getJsxAttributeString(node, "caption");
          return renderFigureHtml(src, alt, caption, options.resolveAsset);
        }

        if (name === "ImageGallery") {
          const rawLayout = (getJsxAttributeString(node, "layout") || "bento").toLowerCase() as ImageGalleryLayout;
          const layout: ImageGalleryLayout = GALLERY_LAYOUTS.has(rawLayout) ? rawLayout : "bento";
          const caption = getJsxAttributeString(node, "caption");
          const images: GalleryImageItem[] = [];

          const collectImages = (nodes?: GenericAstNode[]) => {
            if (!Array.isArray(nodes)) return;
            for (const child of nodes) {
              if ((child.type === "mdxJsxFlowElement" || child.type === "mdxJsxTextElement") && child.name === "Image") {
                const src = getJsxAttributeString(child, "src");
                if (src) {
                  images.push({
                    src,
                    alt: getJsxAttributeString(child, "alt") || "",
                    ...(getJsxAttributeString(child, "caption") ? { caption: getJsxAttributeString(child, "caption") } : {})
                  });
                }
              } else if (child.type === "image" && child.url) {
                images.push({
                  src: child.url,
                  alt: child.alt || "",
                  ...(child.title ? { caption: child.title } : {})
                });
              } else if (child.children) {
                collectImages(child.children);
              }
            }
          };
          collectImages(node.children);
          return renderGalleryHtml(images, layout, caption, options.resolveAsset);
        }

        if (name === "DilWidget") {
          const rawSrc = getJsxAttributeString(node, "src") || "";
          const widgetPath = resolveProjectWidgetPath(rawSrc);
          const title = getJsxAttributeString(node, "title")?.trim();
          const caption = getJsxAttributeString(node, "caption")?.trim();
          const fallbackChildrenHtml = renderBlockChildren(node.children, false);
          const widgetData = widgetPath && options.resolveWidget ? options.resolveWidget(widgetPath) : undefined;

          if (!widgetData) {
            const fallbackBody = fallbackChildrenHtml
              || `<p class="site-dil-placeholder">未找到互动组件数据（${escapeHtml(rawSrc || "src 缺失")}）。</p>`;
            return [
              `<section class="site-block site-dil-embed" aria-label="${escapeHtml(title || "互动组件")}">`,
              `  <div class="site-dil-fallback">${fallbackBody}</div>`,
              caption ? `  <div class="site-figcaption">${escapeHtml(caption)}</div>` : "",
              `</section>`
            ].filter(Boolean).join("\n");
          }

          hasInteractive = true;
          dilCounter += 1;
          const prepared = rewriteInteractiveAssets(widgetData, options.resolveAsset) as InteractiveData;
          const fallbackHtml = fallbackChildrenHtml
            || (prepared.fallbackMarkdown ? `<p>${escapeHtml(prepared.fallbackMarkdown)}</p>` : `<p class="site-dil-placeholder">此互动组件暂无正文预览。</p>`);
          const islandPayload = {
            ...(title ? { title } : {}),
            interactive: prepared
          };

          return [
            `<section class="site-block site-dil-embed" aria-label="${escapeHtml(title || "互动组件")}">`,
            `  <div class="site-dil-island" data-dil-island-id="dil-${dilCounter}">`,
            `    <div class="site-dil-fallback">${fallbackHtml}</div>`,
            `    <script type="application/json" class="site-dil-payload">${escapeInlineJson(islandPayload)}</script>`,
            `  </div>`,
            caption ? `  <div class="site-figcaption">${escapeHtml(caption)}</div>` : "",
            `</section>`
          ].filter(Boolean).join("\n");
        }

        // Non-whitelisted JSX element -> safe degraded rendering (never executes JS)
        const degradedInner = inline
          ? renderInlineChildren(node.children)
          : renderBlockChildren(node.children, false);
        if (degradedInner) {
          return inline
            ? `<span class="site-unknown">${degradedInner}</span>`
            : `<div class="site-block site-unknown">${degradedInner}</div>`;
        }
        return inline
          ? `<code class="site-inline-code">&lt;${escapeHtml(name || "Unknown")} /&gt;</code>`
          : `<div class="site-block site-unknown"><p>不支持的组件：<code>&lt;${escapeHtml(name || "Unknown")} /&gt;</code></p></div>`;
      }

      default:
        return Array.isArray(node.children)
          ? (inline ? renderInlineChildren(node.children) : renderBlockChildren(node.children, allowHeadingInToc))
          : "";
    }
  };

  const root = parsed.ast as unknown as GenericAstNode;
  const html = renderBlockChildren(root.children, true);
  const { wordCount, readingMinutes } = estimateReadingStats(parsed.plainText);

  return {
    html,
    headings,
    plainText: parsed.plainText,
    wordCount,
    readingMinutes,
    hasInteractive,
    parsed
  };
}
