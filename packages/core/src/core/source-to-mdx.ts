import type {
  ExportAsset,
  InteractiveData,
  Message,
  PageBlock,
  SourceConversation
} from "./contracts";
import { serializeMdxFrontmatter } from "./mdx-document";
import { decomposeMessageToPageBlocks } from "./project";
import {
  canonicalAssetPath,
  normalizeWorkspaceSlug,
  pageRelativeAssetPath,
  resolveWorkspaceAssetPath,
  sha256Hex,
  type WorkspacePageFrontmatter
} from "./workspace-schema";

export type GeneratedWidgetFile = {
  id: string;
  /** Project-relative path: `widgets/<id>.dil.json` */
  path: string;
  title?: string;
  data: InteractiveData;
};

export type GeneratedAssetFile = {
  /** Workspace-root canonical path: `assets/<sha256_16>.<ext>` */
  path: string;
  assetHash: string;
  mime: string;
  content: string | Uint8Array;
};

export type SourceToMdxResult = {
  markdown: string;
  widgets: GeneratedWidgetFile[];
  extractedAssets: GeneratedAssetFile[];
  referencedAssetPaths: string[];
};

export type SourceToMdxOptions = {
  /** Known assets from source document for resolving `src` -> `assets/<hash16>.<ext>`. */
  assets?: ExportAsset[];
  /** Shared set to avoid colliding widget filenames across multiple messages in one page. */
  usedWidgetIds?: Set<string>;
  /** Include blocks marked `included === false` (default false). */
  includeExcluded?: boolean;
};

export type SourcePageOptions = {
  messageIds?: string[];
  title?: string;
  summary?: string;
  draft?: boolean;
  tags?: string[];
  includeUserPrompts?: boolean;
  createdAt?: string;
  updatedAt?: string;
};

type AssetInfo = {
  assetHash?: string;
  mime?: string;
  localPath?: string;
  sourceUrl?: string;
};

