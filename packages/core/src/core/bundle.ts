import type {
  ConversationDocument,
  ExportAsset,
  ExportBundle,
  ExportPageNavigation,
  ExportSplitMode,
  Message,
  MessageExclusions,
  MessageRole,
  PerMessageNaming
} from "./contracts";
import { DIL_RUNTIME_CSS } from "./dil-styles";
import { INTERACTIVE_HTML_RUNTIME_JS } from "./generated-html-runtime";
import { MDX_RUNTIME_COMPONENTS_JS } from "./generated-mdx-runtime";
import { splitDilToIdiomaticMdx, splitDilToMarkdown, type MdxSplitResult } from "./mdx-splitter";
import { renderMarkdown, replaceMarkdownSvgAssets } from "./render";
import { selectMessages } from "./document";
import { applyMessageExclusions } from "./segments";
import { EXPORT_PAGE_CSS } from "../runtime/ConversationPreview";

export type BundleExportOptions = {
  splitMode?: ExportSplitMode;
  perMessageNaming?: PerMessageNaming;
  includeIndex?: boolean;
  exclusions?: MessageExclusions;
};

export type PerMessageFileDescriptor = {
  messageId: string;
  role: MessageRole;
  order: number;
  title: string;
  excerpt: string;
  filename: string;
  path: string;
  chapterTitle?: string;
};

function roleDisplayName(role: MessageRole): string {
  if (role === "user") return "你";
  if (role === "assistant") return "ChatGPT";
  if (role === "system") return "系统";
  return "未知";
}

function sanitizeFileSegment(raw: string, maxLen = 64): string {
  return raw
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\.+$/g, "")
    .trim()
    .slice(0, maxLen)
    .replace(/\.+$/g, "")
    .trim();
}

function extractHeadingLine(text?: string): string {
  if (!text) return "";
  const match = /^\s*#{1,3}\s+(.+)$/m.exec(text);
  if (!match) return "";
  return match[1]!
    .replace(/[*_`~]/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .trim();
}

function extractPlainExcerpt(message: Message, splitMarkdown?: string, maxLen = 80): string {
  const candidates: string[] = [];
  if (splitMarkdown) candidates.push(splitMarkdown);
  if (message.interactive?.fallbackMarkdown) candidates.push(message.interactive.fallbackMarkdown);
  for (const block of message.blocks) {
    switch (block.type) {
      case "markdown":
      case "text":
      case "formula":
        candidates.push(block.value);
        break;
      case "table":
        candidates.push(block.headers.join(" · "));
        break;
      case "image":
        candidates.push(block.alt || "图片");
        break;
      case "image-gallery":
        candidates.push(block.images[0]?.alt || "图集");
        break;
      case "link":
        candidates.push(block.label || block.href);
        break;
      case "svg":
      case "mathml":
        candidates.push("图形或公式");
        break;
      case "unknown":
        candidates.push(block.fallback || "内容");
        break;
    }
  }
  for (const raw of candidates) {
    const lines = raw
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/<[^>]+>/g, " ")
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/, "").replace(/[*_`~]/g, "").trim())
      .filter(Boolean);
    if (lines.length) {
      return lines[0]!.slice(0, maxLen).trim();
    }
  }
  return "";
}

export function extractMessageTitle(message: Message, splitMarkdown?: string): string {
  if (message.customTitle?.trim()) return message.customTitle.trim();
  const headingCandidates: Array<string | undefined> = [
    splitMarkdown,
    message.interactive?.fallbackMarkdown
  ];
  for (const block of message.blocks) {
    if (block.type === "markdown" || block.type === "text") {
      headingCandidates.push(block.value);
    }
  }
  for (const candidate of headingCandidates) {
    const heading = extractHeadingLine(candidate);
    if (heading) return heading;
  }
  const excerpt = extractPlainExcerpt(message, splitMarkdown, 36);
  if (excerpt) return excerpt;
  return roleDisplayName(message.role);
}

export function buildPerMessageFileDescriptors(
  messages: Message[],
  extension: "md" | "mdx" | "html",
  naming: PerMessageNaming = "index-title",
  preSplitResults?: Record<string, MdxSplitResult | null>
): PerMessageFileDescriptor[] {
  const digits = Math.max(2, String(messages.length).length);
  const used = new Map<string, number>();

  return messages.map((message, index) => {
    const num = String(index + 1).padStart(digits, "0");
    const splitMd = preSplitResults?.[message.id]?.markdown;
    const rawTitle = extractMessageTitle(message, splitMd);
    const roleName = roleDisplayName(message.role);
    const excerpt = extractPlainExcerpt(message, splitMd, 110);

    const rawBase = naming === "index-role"
      ? `${num}-${roleName}`
      : naming === "title-only"
        ? sanitizeFileSegment(rawTitle, 64) || `${num}-${roleName}`
        : `${num}-${sanitizeFileSegment(rawTitle, 56) || roleName}`;

    const cleanBase = sanitizeFileSegment(rawBase, 72) || `${num}-${roleName}`;
    const lowerKey = cleanBase.toLowerCase();
    const seenCount = used.get(lowerKey) ?? 0;
    used.set(lowerKey, seenCount + 1);
    const uniqueBase = seenCount === 0 ? cleanBase : `${cleanBase}-${seenCount + 1}`;
    const filename = `${uniqueBase}.${extension}`;

    return {
      messageId: message.id,
      role: message.role,
      order: message.order,
      title: rawTitle,
      excerpt,
      filename,
      path: `messages/${filename}`,
      ...(message.chapterTitle ? { chapterTitle: message.chapterTitle } : {})
    };
  });
}

