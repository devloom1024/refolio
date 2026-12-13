import type { Root } from "mdast";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkMdx from "remark-mdx";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import {
  resolveProjectWidgetPath,
  resolveWorkspaceAssetPath,
  type WorkspacePageFrontmatter
} from "./workspace-schema";

export const BUILTIN_MDX_COMPONENTS = new Set([
  "Callout",
  "ImageGallery",
  "Image",
  "DilWidget",
  "Figure"
]);

export type BuiltinMdxComponentName =
  | "Callout"
  | "ImageGallery"
  | "Image"
  | "DilWidget"
  | "Figure";

export type MdxHeading = {
  id: string;
  level: 2 | 3;
  text: string;
};

export type MdxUnknownComponentDiagnostic = {
  name: string;
  line?: number;
};

export type MdxUnsafeNodeDiagnostic = {
  kind: "esm" | "expression" | "jsx-expression-attr";
  line?: number;
};

export type MdxSyntaxErrorInfo = {
  message: string;
  line?: number;
  column?: number;
};

export type SplitFrontmatterResult = {
  hasFrontmatter: boolean;
  frontmatterRaw: string | null;
  body: string;
  eol: "\n" | "\r\n";
  hasBom: boolean;
};

export type ParsedMdxPage = {
  frontmatter: WorkspacePageFrontmatter;
  title: string;
  slug: string;
  body: string;
  ast: Root;
  headings: MdxHeading[];
  assetPaths: string[];
  widgetPaths: string[];
  plainText: string;
  wordCount: number;
  readingMinutes: number;
  hasInteractive: boolean;
  unknownComponents: MdxUnknownComponentDiagnostic[];
  unsafeNodes: MdxUnsafeNodeDiagnostic[];
  mdxSyntaxError?: MdxSyntaxErrorInfo;
};

type GenericAstNode = {
  type: string;
  value?: unknown;
  depth?: number;
  url?: string;
  alt?: string;
  name?: string | null;
  attributes?: Array<{
    type: string;
    name?: string;
    value?: unknown;
  }>;
  children?: GenericAstNode[];
  position?: {
    start?: { line?: number; column?: number };
  };
};

const KNOWN_FRONTMATTER_KEYS = new Set([
  "title",
  "summary",
  "draft",
  "slug",
  "tags",
  "sources",
  "createdAt",
  "updatedAt"
]);

const mdxProcessor = unified()
  .use(remarkParse)
  .use(remarkFrontmatter, ["yaml"])
  .use(remarkGfm)
  .use(remarkMath)
  .use(remarkMdx);

const fallbackMarkdownProcessor = unified()
  .use(remarkParse)
  .use(remarkFrontmatter, ["yaml"])
  .use(remarkGfm)
  .use(remarkMath);

/**
 * Splits leading YAML frontmatter (`--- ... ---`) while keeping `body` byte-for-byte untouched.
 */