function buildAssetLookup(assets?: ExportAsset[]): Map<string, AssetInfo> {
  const map = new Map<string, AssetInfo>();
  if (!assets) return map;
  for (const asset of assets) {
    const info: AssetInfo = {
      assetHash: asset.assetHash,
      mime: asset.mime,
      localPath: asset.localPath,
      sourceUrl: asset.sourceUrl
    };
    const keys = [
      asset.id,
      asset.localPath,
      asset.localPath?.replace(/^\.\//, ""),
      asset.sourceUrl
    ];
    for (const key of keys) {
      if (key) map.set(key, info);
    }
  }
  return map;
}

function escapeJsxAttrValue(value: string): string {
  return value
    .replace(/\r?\n/g, " ")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .trim();
}

function escapeAltText(value: string): string {
  return value.replace(/[\[\]\r\n]/g, " ").replace(/\s+/g, " ").trim();
}

function escapeMarkdownTitle(value: string): string {
  return value.replace(/\r?\n/g, " ").replace(/\\/g, "\\\\").replace(/"/g, '\\"').trim();
}

function pickFence(code: string): string {
  const matches = code.match(/`{3,}/g);
  if (!matches) return "```";
  const longest = matches.reduce((max, s) => Math.max(max, s.length), 3);
  return "`".repeat(longest + 1);
}

function resolveAssetHref(
  rawSrc: string,
  assetHash: string | undefined,
  lookup: Map<string, AssetInfo>,
  referencedAssets: Set<string>,
  fallbackMime?: string
): string {
  const trimmed = (rawSrc || "").trim();
  const normKey = trimmed.replace(/^(?:\.\.\/|\.\/)+/, "");
  const baseName = normKey.split("/").pop() || "";
  const stem = baseName.replace(/\.[^.]+$/, "");
  const info =
    lookup.get(trimmed)
    || lookup.get(normKey)
    || (baseName ? lookup.get(baseName) : undefined)
    || (stem ? lookup.get(stem) : undefined);
  const hash = assetHash || info?.assetHash;
  const mime = fallbackMime || info?.mime;

  if (hash) {
    const canonical = canonicalAssetPath(hash, mime, info?.localPath || trimmed);
    referencedAssets.add(canonical);
    return pageRelativeAssetPath(canonical);
  }

  const resolved = resolveWorkspaceAssetPath(trimmed);
  if (resolved) {
    referencedAssets.add(resolved);
    return pageRelativeAssetPath(resolved);
  }

  return trimmed;
}

function rewriteInteractiveAssets(
  value: unknown,
  lookup: Map<string, AssetInfo>,
  referencedAssets: Set<string>
): unknown {
  if (typeof value === "string") {
    const resolved = resolveWorkspaceAssetPath(value);
    if (resolved) {
      return resolveAssetHref(value, undefined, lookup, referencedAssets);
    }
    const info = lookup.get(value);
    if (info?.assetHash) {
      return resolveAssetHref(value, info.assetHash, lookup, referencedAssets, info.mime);
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => rewriteInteractiveAssets(item, lookup, referencedAssets));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = rewriteInteractiveAssets(v, lookup, referencedAssets);
    }
    return out;
  }
  return value;
}

/**
 * Normalizes a Markdown prose chunk for clean Workspace MDX:
 * - Preserves fenced code, inline code, GFM tables, blockquotes, and autolinks
 * - Converts `\[...\]` and `\(...\)` to native `$$...$$` / `$...$`
 * - Rewrites asset image links to `../../assets/<hash16>.<ext>`
 * - Escapes stray `{`, `}`, `<` in prose so MDX never parses them as JS expressions or broken JSX
 */
function sanitizeMarkdownForWorkspaceMdx(
  raw: string,
  lookup: Map<string, AssetInfo>,
  referencedAssets: Set<string>
): string {
  const normalized = raw.replace(/\r\n/g, "\n");
  const segments = normalized.split(/(^```[\s\S]*?^```[ \t]*$)/gm);

  return segments.map((segment, idx) => {
    if (idx % 2 === 1) return segment;

    const placeholders: string[] = [];
    const stash = (tokenValue: string) => {
      const key = `\u0000WMDX${placeholders.length}\u0000`;
      placeholders.push(tokenValue);
      return key;
    };

    // 1. Stash inline code
    let working = segment.replace(/`+[^`\n]+`+/g, (m) => stash(m));

    // 2. Convert and stash block math `\[...\]` and `$$...$$`
    working = working.replace(/\\\[([\s\S]+?)\\\]/g, (_m, expr: string) =>
      stash(`\n\n$$\n${expr.trim()}\n$$\n\n`)
    );
    working = working.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr: string) =>
      stash(`$$\n${expr.trim()}\n$$`)
    );

    // 3. Convert and stash inline math `\(...\)` and `$...$`
    working = working.replace(/\\\(([^()\n]+(?:\([^()\n]*\)[^()\n]*)*)\\\)/g, (_m, expr: string) =>
      stash(`$${expr.trim()}$`)
    );
    working = working.replace(/(^|[^\\$])\$([^\n$]+?)\$(?!\$)/g, (_m, lead: string, expr: string) =>
      `${lead}${stash(`$${expr}$`)}`
    );

    // 4. Rewrite & stash Markdown images `![alt](src "title")`
    working = working.replace(
      /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g,
      (_m, alt: string, src: string, title?: string) => {
        const href = resolveAssetHref(src, undefined, lookup, referencedAssets);
        const safeAlt = escapeAltText(alt);
        if (title) {
          return stash(`![${safeAlt}](${href} "${escapeMarkdownTitle(title)}")`);
        }
        return stash(`![${safeAlt}](${href})`);
      }
    );

    // 5. Stash standard Markdown autolinks `<https://...>`
    working = working.replace(/<https?:\/\/[^>\s]+>/g, (m) => stash(m));

    // 6. Stash leading blockquote markers `> ` so they stay real blockquotes
    working = working.replace(/^[ \t]*(?:>[ \t]?)+/gm, (m) => stash(m));

    // 7. Escape remaining stray MDX special chars (`{`, `}`, `<`) in prose
    working = working.replace(/([{}<])/g, "\\$1");

    return working
      .replace(/\u0000WMDX(\d+)\u0000/g, (_m, i) => placeholders[Number(i)] || "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }).join("").trim();
}

function formatTableBlock(headers: string[], rows: string[][]): string {
  const cols = headers.length ? headers : (rows[0] || []).map(() => "");
  const bodyRows = headers.length ? rows : rows.slice(1);
  if (cols.length === 0) return "";
  const cell = (value: string) =>
    (value || "")
      .replace(/([{}<])/g, "\\$1")
      .replace(/\|/g, "\\|")
      .replace(/\r?\n/g, " ")
      .trim();
  return [
    `| ${cols.map(cell).join(" | ")} |`,
    `| ${cols.map(() => "---").join(" | ")} |`,
    ...bodyRows.map((row) => `| ${cols.map((_, i) => cell(row[i] || "")).join(" | ")} |`)
  ].join("\n");
}

function allocateWidgetId(title: string | undefined, seed: string, used: Set<string>): string {
  const base = title?.trim()
    ? normalizeWorkspaceSlug(title, "widget")
    : `widget-${sha256Hex(seed).slice(0, 8)}`;
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let n = 2;
  while (used.has(`${base}-${n}`)) n += 1;
  const candidate = `${base}-${n}`;
  used.add(candidate);
  return candidate;
}

/**
 * Converts an array of PageBlocks into clean, zero-import Workspace MDX
 * plus extracted `widgets/*.dil.json` files and `assets/<hash16>.svg` files.
 */
export function pageBlocksToWorkspaceMdx(
  blocks: PageBlock[],
  options: SourceToMdxOptions = {}
): SourceToMdxResult {
  const lookup = buildAssetLookup(options.assets);
  const usedWidgetIds = options.usedWidgetIds ?? new Set<string>();
  const widgets: GeneratedWidgetFile[] = [];
  const extractedAssetsMap = new Map<string, GeneratedAssetFile>();
  const referencedAssets = new Set<string>();
  const chunks: string[] = [];

  for (const block of blocks) {
    if (!options.includeExcluded && block.included === false) continue;

    switch (block.kind) {
      case "markdown": {
        const body = sanitizeMarkdownForWorkspaceMdx(block.markdown || "", lookup, referencedAssets);
        if (!body) break;
        if (block.title?.trim()) {
          chunks.push(`### ${block.title.trim()}\n\n${body}`);
        } else {
          chunks.push(body);
        }
        break;
      }
      case "code": {
        const fence = pickFence(block.code || "");
        const lang = (block.language || "").trim();
        const meta = block.filename?.trim()
          ? ` title="${escapeMarkdownTitle(block.filename)}"`
          : "";
        chunks.push(`${fence}${lang}${meta}\n${(block.code || "").replace(/\r\n/g, "\n").replace(/\n$/, "")}\n${fence}`);
        break;
      }
      case "formula": {
        const latex = (block.latex || "").trim();
        if (latex) {
          chunks.push(`$$\n${latex}\n$$`);
        }
        break;
      }
      case "mathml": {
        const markup = (block.markup || "").trim();
        if (markup) {
          chunks.push(`\`\`\`xml title="mathml"\n${markup}\n\`\`\``);
        }
        break;
      }
      case "table": {
        const tbl = formatTableBlock(block.headers || [], block.rows || []);
        if (tbl) chunks.push(tbl);
        break;
      }
      case "callout": {
        const variant = block.variant || "note";
        const inner = sanitizeMarkdownForWorkspaceMdx(block.markdown || "", lookup, referencedAssets);
        const titleAttr = block.title?.trim()
          ? ` title="${escapeJsxAttrValue(block.title)}"`
          : "";
        chunks.push(`<Callout type="${variant}"${titleAttr}>\n\n${inner}\n\n</Callout>`);
        break;
      }
      case "image": {
        const href = resolveAssetHref(block.src, block.assetHash, lookup, referencedAssets);
        const alt = escapeAltText(block.alt || "");
        if (block.caption?.trim()) {
          chunks.push(
            `<Figure src="${escapeJsxAttrValue(href)}" alt="${escapeJsxAttrValue(alt)}" caption="${escapeJsxAttrValue(block.caption)}" />`
          );
        } else {
          chunks.push(`![${alt}](${href})`);
        }
        break;
      }
      case "image-gallery": {
        const items = (block.images || []).filter((img) => img.src?.trim());
        if (!items.length) break;
        const layout = block.layout || "bento";
        const captionAttr = block.caption?.trim()
          ? ` caption="${escapeJsxAttrValue(block.caption)}"`
          : "";
        const lines = items.map((img, idx) => {
          const href = resolveAssetHref(img.src, img.assetHash, lookup, referencedAssets);
          const alt = escapeJsxAttrValue(img.alt || `图片 ${idx + 1}`);
          const imgCaption = img.caption?.trim()
            ? ` caption="${escapeJsxAttrValue(img.caption)}"`
            : "";
          return `  <Image src="${escapeJsxAttrValue(href)}" alt="${alt}"${imgCaption} />`;
        });
        chunks.push(`<ImageGallery layout="${layout}"${captionAttr}>\n${lines.join("\n")}\n</ImageGallery>`);
        break;
      }
      case "svg": {
        const markup = (block.markup || "").trim();
        if (!markup) break;
        const hash = block.assetHash || sha256Hex(markup);
        const canonical = canonicalAssetPath(hash, "image/svg+xml");
        if (!extractedAssetsMap.has(canonical)) {
          extractedAssetsMap.set(canonical, {
            path: canonical,
            assetHash: hash,
            mime: "image/svg+xml",
            content: markup
          });
        }
        referencedAssets.add(canonical);
        const relHref = pageRelativeAssetPath(canonical);
        const alt = escapeAltText(block.title || "SVG 图形");
        if (block.caption?.trim()) {
          chunks.push(
            `<Figure src="${escapeJsxAttrValue(relHref)}" alt="${escapeJsxAttrValue(alt)}" caption="${escapeJsxAttrValue(block.caption)}" />`
          );
        } else {
          chunks.push(`![${alt}](${relHref})`);
        }
        break;
      }
      case "dil-widget": {
        const normalizedInteractive = rewriteInteractiveAssets(
          block.interactive,
          lookup,
          referencedAssets
        ) as InteractiveData;
        const widgetId = allocateWidgetId(
          block.title,
          JSON.stringify(normalizedInteractive),
          usedWidgetIds
        );
        const widgetPath = `widgets/${widgetId}.dil.json`;
        widgets.push({
          id: widgetId,
          path: widgetPath,
          ...(block.title?.trim() ? { title: block.title.trim() } : {}),
          data: normalizedInteractive
        });

        const attrs = [`src="./${widgetPath}"`];
        if (block.title?.trim()) attrs.push(`title="${escapeJsxAttrValue(block.title)}"`);
        if (block.caption?.trim()) attrs.push(`caption="${escapeJsxAttrValue(block.caption)}"`);

        const fallback = block.interactive.fallbackMarkdown
          ? sanitizeMarkdownForWorkspaceMdx(block.interactive.fallbackMarkdown, lookup, referencedAssets)
          : "";
        if (fallback) {
          chunks.push(`<DilWidget ${attrs.join(" ")}>\n\n${fallback}\n\n</DilWidget>`);
        } else {
          chunks.push(`<DilWidget ${attrs.join(" ")} />`);
        }
        break;
      }
      case "unknown": {
        const fallback = (block.fallback || "").trim();
        if (fallback) {
          const safe = fallback.replace(/([{}<])/g, "\\$1");
          chunks.push(safe.split("\n").map((line) => `> ${line}`).join("\n"));
        }
        break;
      }
    }
  }

  return {
    markdown: chunks.join("\n\n").trim(),
    widgets,
    extractedAssets: Array.from(extractedAssetsMap.values()),
    referencedAssetPaths: Array.from(referencedAssets)
  };
}

/**
 * One-way conversion of a single message from a SourceConversation into a clean Workspace MDX snippet.
 */
export function sourceMessageToMdx(
  source: SourceConversation,
  message: Message,
  options: SourceToMdxOptions = {}
): SourceToMdxResult {
  const usedBlockIds = new Set<string>();
  const blocks = decomposeMessageToPageBlocks(source, message, usedBlockIds);
  return pageBlocksToWorkspaceMdx(blocks, {
    ...options,
    assets: options.assets ?? source.document.assets
  });
}

/**
 * Materializes a SourceConversation (or a selected subset of its messages) into a complete
 * Workspace MDX page with YAML frontmatter, extracted `widgets/*.dil.json`, and SVG assets.
 */
export function sourceConversationToMdxPage(
  source: SourceConversation,
  options: SourcePageOptions = {}
): {
  frontmatter: WorkspacePageFrontmatter;
  mdx: string;
  widgets: GeneratedWidgetFile[];
  extractedAssets: GeneratedAssetFile[];
  referencedAssetPaths: string[];
} {
  const messageIdFilter = options.messageIds?.length ? new Set(options.messageIds) : null;
  const messages = source.document.messages.filter((msg) => {
    if (messageIdFilter && !messageIdFilter.has(msg.id)) return false;
    if (!options.includeUserPrompts && msg.role === "user") return false;
    return true;
  });

  const usedWidgetIds = new Set<string>();
  const allWidgets: GeneratedWidgetFile[] = [];
  const extractedAssetsMap = new Map<string, GeneratedAssetFile>();
  const referencedAssets = new Set<string>();
  const sections: string[] = [];

  for (const msg of messages) {
    const converted = sourceMessageToMdx(source, msg, {
      usedWidgetIds,
      assets: source.document.assets
    });
    if (!converted.markdown) continue;
    allWidgets.push(...converted.widgets);
    for (const asset of converted.extractedAssets) {
      extractedAssetsMap.set(asset.path, asset);
    }
    for (const ref of converted.referencedAssetPaths) {
      referencedAssets.add(ref);
    }

    if (msg.role === "user") {
      const quoted = converted.markdown
        .split("\n")
        .map((line, i) => (i === 0 ? `> **提问**：${line}` : `> ${line}`))
        .join("\n");
      sections.push(quoted);
    } else {
      sections.push(converted.markdown);
    }
  }

  const nowIso = new Date().toISOString();
  const frontmatter: WorkspacePageFrontmatter = {
    title: options.title?.trim() || source.document.title || "未命名页面",
    ...(options.summary?.trim() ? { summary: options.summary.trim() } : {}),
    draft: options.draft ?? false,
    ...(options.tags?.length ? { tags: options.tags } : {}),
    sources: [source.id],
    createdAt: options.createdAt || source.importedAt || nowIso,
    updatedAt: options.updatedAt || nowIso
  };

  const fmBlock = serializeMdxFrontmatter(frontmatter);
  const body = sections.join("\n\n---\n\n");
  const mdx = body ? `${fmBlock}\n${body}\n` : fmBlock;

  return {
    frontmatter,
    mdx,
    widgets: allWidgets,
    extractedAssets: Array.from(extractedAssetsMap.values()),
    referencedAssetPaths: Array.from(referencedAssets)
  };
}