function prefixAssetPath(path: string, prefix: string): string {
  const trimmed = path.trim();
  if (!trimmed) return trimmed;
  if (trimmed.startsWith(`${prefix}assets/`)) return trimmed;
  if (trimmed.startsWith("./assets/")) return `${prefix}${trimmed.slice(2)}`;
  if (trimmed.startsWith("assets/")) return `${prefix}${trimmed}`;
  return trimmed;
}

function prefixMarkdownAssetLinks(markdown: string, prefix: string): string {
  if (!prefix || prefix === "./") return markdown;
  return markdown
    .replace(/(\]\()(?:\.\/)?(assets\/)/g, `$1${prefix}$2`)
    .replace(/("(?:\.\/)?)(assets\/)/g, `"${prefix}$2`);
}

function prefixInteractiveAssets(
  interactive: Message["interactive"],
  prefix: string
): Message["interactive"] {
  if (!interactive || !interactive.appData) return interactive;
  const cloned = structuredClone(interactive);
  const opGenui = cloned.appData?.opGenui;
  const results = opGenui && typeof opGenui === "object"
    ? (opGenui as Record<string, unknown>).componentResults
    : undefined;
  if (results && typeof results === "object") {
    for (const entry of Object.values(results as Record<string, unknown>)) {
      const state = entry && typeof entry === "object" ? (entry as Record<string, unknown>).state : undefined;
      const images = state && typeof state === "object" ? (state as Record<string, unknown>).images : undefined;
      if (!Array.isArray(images)) continue;
      for (const item of images) {
        if (!item || typeof item !== "object") continue;
        const img = item as Record<string, unknown>;
        if (typeof img.content_url === "string") img.content_url = prefixAssetPath(img.content_url, prefix);
        if (typeof img.thumbnail_url === "string") img.thumbnail_url = prefixAssetPath(img.thumbnail_url, prefix);
      }
    }
  }
  return cloned;
}

function prefixMessageAssets(message: Message, prefix: string): Message {
  if (!prefix) return message;
  const blocks = message.blocks.map((block) => {
    if (block.type === "image") {
      return { ...block, src: prefixAssetPath(block.src, prefix) };
    }
    if (block.type === "image-gallery") {
      return {
        ...block,
        images: block.images.map((img) => ({ ...img, src: prefixAssetPath(img.src, prefix) }))
      };
    }
    if (block.type === "markdown") {
      return { ...block, value: prefixMarkdownAssetLinks(block.value, prefix) };
    }
    return block;
  });
  const interactive = prefixInteractiveAssets(message.interactive, prefix);
  return {
    ...message,
    blocks,
    ...(interactive ? { interactive } : {})
  };
}

function prefixAssetPathMap(paths: Map<string, string>, prefix: string): Map<string, string> {
  if (!prefix) return paths;
  const next = new Map<string, string>();
  for (const [key, value] of paths.entries()) {
    next.set(key, prefixAssetPath(value, prefix));
  }
  return next;
}

function resolveSplitWithPrefix(
  split: MdxSplitResult | null | undefined,
  assetPrefix: string
): MdxSplitResult | null {
  if (!split) return null;
  if (!assetPrefix || assetPrefix === "./") return split;
  return {
    ...split,
    markdown: prefixMarkdownAssetLinks(split.markdown, assetPrefix),
    widgetAssets: split.widgetAssets.map((widget) => ({
      ...widget,
      data: prefixInteractiveAssets(widget.data, assetPrefix) || widget.data
    }))
  };
}

function encodeRelHref(path: string): string {
  return path.split("/").map((seg) => encodeURIComponent(seg)).join("/");
}

function hasMultipleChapters(descriptors: PerMessageFileDescriptor[]): boolean {
  const names = new Set(descriptors.map((d) => d.chapterTitle).filter(Boolean));
  return names.size >= 2;
}

function buildMarkdownIndex(title: string, descriptors: PerMessageFileDescriptor[]): string {
  const lines = [
    `# ${title || "ChatGPT 对话导出"}`,
    "",
    `共导出 ${descriptors.length} 条消息（每条消息独立文件）：`,
    ""
  ];
  const groupByChapter = hasMultipleChapters(descriptors);
  let lastChapter: string | undefined;
  descriptors.forEach((item, index) => {
    if (groupByChapter && item.chapterTitle && item.chapterTitle !== lastChapter) {
      if (lastChapter !== undefined) lines.push("");
      lines.push(`## ${item.chapterTitle}`, "");
      lastChapter = item.chapterTitle;
    }
    const label = `${index + 1}. [${roleDisplayName(item.role)}] ${item.title}`;
    lines.push(`- [${label}](./${encodeRelHref(item.path)})`);
  });
  return `${lines.join("\n")}\n`;
}

function prepareSelectedDocument(
  document: ConversationDocument,
  selectedIds: string[],
  exclusions?: MessageExclusions
): ConversationDocument {
  const selected = selectMessages(document, selectedIds);
  return exclusions ? applyMessageExclusions(selected, exclusions) : selected;
}

export function createMarkdownBundle(
  document: ConversationDocument,
  selectedIds: string[],
  preSplitResults?: Record<string, MdxSplitResult | null>,
  options: BundleExportOptions = {}
): ExportBundle {
  const selected = prepareSelectedDocument(document, selectedIds, options.exclusions);
  const assets = collectAssets(selected);
  const extraFiles: ExportBundle["files"] = [];
  const extraAssets: ExportAsset[] = [];

  if (options.splitMode === "per-message") {
    const descriptors = buildPerMessageFileDescriptors(
      selected.messages,
      "md",
      options.perMessageNaming || "index-title",
      preSplitResults
    );
    const prefixedPaths = prefixAssetPathMap(assets.paths, "../");
    const messageFiles: ExportBundle["files"] = [];

    selected.messages.forEach((rawMessage, index) => {
      const desc = descriptors[index]!;
      const message = prefixMessageAssets(rawMessage, "../");
      const hasDil = message.interactive?.kind === "dil" && Boolean(message.interactive.code);
      let content = "";
      if (hasDil) {
        const rawSplit = preSplitResults && message.id in preSplitResults
          ? resolveSplitWithPrefix(preSplitResults[message.id], "../")
          : splitDilToMarkdown(message.id, message.interactive!, { extractSvgFiles: true, assetPrefix: "../" });
        content = renderObsidianMarkdown(
          [message],
          prefixedPaths,
          extraFiles,
          extraAssets,
          { [message.id]: rawSplit },
          true,
          "../"
        );
      } else {
        content = renderMarkdown([message], prefixedPaths);
        if (content && !content.endsWith("\n")) content += "\n";
      }
      messageFiles.push({
        path: desc.path,
        mime: "text/markdown;charset=utf-8",
        content
      });
    });

    const allAssets = [...assets.items, ...extraAssets];
    const includeIndex = options.includeIndex !== false;
    const files: ExportBundle["files"] = [];
    if (includeIndex) {
      files.push({
        path: "index.md",
        mime: "text/markdown;charset=utf-8",
        content: buildMarkdownIndex(selected.title, descriptors)
      });
    }
    files.push(...messageFiles);
    files.push({
      path: "manifest.json",
      mime: "application/json;charset=utf-8",
      content: JSON.stringify(manifestFor(selected, allAssets, "per-message", descriptors), null, 2)
    });
    files.push(...extraFiles);

    for (const asset of assets.items) {
      if (!asset.localPath || asset.content == null) continue;
      files.push({
        path: asset.localPath,
        mime: asset.mime,
        content: asset.content
      });
    }

    return {
      entry: includeIndex ? "index.md" : (descriptors[0]?.path || "index.md"),
      files
    };
  }

  const hasDil = selected.messages.some((m) => m.interactive?.kind === "dil" && Boolean(m.interactive.code));
  const markdownContent = hasDil
    ? renderObsidianMarkdown(selected.messages, assets.paths, extraFiles, extraAssets, preSplitResults)
    : renderMarkdown(selected.messages, assets.paths);

  const allAssets = [...assets.items, ...extraAssets];
  const files: ExportBundle["files"] = [
    {
      path: "conversation.md",
      mime: "text/markdown;charset=utf-8",
      content: markdownContent
    },
    {
      path: "manifest.json",
      mime: "application/json;charset=utf-8",
      content: JSON.stringify(manifestFor(selected, allAssets), null, 2)
    },
    ...extraFiles
  ];

  for (const asset of assets.items) {
    if (!asset.localPath || asset.content == null) continue;
    files.push({
      path: asset.localPath,
      mime: asset.mime,
      content: asset.content
    });
  }

  return { entry: "conversation.md", files };
}

export function createPlainMarkdownFilesBundle(
  document: ConversationDocument,
  selectedIds: string[],
  preSplitResults?: Record<string, MdxSplitResult | null>,
  options: Omit<BundleExportOptions, "splitMode"> = {}
): ExportBundle {
  const selected = prepareSelectedDocument(document, selectedIds, options.exclusions);
  const descriptors = buildPerMessageFileDescriptors(
    selected.messages,
    "md",
    options.perMessageNaming || "index-title",
    preSplitResults
  );
  const files: ExportBundle["files"] = [];
  const includeIndex = options.includeIndex !== false;

  if (includeIndex) {
    files.push({
      path: "index.md",
      mime: "text/markdown;charset=utf-8",
      content: buildMarkdownIndex(selected.title, descriptors)
    });
  }

  selected.messages.forEach((message, index) => {
    const desc = descriptors[index]!;
    const hasDil = message.interactive?.kind === "dil" && Boolean(message.interactive.code);
    let content = hasDil
      ? renderObsidianMarkdown([message], new Map(), [], [], preSplitResults, false)
      : renderMarkdown([message]);
    if (content && !content.endsWith("\n")) content += "\n";
    files.push({
      path: desc.path,
      mime: "text/markdown;charset=utf-8",
      content
    });
  });

  return {
    entry: includeIndex ? "index.md" : (descriptors[0]?.path || "index.md"),
    files
  };
}

export function renderSingleMarkdownWithSplits(
  document: ConversationDocument,
  selectedIds: string[],
  preSplitResults?: Record<string, MdxSplitResult | null>,
  exclusions?: MessageExclusions
): string {
  const selected = prepareSelectedDocument(document, selectedIds, exclusions);
  const assets = collectAssets(selected);
  const hasDil = selected.messages.some((m) => m.interactive?.kind === "dil" && Boolean(m.interactive.code));
  if (!hasDil) return renderMarkdown(selected.messages, assets.paths);
  return renderObsidianMarkdown(selected.messages, assets.paths, [], [], preSplitResults, false);
}

function renderObsidianMarkdown(
  messages: Message[],
  assetPaths: Map<string, string>,
  extraFiles: ExportBundle["files"],
  extraAssets: ExportAsset[],
  preSplitResults?: Record<string, MdxSplitResult | null>,
  extractSvgFiles = true,
  assetPrefix = "./"
): string {
  const isMultiTurn = messages.length > 1;
  const sections = messages.map((message) => {
    if (message.interactive?.kind === "dil" && message.interactive.code) {
      const split = preSplitResults && message.id in preSplitResults
        ? resolveSplitWithPrefix(preSplitResults[message.id], assetPrefix)
        : splitDilToMarkdown(message.id, message.interactive, { extractSvgFiles, assetPrefix });
      if (split && split.markdown.trim()) {
        if (extractSvgFiles) {
          for (const svg of split.svgAssets) {
            extraFiles.push({ path: svg.path, mime: "image/svg+xml", content: svg.markup });
            extraAssets.push({
              id: svg.path.replace(/^assets\/svg\//, "").replace(/\.svg$/, ""),
              kind: "svg",
              mime: "image/svg+xml",
              localPath: svg.path,
              status: "embedded"
            });
          }
        }
        return split.markdown;
      }
    }

    const rendered = renderMarkdown([message], assetPaths).replace(/^## (?:user|assistant|system|未知角色)\n\n/, "");
    if (!rendered.trim()) return "";
    if (isMultiTurn && message.role === "user") {
      return rendered.split("\n").map((line, index) => (index === 0 ? `> **你：** ${line}` : `> ${line}`)).join("\n");
    }
    return rendered;
  }).filter(Boolean);

  return `${sections.join("\n\n---\n\n")}\n`;
}

function stripBinaryAssets(document: ConversationDocument, assets: ExportAsset[]): ConversationDocument {
  return {
    ...document,
    assets: assets.map(({ content: _content, ...asset }) => asset)
  };
}

function buildHtmlIndexPage(
  title: string,
  descriptors: PerMessageFileDescriptor[]
): string {
  const safeTitle = escapeHtml(title || "ChatGPT 对话导出");
  const groupByChapter = hasMultipleChapters(descriptors);
  let lastChapter: string | undefined;
  const cards = descriptors.map((item, index) => {
    const roleText = escapeHtml(roleDisplayName(item.role));
    const roleClass = item.role === "assistant" ? "is-assistant" : "is-user";
    const safeItemTitle = escapeHtml(item.title);
    const safeExcerpt = item.excerpt && item.excerpt !== item.title
      ? `<p class="index-card-excerpt">${escapeHtml(item.excerpt)}</p>`
      : "";
    const chapterHeading = groupByChapter && item.chapterTitle && item.chapterTitle !== lastChapter
      ? (lastChapter = item.chapterTitle, `<h2 class="index-chapter-heading">${escapeHtml(item.chapterTitle)}</h2>`)
      : "";
    return [
      chapterHeading,
      `<a class="index-card" href="./${encodeRelHref(item.path)}">`,
      `  <div class="index-card-meta">`,
      `    <span class="index-card-num">#${index + 1}</span>`,
      `    <span class="index-card-role ${roleClass}">${roleText}</span>`,
      `  </div>`,
      `  <h2 class="index-card-title">${safeItemTitle}</h2>`,
      safeExcerpt ? `  ${safeExcerpt}` : "",
      `</a>`
    ].filter(Boolean).join("\n");
  }).join("\n");

  const indexCss = `
.index-list { display: flex; flex-direction: column; gap: 12px; }
.index-chapter-heading { margin: 18px 0 4px; font-size: 16px; font-weight: 700; color: var(--dil-title); padding-bottom: 6px; border-bottom: 1px solid var(--dil-border); }
.index-chapter-heading:first-child { margin-top: 4px; }
.index-card { display: block; padding: 14px 16px; border-radius: 14px; border: 1px solid var(--dil-border); background: var(--dil-card-bg); text-decoration: none; color: inherit; transition: border-color 0.15s ease, transform 0.15s ease; }
.index-card:hover { border-color: var(--dil-title); transform: translateY(-1px); }
.index-card-meta { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; font-size: 12px; }
.index-card-num { font-family: ui-monospace, monospace; color: var(--dil-muted); }
.index-card-role { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; background: var(--dil-surface-3); color: var(--dil-muted); }
.index-card-role.is-assistant { background: var(--dil-primary-bg); color: var(--dil-bg); }
.index-card-title { margin: 0; font-size: 15px; font-weight: 600; line-height: 1.4; color: var(--dil-title); }
.index-card-excerpt { margin: 6px 0 0; font-size: 13px; line-height: 1.55; color: var(--dil-muted); }
`;

  return [
    "<!doctype html>",
    '<html lang="zh-CN">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="color-scheme" content="light dark">',
    `<title>${safeTitle}</title>`,
    `<style>${DIL_RUNTIME_CSS}\n${EXPORT_PAGE_CSS}\n${indexCss}</style>`,
    "</head>",
    "<body>",
    '<main class="export-page">',
    '  <header class="export-header">',
    `    <h1>${safeTitle}</h1>`,
    `    <p class="export-meta">共 ${descriptors.length} 条消息 · 每条消息独立离线页面</p>`,
    "  </header>",
    `  <section class="index-list">\n${cards}\n  </section>`,
    "</main>",
    "</body>",
    "</html>"
  ].join("\n");
}

function buildStandaloneMessageHtmlPage(
  doc: ConversationDocument,
  runtimeHref: string
): string {
  const title = escapeHtml(doc.title || "ChatGPT 对话导出");
  const safeJson = JSON.stringify(doc).replace(/</g, "\\u003c");
  return [
    "<!doctype html>",
    '<html lang="zh-CN">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="color-scheme" content="light dark">',
    `<title>${title}</title>`,
    `<style>${DIL_RUNTIME_CSS}\n${EXPORT_PAGE_CSS}</style>`,
    "</head>",
    "<body>",
    '<div id="app"></div>',
    '<noscript><main class="export-page"><p>请启用 JavaScript 以查看完整内容。</p></main></noscript>',
    `<script id="refolio-data" type="application/json">${safeJson}</script>`,
    `<script src="${runtimeHref}"></script>`,
    "</body>",
    "</html>"
  ].join("\n");
}

export function createHtmlBundle(
  document: ConversationDocument,
  selectedIds: string[],
  options: BundleExportOptions = {}
): ExportBundle {
  const selected = prepareSelectedDocument(document, selectedIds, options.exclusions);
  const assets = collectAssets(selected);

  if (options.splitMode === "per-message") {
    const descriptors = buildPerMessageFileDescriptors(
      selected.messages,
      "html",
      options.perMessageNaming || "index-title"
    );
    const includeIndex = options.includeIndex !== false;
    const files: ExportBundle["files"] = [];

    if (includeIndex) {
      files.push({
        path: "index.html",
        mime: "text/html;charset=utf-8",
        content: buildHtmlIndexPage(selected.title, descriptors)
      });
    }

    selected.messages.forEach((rawMessage, index) => {
      const desc = descriptors[index]!;
      const prev = index > 0 ? descriptors[index - 1] : undefined;
      const next = index < descriptors.length - 1 ? descriptors[index + 1] : undefined;
      const message = prefixMessageAssets(rawMessage, "../");
      const navigation: ExportPageNavigation = {
        ...(includeIndex ? { indexHref: "../index.html", indexLabel: "返回目录" } : {}),
        ...(prev ? { prevHref: `./${encodeRelHref(prev.filename)}`, prevLabel: prev.title } : {}),
        ...(next ? { nextHref: `./${encodeRelHref(next.filename)}`, nextLabel: next.title } : {}),
        positionLabel: `${index + 1} / ${descriptors.length}`
      };
      const singleDoc: ConversationDocument = stripBinaryAssets({
        ...selected,
        title: desc.title || selected.title,
        messages: [message],
        metadata: {
          ...selected.metadata,
          messageCount: 1
        },
        navigation
      }, assets.items);

      files.push({
        path: desc.path,
        mime: "text/html;charset=utf-8",
        content: buildStandaloneMessageHtmlPage(singleDoc, "../runtime.js")
      });
    });

    files.push(
      {
        path: "runtime.js",
        mime: "application/javascript;charset=utf-8",
        content: INTERACTIVE_HTML_RUNTIME_JS
      },
      {
        path: "manifest.json",
        mime: "application/json;charset=utf-8",
        content: JSON.stringify(manifestFor(selected, assets.items, "per-message", descriptors), null, 2)
      }
    );

    for (const asset of assets.items) {
      if (!asset.localPath || asset.content == null) continue;
      files.push({
        path: asset.localPath,
        mime: asset.mime,
        content: asset.content
      });
    }

    return {
      entry: includeIndex ? "index.html" : (descriptors[0]?.path || "index.html"),
      files
    };
  }

  const serializableDoc = stripBinaryAssets(selected, assets.items);
  const title = escapeHtml(selected.title || "ChatGPT 对话导出");
  const dataJs = `window.__REFOLIO_DATA__ = ${JSON.stringify(serializableDoc)};\n`;
  const indexHtml = [
    "<!doctype html>",
    '<html lang="zh-CN">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="color-scheme" content="light dark">',
    `<title>${title}</title>`,
    `<style>${DIL_RUNTIME_CSS}\n${EXPORT_PAGE_CSS}</style>`,
    "</head>",
    "<body>",
    '<div id="app"></div>',
    '<noscript><main class="export-page"><p>请启用 JavaScript 以查看完整内容。</p></main></noscript>',
    '<script src="./data.js"></script>',
    '<script src="./runtime.js"></script>',
    "</body>",
    "</html>"
  ].join("\n");

  const files: ExportBundle["files"] = [
    {
      path: "index.html",
      mime: "text/html;charset=utf-8",
      content: indexHtml
    },
    {
      path: "data.js",
      mime: "application/javascript;charset=utf-8",
      content: dataJs
    },
    {
      path: "runtime.js",
      mime: "application/javascript;charset=utf-8",
      content: INTERACTIVE_HTML_RUNTIME_JS
    },
    {
      path: "manifest.json",
      mime: "application/json;charset=utf-8",
      content: JSON.stringify(manifestFor(selected, assets.items), null, 2)
    }
  ];

  for (const asset of assets.items) {
    if (!asset.localPath || asset.content == null) continue;
    files.push({
      path: asset.localPath,
      mime: asset.mime,
      content: asset.content
    });
  }

  return { entry: "index.html", files };
}

export function createMdxBundle(
  document: ConversationDocument,
  selectedIds: string[],
  preSplitResults?: Record<string, MdxSplitResult | null>,
  options: BundleExportOptions = {}
): ExportBundle {
  const selected = prepareSelectedDocument(document, selectedIds, options.exclusions);
  const assets = collectAssets(selected);
  const extraFiles: ExportBundle["files"] = [];
  const extraAssets: ExportAsset[] = [];

  if (options.splitMode === "per-message") {
    const descriptors = buildPerMessageFileDescriptors(
      selected.messages,
      "mdx",
      options.perMessageNaming || "index-title",
      preSplitResults
    );
    const mdxMessageFiles: ExportBundle["files"] = [];
    let widgetIndexRef = { next: 1 };

    selected.messages.forEach((rawMessage, index) => {
      const desc = descriptors[index]!;
      const message = prefixMessageAssets(rawMessage, "../");
      const mdxContent = renderIdiomaticMdx(
        [message],
        assets.items,
        extraFiles,
        extraAssets,
        preSplitResults,
        "../",
        widgetIndexRef
      );
      mdxMessageFiles.push({
        path: desc.path,
        mime: "text/mdx;charset=utf-8",
        content: mdxContent
      });
    });

    const allAssets = [...assets.items, ...extraAssets];
    const serializableDoc = stripBinaryAssets(selected, allAssets);
    const includeIndex = options.includeIndex !== false;
    const readmeLines = [
      "# ChatGPT 对话 MDX 资源包（分消息独立文件）",
      "",
      "每条消息已拆分为 `messages/` 下的独立 `.mdx` 文件，共用根目录 `runtime/components.js` 与 `assets/` 资源。",
      "",
      "## 直接预览方式",
      "- **VS Code**：安装 `MDX Preview` 插件并打开此文件夹（确认信任工作区 / Trusted Mode），直接预览 `messages/` 下任意 `.mdx` 文件即可，无需 `npm install`。",
      "- **ChatGPT Export Studio**：直接将导出的 `.zip` 拖入 Studio 页面即可预览、合并多会话或再编辑。"
    ];
    if (includeIndex) {
      readmeLines.push("", "## 消息索引", "");
      const groupByChapter = hasMultipleChapters(descriptors);
      let lastChapter: string | undefined;
      descriptors.forEach((item, index) => {
        if (groupByChapter && item.chapterTitle && item.chapterTitle !== lastChapter) {
          if (lastChapter !== undefined) readmeLines.push("");
          readmeLines.push(`### ${item.chapterTitle}`, "");
          lastChapter = item.chapterTitle;
        }
        readmeLines.push(`- [${index + 1}. [${roleDisplayName(item.role)}] ${item.title}](./${encodeRelHref(item.path)})`);
      });
    }

    const files: ExportBundle["files"] = [
      ...mdxMessageFiles,
      {
        path: "conversation-data.json",
        mime: "application/json;charset=utf-8",
        content: JSON.stringify(serializableDoc, null, 2)
      },
      {
        path: "manifest.json",
        mime: "application/json;charset=utf-8",
        content: JSON.stringify(manifestFor(selected, allAssets, "per-message", descriptors), null, 2)
      },
      {
        path: "README.md",
        mime: "text/markdown;charset=utf-8",
        content: `${readmeLines.join("\n")}\n`
      },
      {
        path: "runtime/components.js",
        mime: "application/javascript;charset=utf-8",
        content: MDX_RUNTIME_COMPONENTS_JS
      },
      {
        path: "jsconfig.json",
        mime: "application/json;charset=utf-8",
        content: JSON.stringify({
          compilerOptions: {
            baseUrl: ".",
            moduleResolution: "node",
            jsx: "react"
          }
        }, null, 2)
      },
      {
        path: "package.json",
        mime: "application/json;charset=utf-8",
        content: JSON.stringify({
          private: true,
          type: "module",
          dependencies: {
            "@mdx-js/react": "^3.1.0",
            "react": "^19.0.0",
            "remark-gfm": "^4.0.0"
          }
        }, null, 2)
      },
      ...extraFiles
    ];

    for (const asset of assets.items) {
      if (!asset.localPath || asset.content == null) continue;
      files.push({
        path: asset.localPath,
        mime: asset.mime,
        content: asset.content
      });
    }

    return { entry: descriptors[0]?.path || "README.md", files };
  }

  const mdxOutput = renderIdiomaticMdx(selected.messages, assets.items, extraFiles, extraAssets, preSplitResults);
  const allAssets = [...assets.items, ...extraAssets];
  const serializableDoc = stripBinaryAssets(selected, allAssets);

  const files: ExportBundle["files"] = [
    {
      path: "conversation.mdx",
      mime: "text/mdx;charset=utf-8",
      content: mdxOutput
    },
    {
      path: "conversation-data.json",
      mime: "application/json;charset=utf-8",
      content: JSON.stringify(serializableDoc, null, 2)
    },
    {
      path: "manifest.json",
      mime: "application/json;charset=utf-8",
      content: JSON.stringify(manifestFor(selected, allAssets), null, 2)
    },
    {
      path: "README.md",
      mime: "text/markdown;charset=utf-8",
      content: [
        "# ChatGPT 对话 MDX 资源包",
        "",
        "`conversation.mdx` 以原生 Markdown 为主，仅在需要图集、引用或交互实验处嵌入标准 React 组件。",
        "",
        "## 直接预览方式",
        "- **VS Code**：安装 `MDX Preview` 插件并打开此文件夹（确认信任工作区 / Trusted Mode），直接预览 `conversation.mdx` 即可渲染图集与交互组件，无需 `npm install`。",
        "- **ChatGPT Export Studio**：直接将导出的 `.zip` 拖入 Studio 页面即可预览、合并多会话或再编辑。",
        "- **Obsidian**：Obsidian 原生不支持 `.mdx`，如需导入 Obsidian 笔记库，建议使用插件的「Markdown 资源包」导出格式。"
      ].join("\n") + "\n"
    },
    {
      path: "runtime/components.js",
      mime: "application/javascript;charset=utf-8",
      content: MDX_RUNTIME_COMPONENTS_JS
    },
    {
      path: "jsconfig.json",
      mime: "application/json;charset=utf-8",
      content: JSON.stringify({
        compilerOptions: {
          baseUrl: ".",
          moduleResolution: "node",
          jsx: "react"
        }
      }, null, 2)
    },
    {
      path: "package.json",
      mime: "application/json;charset=utf-8",
      content: JSON.stringify({
        private: true,
        type: "module",
        dependencies: {
          "@mdx-js/react": "^3.1.0",
          "react": "^19.0.0",
          "remark-gfm": "^4.0.0"
        }
      }, null, 2)
    },
    ...extraFiles
  ];

  for (const asset of assets.items) {
    if (!asset.localPath || asset.content == null) continue;
    files.push({
      path: asset.localPath,
      mime: asset.mime,
      content: asset.content
    });
  }

  return { entry: "conversation.mdx", files };
}

function manifestFor(
  document: ConversationDocument,
  assets: ExportAsset[],
  mode: ExportSplitMode = "single",
  messageFiles?: PerMessageFileDescriptor[]
) {
  return {
    version: 1,
    mode,
    id: document.id,
    title: document.title,
    sourceUrl: document.sourceUrl,
    source: document.source,
    messageIds: document.messages.map((message) => message.id),
    ...(messageFiles ? {
      messageFiles: messageFiles.map(({ messageId, role, title, path }) => ({
        messageId,
        role,
        title,
        path
      }))
    } : {}),
    assets: assets.map(({ content: _content, ...asset }) => asset)
  };
}

function escapeMdxProse(value: string): string {
  return value.replace(/([{}<>])/g, "\\$1");
}

function escapeMarkdownForMdx(value: string, onFormula?: () => void): string {
  const normalized = value.replace(/\r\n/g, "\n");
  const segments = normalized.split(/(```[\s\S]*?```)/g);

  return segments.map((segment, index) => {
    if (index % 2 === 1) return segment;

    const placeholders: string[] = [];
    const stash = (mdx: string) => {
      const token = `\u0000MDX${placeholders.length}\u0000`;
      placeholders.push(mdx);
      return token;
    };

    let working = segment.replace(/`[^`\n]+`/g, (codeSpan) => stash(codeSpan));

    if (onFormula) {
      working = working.replace(/\\\[([\s\S]+?)\\\]/g, (_match, expr: string) => {
        onFormula();
        return stash(`\n\n<Formula value={${JSON.stringify(expr.trim())}} display="block" />\n\n`);
      });
      working = working.replace(/\$\$([\s\S]+?)\$\$/g, (_match, expr: string) => {
        onFormula();
        return stash(`\n\n<Formula value={${JSON.stringify(expr.trim())}} display="block" />\n\n`);
      });
      working = working.replace(/\\\(([\s\S]+?)\\\)/g, (_match, expr: string) => {
        onFormula();
        return stash(`<Formula value={${JSON.stringify(expr.trim())}} display="inline" />`);
      });
    }

    working = working.replace(/([{}<>])/g, "\\$1");
    return working
      .replace(/\u0000MDX(\d+)\u0000/g, (_m, idx) => placeholders[Number(idx)] || "")
      .replace(/\n{3,}/g, "\n\n");
  }).join("");
}

function toRelPath(path: string, prefix = "./"): string {
  return prefixAssetPath(path, prefix);
}

function renderIdiomaticMdx(
  messages: Message[],
  assets: ExportAsset[],
  extraFiles: ExportBundle["files"],
  extraAssets: ExportAsset[],
  preSplitResults?: Record<string, MdxSplitResult | null>,
  relPrefix = "./",
  widgetIndexRef: { next: number } = { next: 1 }
): string {
  const assetPaths = new Map(assets.flatMap((asset) => {
    const rawPath = asset.localPath || asset.sourceUrl || "";
    const path = rawPath ? prefixAssetPath(rawPath, relPrefix) : "";
    return path ? [[asset.id, path], [asset.sourceUrl || asset.id, path], [typeof asset.content === "string" ? asset.content : "", path]] : [];
  }));

  const usedComponents = new Set<string>();
  const widgetImports: Array<{ varName: string; path: string }> = [];
  const isMultiTurn = messages.length > 1;

  const sections = messages.map((message) => {
    if (message.interactive?.kind === "dil" && message.interactive.code) {
      const split = preSplitResults && message.id in preSplitResults
        ? resolveSplitWithPrefix(preSplitResults[message.id], relPrefix)
        : splitDilToIdiomaticMdx(message.id, message.interactive, {
          target: "mdx",
          widgetStartIndex: widgetIndexRef.next,
          assetPrefix: relPrefix
        });
      if (split && split.markdown.trim()) {
        for (const comp of split.usedComponents) usedComponents.add(comp);
        for (const svg of split.svgAssets) {
          extraFiles.push({ path: svg.path, mime: "image/svg+xml", content: svg.markup });
          extraAssets.push({
            id: svg.path.replace(/^assets\/svg\//, "").replace(/\.svg$/, ""),
            kind: "svg",
            mime: "image/svg+xml",
            localPath: svg.path,
            status: "embedded"
          });
        }
        let sectionMd = split.markdown;
        for (const widget of split.widgetAssets) {
          const finalVar = `widget${widgetIndexRef.next++}`;
          if (widget.varName && widget.varName !== finalVar) {
            sectionMd = sectionMd.split(`data={${widget.varName}}`).join(`data={${finalVar}}`);
          }
          extraFiles.push({
            path: widget.path,
            mime: "application/javascript;charset=utf-8",
            content: `export default ${JSON.stringify(widget.data, null, 2)};\n`
          });
          widgetImports.push({ varName: finalVar, path: widget.path });
        }
        return sectionMd;
      }

      // Fallback when DIL code cannot be split into top-level blocks
      const safeId = message.id.replace(/[^a-zA-Z0-9_-]/g, "_");
      const widgetPath = `assets/widgets/${safeId}.js`;
      const varName = `widget${widgetIndexRef.next++}`;
      const normalizedFallbackWidget = prefixInteractiveAssets(message.interactive, relPrefix) || message.interactive;
      extraFiles.push({
        path: widgetPath,
        mime: "application/javascript;charset=utf-8",
        content: `export default ${JSON.stringify(normalizedFallbackWidget, null, 2)};\n`
      });
      widgetImports.push({ varName, path: widgetPath });
      usedComponents.add("InteractiveWidget");
      const fallback = replaceMarkdownSvgAssets(
        message.interactive.fallbackMarkdown || message.blocks.find((block) => block.type === "markdown")?.value || "",
        assetPaths
      );
      return `<InteractiveWidget id={${JSON.stringify(message.id)}} data={${varName}} fallbackMarkdown={${JSON.stringify(fallback)}} />`;
    }

    const blocks = message.blocks.map((block) => {
      switch (block.type) {
        case "text":
          return escapeMdxProse(block.value);
        case "markdown":
          return escapeMarkdownForMdx(replaceMarkdownSvgAssets(block.value, assetPaths), () => usedComponents.add("Formula"));
        case "table": {
          const header = block.headers.length ? block.headers : (block.rows[0] || []).map(() => "");
          const rows = block.headers.length ? block.rows : block.rows.slice(1);
          const cell = (v: string) => escapeMdxProse(v).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
          return [
            `| ${header.map(cell).join(" | ")} |`,
            `| ${header.map(() => "---").join(" | ")} |`,
            ...rows.map((row) => `| ${header.map((_, idx) => cell(row[idx] || "")).join(" | ")} |`)
          ].join("\n");
        }
        case "formula":
          usedComponents.add("Formula");
          return `<Formula value={${JSON.stringify(block.value)}} display=${JSON.stringify(block.display)} />`;
        case "mathml":
          usedComponents.add("Formula");
          return `<Formula value={${JSON.stringify(block.markup)}} display=${JSON.stringify(block.display)} />`;
        case "svg": {
          const path = assetPaths.get(block.markup);
          if (path) return `![SVG 图形](${toRelPath(path, relPrefix)})`;
          usedComponents.add("SvgBlock");
          return `<SvgBlock markup={${JSON.stringify(block.markup)}} />`;
        }
        case "image": {
          const src = assetPaths.get(block.src) || block.src;
          const alt = (block.alt || "").replace(/[\[\]\r\n]/g, " ");
          return `![${alt}](${toRelPath(src, relPrefix)})`;
        }
        case "image-gallery": {
          const imgs = block.images.map((img, idx) => ({
            src: toRelPath(assetPaths.get(img.src) || img.src, relPrefix),
            title: img.alt || `图片 ${idx + 1}`,
            ...(img.sourceUrl ? { sourceUrl: img.sourceUrl } : {})
          }));
          if (!imgs.length) return "";
          usedComponents.add("ImageGallery");
          return `<ImageGallery layout={${JSON.stringify(block.layout || "bento")}} images={${JSON.stringify(imgs)}} />`;
        }
        case "link": {
          const label = (block.label || block.href).replace(/[\[\]\r\n]/g, " ");
          return /^https?:\/\//i.test(block.href) ? `[${label}](${block.href})` : escapeMdxProse(label);
        }
        case "unknown":
          usedComponents.add("UnknownBlock");
          return `<UnknownBlock component={${JSON.stringify(block.component)}} fallback={${JSON.stringify(block.fallback)}} />`;
      }
    }).filter(Boolean).join("\n\n");

    if (!blocks) return "";
    if (isMultiTurn && message.role === "user") {
      return blocks.split("\n").map((line, index) => (index === 0 ? `> **你：** ${line}` : `> ${line}`)).join("\n");
    }
    return blocks;
  }).filter(Boolean);

  const body = sections.join("\n\n---\n\n");
  const headerLines: string[] = [];
  if (usedComponents.size) {
    headerLines.push(`import { ${Array.from(usedComponents).join(", ")} } from "${relPrefix}runtime/components.js";`);
  }
  for (const w of widgetImports) {
    headerLines.push(`import ${w.varName} from "${relPrefix}${w.path}";`);
  }
  if (!headerLines.length) return `${body}\n`;
  return `${headerLines.join("\n")}\n\n${body}\n`;
}

function collectAssets(document: ConversationDocument): {
  items: ExportAsset[];
  paths: Map<string, string>;
} {
  const items = [...document.assets];
  const paths = new Map<string, string>();
  for (const existing of items) {
    const path = existing.localPath || existing.sourceUrl || "";
    if (!path) continue;
    paths.set(existing.id, path);
    if (existing.localPath) paths.set(existing.localPath, path);
    if (existing.sourceUrl) paths.set(existing.sourceUrl, path);
  }
  const add = (asset: ExportAsset, keys: string[]) => {
    items.push(asset);
    const path = asset.localPath || asset.sourceUrl || "";
    for (const key of keys) if (path) paths.set(key, path);
  };

  for (const message of document.messages) {
    for (const block of message.blocks) {
      if (block.type === "svg" && !paths.has(block.markup)) {
        const asset = createEmbeddedAsset("svg", "image/svg+xml", block.markup, message.id, items.length);
        add(asset, [block.markup, asset.id]);
      }
      if (block.type === "image" && !paths.has(block.src)) {
        const asset = createExternalAsset(block.src, message.id, items.length);
        add(asset, [block.src, asset.id]);
      }
      if (block.type === "image-gallery") {
        for (const img of block.images) {
          if (img.src && !paths.has(img.src)) {
            const asset = createExternalAsset(img.src, message.id, items.length);
            add(asset, [img.src, asset.id]);
          }
        }
      }
      if (block.type === "markdown") {
        for (const markup of markdownSvgMarkup(block.value)) {
          if (paths.has(markup)) continue;
          const asset = createEmbeddedAsset("svg", "image/svg+xml", markup, message.id, items.length);
          add(asset, [markup, asset.id]);
        }
      }
    }
  }
  return { items, paths };
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function markdownSvgMarkup(value: string): string[] {
  return [...value.matchAll(/```svg\s*\n([\s\S]*?)\n```/gi)]
    .map((match) => match[1]!.trim())
    .filter(Boolean);
}

function createEmbeddedAsset(
  kind: ExportAsset["kind"],
  mime: string,
  content: string,
  messageId: string,
  index: number
): ExportAsset {
  const id = `${kind}-${messageId}-${index}`;
  return {
    id,
    kind,
    mime,
    localPath: `assets/${kind}/${id}.${kind === "svg" ? "svg" : "bin"}`,
    content,
    status: "embedded"
  };
}

function createExternalAsset(sourceUrl: string, messageId: string, index: number): ExportAsset {
  const id = `image-${messageId}-${index}`;
  return {
    id,
    kind: "image",
    mime: "application/octet-stream",
    sourceUrl,
    status: "external"
  };
}