export function splitMdxFrontmatter(raw: string): SplitFrontmatterResult {
  const hasBom = raw.startsWith("\uFEFF");
  const content = hasBom ? raw.slice(1) : raw;
  const eol: "\n" | "\r\n" = content.includes("\r\n") ? "\r\n" : "\n";

  const match = /^---[ \t]*\r?\n([\s\S]*?)(?:\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(content);
  if (!match) {
    // Handle empty frontmatter block: `---\n---\n`
    const emptyMatch = /^---[ \t]*\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(content);
    if (emptyMatch) {
      return {
        hasFrontmatter: true,
        frontmatterRaw: "",
        body: content.slice(emptyMatch[0].length),
        eol,
        hasBom
      };
    }
    return {
      hasFrontmatter: false,
      frontmatterRaw: null,
      body: content,
      eol,
      hasBom
    };
  }

  return {
    hasFrontmatter: true,
    frontmatterRaw: match[1] ?? "",
    body: content.slice(match[0].length),
    eol,
    hasBom
  };
}

function asTrimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function asDateOrString(value: unknown): string | undefined {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  return asTrimmedString(value);
}

function asStringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function parseMdxFrontmatter(rawYaml: string): WorkspacePageFrontmatter {
  if (!rawYaml.trim()) return {};
  let parsed: unknown;
  try {
    parsed = parseYaml(rawYaml);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {};
  }
  const rec = parsed as Record<string, unknown>;
  const title = asTrimmedString(rec.title);
  const summary = asTrimmedString(rec.summary);
  const draft = typeof rec.draft === "boolean" ? rec.draft : undefined;
  const slug = asTrimmedString(rec.slug);
  const tags = asStringList(rec.tags);
  const sources = asStringList(rec.sources);
  const createdAt = asDateOrString(rec.createdAt);
  const updatedAt = asDateOrString(rec.updatedAt);

  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rec)) {
    if (KNOWN_FRONTMATTER_KEYS.has(key)) continue;
    extra[key] = value;
  }

  return {
    ...(title !== undefined ? { title } : {}),
    ...(summary !== undefined ? { summary } : {}),
    ...(draft !== undefined ? { draft } : {}),
    ...(slug !== undefined ? { slug } : {}),
    ...(tags && tags.length > 0 ? { tags } : {}),
    ...(sources && sources.length > 0 ? { sources } : {}),
    ...(createdAt !== undefined ? { createdAt } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
    ...(Object.keys(extra).length > 0 ? { extra } : {})
  };
}

export function serializeMdxFrontmatter(
  fm: WorkspacePageFrontmatter,
  eol: "\n" | "\r\n" = "\n"
): string {
  const ordered: Record<string, unknown> = {};
  if (fm.title !== undefined && fm.title.trim()) ordered.title = fm.title.trim();
  if (fm.summary !== undefined && fm.summary.trim()) ordered.summary = fm.summary.trim();
  if (fm.draft !== undefined) ordered.draft = Boolean(fm.draft);
  if (fm.slug !== undefined && fm.slug.trim()) ordered.slug = fm.slug.trim();
  if (fm.tags && fm.tags.length > 0) {
    ordered.tags = Array.from(new Set(fm.tags.map((t) => t.trim()).filter(Boolean)));
  }
  if (fm.sources && fm.sources.length > 0) {
    ordered.sources = Array.from(new Set(fm.sources.map((s) => s.trim()).filter(Boolean)));
  }
  if (fm.createdAt !== undefined && fm.createdAt.trim()) ordered.createdAt = fm.createdAt.trim();
  if (fm.updatedAt !== undefined && fm.updatedAt.trim()) ordered.updatedAt = fm.updatedAt.trim();

  if (fm.extra) {
    for (const [key, value] of Object.entries(fm.extra)) {
      if (KNOWN_FRONTMATTER_KEYS.has(key) || value === undefined) continue;
      ordered[key] = value;
    }
  }

  if (Object.keys(ordered).length === 0) {
    return "";
  }

  const yamlBody = stringifyYaml(ordered, {
    indent: 2,
    lineWidth: 0
  }).trimEnd();

  const normalized = eol === "\r\n" ? yamlBody.replace(/\r?\n/g, "\r\n") : yamlBody;
  return `---${eol}${normalized}${eol}---${eol}`;
}

/**
 * Non-destructively updates only the YAML frontmatter block of an MDX document.
 * Preserves unknown user frontmatter fields, line endings, and keeps the body byte-for-byte identical.
 */
export function updateMdxFrontmatter(
  rawMdx: string,
  patch: Partial<WorkspacePageFrontmatter>
): string {
  const split = splitMdxFrontmatter(rawMdx);
  const current = split.frontmatterRaw !== null ? parseMdxFrontmatter(split.frontmatterRaw) : {};

  const mergedExtra: Record<string, unknown> = { ...(current.extra || {}) };
  if (patch.extra) {
    for (const [key, value] of Object.entries(patch.extra)) {
      if (value === undefined) {
        delete mergedExtra[key];
      } else {
        mergedExtra[key] = value;
      }
    }
  }

  const next: WorkspacePageFrontmatter = {
    ...current,
    ...patch,
    ...(Object.keys(mergedExtra).length > 0 ? { extra: mergedExtra } : { extra: undefined })
  };

  // Explicit undefined in patch deletes known fields
  for (const key of KNOWN_FRONTMATTER_KEYS) {
    if (key in patch && (patch as Record<string, unknown>)[key] === undefined) {
      delete (next as Record<string, unknown>)[key];
    }
  }

  const serialized = serializeMdxFrontmatter(next, split.eol);
  const bom = split.hasBom ? "\uFEFF" : "";

  if (!serialized) {
    return `${bom}${split.body}`;
  }

  if (!split.hasFrontmatter && split.body.length > 0 && !split.body.startsWith("\n") && !split.body.startsWith("\r\n")) {
    return `${bom}${serialized}${split.eol}${split.body}`;
  }
  return `${bom}${serialized}${split.body}`;
}

export function getJsxAttributeString(
  node: { attributes?: Array<{ type: string; name?: string; value?: unknown }> },
  attrName: string
): string | undefined {
  if (!Array.isArray(node.attributes)) return undefined;
  for (const attr of node.attributes) {
    if (attr.type === "mdxJsxAttribute" && attr.name === attrName) {
      if (typeof attr.value === "string") {
        return attr.value;
      }
    }
  }
  return undefined;
}

function headingShortHash(seed: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).slice(0, 6);
}

function slugifyHeading(raw: string, used: Set<string>): string {
  const cleaned = (raw || "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[\\/:*?"<>|#%&?+@=^`~[\]{}().,;!！，。；：、]+/g, " ")
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9\u4e00-\u9fff_-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 64);

  const base = cleaned || `section-${headingShortHash(raw || "section")}`;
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

function extractNodeText(node: GenericAstNode): string {
  if (typeof node.value === "string") {
    if (node.type === "yaml" || node.type === "mdxjsEsm" || node.type === "mdxFlowExpression" || node.type === "mdxTextExpression") {
      return "";
    }
    return node.value;
  }
  if (!Array.isArray(node.children)) return "";
  return node.children.map((child) => extractNodeText(child)).join("");
}

function countWords(plainText: string): number {
  const cjk = (plainText.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const nonCjk = plainText
    .replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, " ")
    .trim();
  const latinWords = nonCjk ? nonCjk.split(/\s+/).filter(Boolean).length : 0;
  return cjk + latinWords;
}

/**
 * Parses a Workspace MDX page into AST + structured metadata, headings, asset/widget references,
 * plain text, and security diagnostics. Never executes JS expressions.
 * Gracefully falls back to standard Markdown parsing if MDX JSX syntax is mid-edit / invalid.
 */
export function parseMdxPage(
  rawMdx: string,
  options: { fileSlug?: string } = {}
): ParsedMdxPage {
  const split = splitMdxFrontmatter(rawMdx);
  const frontmatter = split.frontmatterRaw !== null ? parseMdxFrontmatter(split.frontmatterRaw) : {};

  let ast: Root;
  let mdxSyntaxError: MdxSyntaxErrorInfo | undefined;

  try {
    ast = mdxProcessor.parse(rawMdx) as Root;
  } catch (err) {
    const e = err as { message?: string; line?: number; column?: number; place?: { line?: number; column?: number } };
    mdxSyntaxError = {
      message: e?.message || "Invalid MDX syntax",
      line: e?.line ?? e?.place?.line,
      column: e?.column ?? e?.place?.column
    };
    ast = fallbackMarkdownProcessor.parse(rawMdx) as Root;
  }

  let firstH1: string | undefined;
  const headings: MdxHeading[] = [];
  const usedHeadingIds = new Set<string>();
  const assetPathSet = new Set<string>();
  const widgetPathSet = new Set<string>();
  const unknownComponents: MdxUnknownComponentDiagnostic[] = [];
  const unsafeNodes: MdxUnsafeNodeDiagnostic[] = [];
  const textParts: string[] = [];

  const recordAsset = (rawHref?: string) => {
    if (!rawHref) return;
    const resolved = resolveWorkspaceAssetPath(rawHref);
    if (resolved) assetPathSet.add(resolved);
  };

  const visit = (node: GenericAstNode) => {
    const line = node.position?.start?.line;

    switch (node.type) {
      case "yaml":
        return;
      case "mdxjsEsm":
        unsafeNodes.push({ kind: "esm", ...(line ? { line } : {}) });
        return;
      case "mdxFlowExpression":
      case "mdxTextExpression":
        unsafeNodes.push({ kind: "expression", ...(line ? { line } : {}) });
        return;
      case "heading": {
        const text = extractNodeText(node).trim();
        if (text) {
          if (node.depth === 1 && !firstH1) {
            firstH1 = text;
          } else if (node.depth === 2 || node.depth === 3) {
            headings.push({
              id: slugifyHeading(text, usedHeadingIds),
              level: node.depth,
              text
            });
          }
          textParts.push(text);
        }
        return;
      }
      case "image": {
        recordAsset(node.url);
        if (typeof node.alt === "string" && node.alt.trim()) {
          textParts.push(node.alt.trim());
        }
        return;
      }
      case "text":
      case "inlineCode":
      case "code":
      case "math":
      case "inlineMath": {
        if (typeof node.value === "string" && node.value.trim()) {
          textParts.push(node.value.trim());
        }
        return;
      }
      case "mdxJsxFlowElement":
      case "mdxJsxTextElement": {
        const name = node.name || "";
        if (Array.isArray(node.attributes)) {
          for (const attr of node.attributes) {
            if (
              attr.type === "mdxJsxExpressionAttribute"
              || (attr.value && typeof attr.value === "object" && (attr.value as { type?: string }).type === "mdxJsxAttributeValueExpression")
            ) {
              unsafeNodes.push({ kind: "jsx-expression-attr", ...(line ? { line } : {}) });
            }
          }
        }
        if (name && !BUILTIN_MDX_COMPONENTS.has(name)) {
          unknownComponents.push({ name, ...(line ? { line } : {}) });
        } else if (name === "Image" || name === "Figure") {
          recordAsset(getJsxAttributeString(node, "src"));
          const alt = getJsxAttributeString(node, "alt");
          const caption = getJsxAttributeString(node, "caption");
          if (alt?.trim()) textParts.push(alt.trim());
          if (caption?.trim()) textParts.push(caption.trim());
        } else if (name === "DilWidget") {
          const src = getJsxAttributeString(node, "src");
          const widgetPath = src ? resolveProjectWidgetPath(src) : null;
          if (widgetPath) widgetPathSet.add(widgetPath);
          const widgetTitle = getJsxAttributeString(node, "title");
          const caption = getJsxAttributeString(node, "caption");
          if (widgetTitle?.trim()) textParts.push(widgetTitle.trim());
          if (caption?.trim()) textParts.push(caption.trim());
        } else if (name === "Callout") {
          const calloutTitle = getJsxAttributeString(node, "title");
          if (calloutTitle?.trim()) textParts.push(calloutTitle.trim());
        } else if (name === "ImageGallery") {
          const caption = getJsxAttributeString(node, "caption");
          if (caption?.trim()) textParts.push(caption.trim());
        }
        break;
      }
      default:
        break;
    }

    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        visit(child);
      }
    }
  };

  visit(ast as unknown as GenericAstNode);

  const plainText = textParts.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const wordCount = countWords(plainText);
  const readingMinutes = Math.max(1, Math.ceil(wordCount / 260));
  const slug = frontmatter.slug || options.fileSlug || "untitled";
  const title = frontmatter.title || firstH1 || options.fileSlug || "未命名页面";

  return {
    frontmatter,
    title,
    slug,
    body: split.body,
    ast,
    headings,
    assetPaths: Array.from(assetPathSet),
    widgetPaths: Array.from(widgetPathSet),
    plainText,
    wordCount,
    readingMinutes,
    hasInteractive: widgetPathSet.size > 0,
    unknownComponents,
    unsafeNodes,
    ...(mdxSyntaxError ? { mdxSyntaxError } : {})
  };
}
