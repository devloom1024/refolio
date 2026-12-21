import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import type {
  ExportAsset,
  ProjectPublishStatus,
  SiteNavLink,
  SiteThemePreset,
  SourceConversation
} from "./contracts";

export const WORKSPACE_SCHEMA_VERSION = 1 as const;
export const UNGROUPED_SECTION_ID = "ungrouped";
export const UNGROUPED_SECTION_TITLE = "未分组";

export type WorkspaceSiteConfig = {
  schemaVersion: 1;
  title: string;
  description: string;
  siteUrl?: string;
  basePath: string;
  theme: string;
  accentColor?: string;
  footerText?: string;
  showSourceAttribution?: boolean;
  projectOrder?: string[];
  navLinks?: SiteNavLink[];
};

export type WorkspaceProjectSection = {
  id: string;
  title: string;
  collapsed?: boolean;
  pages: string[];
};

export type WorkspaceProjectConfig = {
  title: string;
  description?: string;
  publishStatus: ProjectPublishStatus;
  logo?: string;
  tags?: string[];
  entryPage?: string;
  createdAt?: string;
  updatedAt?: string;
  sections: WorkspaceProjectSection[];
};

export type WorkspacePageFrontmatter = {
  title?: string;
  summary?: string;
  draft?: boolean;
  slug?: string;
  tags?: string[];
  sources?: string[];
  createdAt?: string;
  updatedAt?: string;
  /** Additional user-authored frontmatter fields preserved across edits. */
  extra?: Record<string, unknown>;
};

export type WorkspaceThemeTokens = {
  accentColor?: string;
  background?: { light: string; dark: string };
  text?: { light: string; dark: string };
  fontFamily?: string;
  contentWidth?: number;
  pageGutter?: number;
};

export type WorkspaceThemeConfig = {
  schemaVersion: 1;
  id: string;
  name: string;
  preset: SiteThemePreset;
  logo?: string;
  cover?: string;
  css?: string;
  templates?: {
    home?: string;
    project?: string;
    article?: string;
  };
  tokens?: WorkspaceThemeTokens;
};

export const DEFAULT_WORKSPACE_SITE_CONFIG: WorkspaceSiteConfig = {
  schemaVersion: WORKSPACE_SCHEMA_VERSION,
  title: "Refolio Tutorials",
  description: "精选互动教程与知识库",
  basePath: "/",
  theme: "minimal",
  footerText: "Built with Refolio",
  showSourceAttribution: false,
  navLinks: []
};

const WORKSPACE_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

/**
 * Pure-JS synchronous SHA-256 returning lowercase 64-char hex.
 * Works identically in Node, Chromium, Safari/WKWebView, and jsdom.
 */
export function sha256Hex(input: string | Uint8Array): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const hiBits = Math.floor(bitLen / 0x100000000);
  const loBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, hiBits, false);
  view.setUint32(paddedLen - 4, loBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = ((w[i - 15]! >>> 7) | (w[i - 15]! << 25)) ^ ((w[i - 15]! >>> 18) | (w[i - 15]! << 14)) ^ (w[i - 15]! >>> 3);
      const s1 = ((w[i - 2]! >>> 17) | (w[i - 2]! << 15)) ^ ((w[i - 2]! >>> 19) | (w[i - 2]! << 13)) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, "0"))
    .join("");
}

export function isValidWorkspaceSlug(slug: string): boolean {
  return WORKSPACE_SLUG_RE.test(slug);
}

/**
 * Normalizes arbitrary titles/strings into strict ASCII workspace slugs (`/^[a-z0-9]+(?:-[a-z0-9]+)*$/`).
 * Falls back to a deterministic hash-based slug for non-ASCII-only titles (e.g. CJK).
 */
export function normalizeWorkspaceSlug(raw: string, fallbackPrefix = "item"): string {
  const ascii = (raw || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");

  if (ascii && WORKSPACE_SLUG_RE.test(ascii)) {
    return ascii;
  }

  const safePrefix = (fallbackPrefix || "item")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "item";
  const digest = sha256Hex(raw || safePrefix).slice(0, 8);
  return `${safePrefix}-${digest}`;
}

export function normalizeWorkspaceBasePath(raw?: string): string {
  const trimmed = (raw || "/").trim();
  if (!trimmed || trimmed === "/") return "/";
  const withLead = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  const collapsed = withLead.replace(/\/+/g, "/");
  return collapsed.endsWith("/") ? collapsed : `${collapsed}/`;
}

export function extensionForAssetMime(mime?: string, fallbackPath?: string): string {
  const normMime = (mime || "").split(";")[0]?.trim().toLowerCase() || "";
  switch (normMime) {
    case "image/png":
      return "png";
    case "image/jpeg":
    case "image/jpg":
      return "jpg";
    case "image/webp":
      return "webp";
    case "image/gif":
      return "gif";
    case "image/avif":
      return "avif";
    case "image/svg+xml":
      return "svg";
    case "font/woff2":
      return "woff2";
    case "font/woff":
      return "woff";
    case "application/json":
      return "json";
    default:
      break;
  }
  const cleanPath = (fallbackPath || "").split(/[?#]/)[0] || "";
  const extMatch = /\.([a-z0-9]{1,8})$/i.exec(cleanPath);
  if (extMatch) {
    const ext = extMatch[1]!.toLowerCase();
    return ext === "jpeg" ? "jpg" : ext;
  }
  return "bin";
}

/**
 * Formats a canonical workspace-root asset path: `assets/<sha256_16>.<ext>`.
 */
export function canonicalAssetPath(assetHash: string, mime?: string, fallbackPath?: string): string {
  const cleanedHash = assetHash.trim().toLowerCase().replace(/[^a-f0-9]/g, "");
  const shortHash = cleanedHash.length >= 16
    ? cleanedHash.slice(0, 16)
    : sha256Hex(assetHash || fallbackPath || "asset").slice(0, 16);
  const ext = extensionForAssetMime(mime, fallbackPath);
  return `assets/${shortHash}.${ext}`;
}

/**
 * Converts a workspace-root `assets/...` path to a page-relative path `../../assets/...`.
 */
export function pageRelativeAssetPath(assetPath: string): string {
  const canonical = resolveWorkspaceAssetPath(assetPath);
  if (!canonical) return assetPath;
  return `../../${canonical}`;
}

/**
 * Resolves any page-relative or root-relative asset href to a canonical workspace path (`assets/...`).
 * Returns null for external URLs, data URLs, or traversal attempts.
 */
export function resolveWorkspaceAssetPath(rawHref: string): string | null {
  const trimmed = (rawHref || "").trim();
  if (!trimmed || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return null;
  if (trimmed.includes("\\") || /[\x00-\x1f]/.test(trimmed)) return null;

  const clean = trimmed.split(/[?#]/)[0] || "";
  const match = /^(?:\/|\.\.\/\.\.\/|\.\.\/|\.\/)?(assets\/.+)$/.exec(clean);
  if (!match) return null;

  const tail = match[1]!;
  const segments = tail.split("/");
  if (segments.length < 2 || segments.some((seg) => !seg || seg === "." || seg === "..")) {
    return null;
  }
  return segments.join("/");
}

/**
 * Resolves a `<DilWidget src="..." />` path to a project-relative canonical path (`widgets/...`).
 * Rejects path traversal outside `widgets/`.
 */
export function resolveProjectWidgetPath(rawSrc: string): string | null {
  const trimmed = (rawSrc || "").trim();
  if (!trimmed || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return null;
  if (trimmed.includes("\\") || /[\x00-\x1f]/.test(trimmed)) return null;

  const clean = trimmed.split(/[?#]/)[0] || "";
  const match = /^(?:\.\/)?(widgets\/.+)$/.exec(clean);
  if (!match) return null;

  const tail = match[1]!;
  const segments = tail.split("/");
  if (segments.length < 2 || segments.some((seg) => !seg || seg === "." || seg === "..")) {
    return null;
  }
  return segments.join("/");
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function asOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function asStringArray(value: unknown): string[] | undefined {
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

function asOptionalFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function formatYaml(value: unknown): string {
  const text = stringifyYaml(value, {
    indent: 2,
    lineWidth: 0
  });
  return text.endsWith("\n") ? text : `${text}\n`;
}

export function parseSiteConfigYaml(raw: string): WorkspaceSiteConfig {
  const doc = asRecord(raw.trim() ? parseYaml(raw) : {});

  const navLinksRaw = Array.isArray(doc.navLinks) ? doc.navLinks : [];
  const navLinks: SiteNavLink[] = [];
  for (const item of navLinksRaw) {
    const rec = asRecord(item);
    const label = asOptionalString(rec.label);
    const href = asOptionalString(rec.href);
    if (label && href) {
      navLinks.push({ label, href });
    }
  }

  const projectOrder = asStringArray(doc.projectOrder)?.filter((slug) => isValidWorkspaceSlug(slug));
  const title = asOptionalString(doc.title) || DEFAULT_WORKSPACE_SITE_CONFIG.title;
  const description = typeof doc.description === "string"
    ? doc.description.trim()
    : DEFAULT_WORKSPACE_SITE_CONFIG.description;
  const siteUrl = asOptionalString(doc.siteUrl);
  const basePath = normalizeWorkspaceBasePath(asOptionalString(doc.basePath));
  const theme = asOptionalString(doc.theme) || DEFAULT_WORKSPACE_SITE_CONFIG.theme;
  const accentColor = asOptionalString(doc.accentColor);
  const footerText = typeof doc.footerText === "string"
    ? doc.footerText.trim()
    : DEFAULT_WORKSPACE_SITE_CONFIG.footerText;
  const showSourceAttribution = typeof doc.showSourceAttribution === "boolean"
    ? doc.showSourceAttribution
    : false;

  return {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    title,
    description,
    ...(siteUrl ? { siteUrl } : {}),
    basePath,
    theme,
    ...(accentColor ? { accentColor } : {}),
    ...(footerText !== undefined ? { footerText } : {}),
    showSourceAttribution,
    ...(projectOrder && projectOrder.length > 0 ? { projectOrder } : {}),
    ...(navLinks.length > 0 ? { navLinks } : {})
  };
}

export function serializeSiteConfigYaml(config: WorkspaceSiteConfig): string {
  const out: Record<string, unknown> = {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    title: config.title.trim() || DEFAULT_WORKSPACE_SITE_CONFIG.title,
    description: config.description ?? ""
  };
  if (config.siteUrl?.trim()) out.siteUrl = config.siteUrl.trim();
  out.basePath = normalizeWorkspaceBasePath(config.basePath);
  out.theme = config.theme?.trim() || DEFAULT_WORKSPACE_SITE_CONFIG.theme;
  if (config.accentColor?.trim()) out.accentColor = config.accentColor.trim();
  if (config.footerText !== undefined) out.footerText = config.footerText;
  out.showSourceAttribution = Boolean(config.showSourceAttribution);
  if (config.projectOrder && config.projectOrder.length > 0) {
    out.projectOrder = Array.from(new Set(config.projectOrder.map((s) => s.trim()).filter(Boolean)));
  }
  if (config.navLinks && config.navLinks.length > 0) {
    out.navLinks = config.navLinks
      .filter((l) => l.label.trim() && l.href.trim())
      .map((l) => ({ label: l.label.trim(), href: l.href.trim() }));
  }
  return formatYaml(out);
}

export function parseProjectConfigYaml(raw: string, fallbackSlug = "project"): WorkspaceProjectConfig {
  const doc = asRecord(raw.trim() ? parseYaml(raw) : {});
  const title = asOptionalString(doc.title) || fallbackSlug;
  const description = asOptionalString(doc.description);
  const publishStatus: ProjectPublishStatus = doc.publishStatus === "published" ? "published" : "draft";
  const logo = asOptionalString(doc.logo);
  const tags = asStringArray(doc.tags);
  const entryPage = asOptionalString(doc.entryPage)?.replace(/\.mdx$/i, "");
  const createdAt = asOptionalString(doc.createdAt);
  const updatedAt = asOptionalString(doc.updatedAt);

  const sections: WorkspaceProjectSection[] = [];
  const usedSectionIds = new Set<string>();
  const rawSections = Array.isArray(doc.sections) ? doc.sections : [];

  rawSections.forEach((item, index) => {
    const rec = asRecord(item);
    const secTitle = asOptionalString(rec.title) || `章节 ${index + 1}`;
    const baseId = asOptionalString(rec.id) || normalizeWorkspaceSlug(secTitle, `section-${index + 1}`);
    let id = baseId;
    let n = 2;
    while (usedSectionIds.has(id)) {
      id = `${baseId}-${n++}`;
    }
    usedSectionIds.add(id);

    const pages = Array.isArray(rec.pages)
      ? rec.pages
          .filter((p): p is string => typeof p === "string")
          .map((p) => p.trim().replace(/\.mdx$/i, ""))
          .filter(Boolean)
      : [];
    const collapsed = typeof rec.collapsed === "boolean" ? rec.collapsed : undefined;
    sections.push({
      id,
      title: secTitle,
      ...(collapsed !== undefined ? { collapsed } : {}),
      pages
    });
  });

  return {
    title,
    ...(description ? { description } : {}),
    publishStatus,
    ...(logo ? { logo } : {}),
    ...(tags && tags.length > 0 ? { tags } : {}),
    ...(entryPage ? { entryPage } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(updatedAt ? { updatedAt } : {}),
    sections
  };
}

export function serializeProjectConfigYaml(config: WorkspaceProjectConfig): string {
  const out: Record<string, unknown> = {
    title: config.title.trim() || "未命名项目"
  };
  if (config.description?.trim()) out.description = config.description.trim();
  out.publishStatus = config.publishStatus === "published" ? "published" : "draft";
  if (config.logo?.trim()) out.logo = config.logo.trim();
  if (config.tags && config.tags.length > 0) {
    out.tags = Array.from(new Set(config.tags.map((t) => t.trim()).filter(Boolean)));
  }
  if (config.entryPage?.trim()) out.entryPage = config.entryPage.trim().replace(/\.mdx$/i, "");
  if (config.createdAt?.trim()) out.createdAt = config.createdAt.trim();
  if (config.updatedAt?.trim()) out.updatedAt = config.updatedAt.trim();

  out.sections = (config.sections || []).map((sec) => {
    const entry: Record<string, unknown> = {
      id: sec.id,
      title: sec.title
    };
    if (sec.collapsed !== undefined) entry.collapsed = sec.collapsed;
    entry.pages = Array.from(new Set(sec.pages.map((p) => p.trim().replace(/\.mdx$/i, "")).filter(Boolean)));
    return entry;
  });

  return formatYaml(out);
}

/**
 * Reconciles `project.yaml` sections against actual `.mdx` page slugs on disk:
 * - Skips missing slugs with warnings.
 * - Deduplicates repeated page slugs.
 * - Appends any unregistered `.mdx` slugs into a trailing `ungrouped` section.
 */
export function reconcileProjectSections(
  config: WorkspaceProjectConfig,
  existingPageSlugs: string[]
): { sections: WorkspaceProjectSection[]; warnings: string[] } {
  const existingSet = new Set(existingPageSlugs.map((s) => s.replace(/\.mdx$/i, "")));
  const assigned = new Set<string>();
  const warnings: string[] = [];
  const sections: WorkspaceProjectSection[] = [];

  for (const sec of config.sections) {
    const validPages: string[] = [];
    for (const rawSlug of sec.pages) {
      const slug = rawSlug.replace(/\.mdx$/i, "");
      if (!existingSet.has(slug)) {
        warnings.push(`Missing page "${slug}.mdx" referenced in section "${sec.id}"`);
        continue;
      }
      if (assigned.has(slug)) {
        warnings.push(`Duplicate page "${slug}.mdx" ignored in section "${sec.id}"`);
        continue;
      }
      assigned.add(slug);
      validPages.push(slug);
    }
    sections.push({
      id: sec.id,
      title: sec.title,
      ...(sec.collapsed !== undefined ? { collapsed: sec.collapsed } : {}),
      pages: validPages
    });
  }

  const unregistered = Array.from(existingSet)
    .filter((slug) => !assigned.has(slug))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));

  if (unregistered.length > 0) {
    const existingUngrouped = sections.find((s) => s.id === UNGROUPED_SECTION_ID);
    if (existingUngrouped) {
      existingUngrouped.pages.push(...unregistered);
    } else {
      sections.push({
        id: UNGROUPED_SECTION_ID,
        title: UNGROUPED_SECTION_TITLE,
        pages: unregistered
      });
    }
  }

  return { sections, warnings };
}

export function parseThemeConfigYaml(raw: string, fallbackId = "custom"): WorkspaceThemeConfig {
  const doc = asRecord(raw.trim() ? parseYaml(raw) : {});
  const id = asOptionalString(doc.id) || fallbackId;
  const name = asOptionalString(doc.name) || id;
  const preset: SiteThemePreset = doc.preset === "editorial" ? "editorial" : "minimal";
  const logo = asOptionalString(doc.logo);
  const cover = asOptionalString(doc.cover);
  const css = asOptionalString(doc.css);

  const tplRec = asRecord(doc.templates);
  const home = asOptionalString(tplRec.home);
  const project = asOptionalString(tplRec.project);
  const article = asOptionalString(tplRec.article);
  const templates = (home || project || article)
    ? { ...(home ? { home } : {}), ...(project ? { project } : {}), ...(article ? { article } : {}) }
    : undefined;

  const tokRec = asRecord(doc.tokens);
  const bgRec = asRecord(tokRec.background);
  const textRec = asRecord(tokRec.text);
  const background = (asOptionalString(bgRec.light) && asOptionalString(bgRec.dark))
    ? { light: asOptionalString(bgRec.light)!, dark: asOptionalString(bgRec.dark)! }
    : undefined;
  const text = (asOptionalString(textRec.light) && asOptionalString(textRec.dark))
    ? { light: asOptionalString(textRec.light)!, dark: asOptionalString(textRec.dark)! }
    : undefined;
  const accentColor = asOptionalString(tokRec.accentColor);
  const fontFamily = asOptionalString(tokRec.fontFamily);
  const contentWidth = asOptionalFiniteNumber(tokRec.contentWidth);
  const pageGutter = asOptionalFiniteNumber(tokRec.pageGutter);

  const tokens: WorkspaceThemeTokens | undefined = (
    accentColor || background || text || fontFamily || contentWidth !== undefined || pageGutter !== undefined
  )
    ? {
        ...(accentColor ? { accentColor } : {}),
        ...(background ? { background } : {}),
        ...(text ? { text } : {}),
        ...(fontFamily ? { fontFamily } : {}),
        ...(contentWidth !== undefined ? { contentWidth } : {}),
        ...(pageGutter !== undefined ? { pageGutter } : {})
      }
    : undefined;

  return {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    id,
    name,
    preset,
    ...(logo ? { logo } : {}),
    ...(cover ? { cover } : {}),
    ...(css ? { css } : {}),
    ...(templates ? { templates } : {}),
    ...(tokens ? { tokens } : {})
  };
}

export function serializeThemeConfigYaml(theme: WorkspaceThemeConfig): string {
  const out: Record<string, unknown> = {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    id: theme.id,
    name: theme.name,
    preset: theme.preset === "editorial" ? "editorial" : "minimal"
  };
  if (theme.logo?.trim()) out.logo = theme.logo.trim();
  if (theme.cover?.trim()) out.cover = theme.cover.trim();
  if (theme.css?.trim()) out.css = theme.css.trim();
  if (theme.templates) {
    const t: Record<string, string> = {};
    if (theme.templates.home?.trim()) t.home = theme.templates.home.trim();
    if (theme.templates.project?.trim()) t.project = theme.templates.project.trim();
    if (theme.templates.article?.trim()) t.article = theme.templates.article.trim();
    if (Object.keys(t).length > 0) out.templates = t;
  }
  if (theme.tokens) {
    const tok: Record<string, unknown> = {};
    if (theme.tokens.accentColor?.trim()) tok.accentColor = theme.tokens.accentColor.trim();
    if (theme.tokens.background) {
      tok.background = {
        light: theme.tokens.background.light,
        dark: theme.tokens.background.dark
      };
    }
    if (theme.tokens.text) {
      tok.text = {
        light: theme.tokens.text.light,
        dark: theme.tokens.text.dark
      };
    }
    if (theme.tokens.fontFamily?.trim()) tok.fontFamily = theme.tokens.fontFamily.trim();
    if (theme.tokens.contentWidth !== undefined) tok.contentWidth = theme.tokens.contentWidth;
    if (theme.tokens.pageGutter !== undefined) tok.pageGutter = theme.tokens.pageGutter;
    if (Object.keys(tok).length > 0) out.tokens = tok;
  }
  return formatYaml(out);
}

function normalizeSourceAsset(asset: ExportAsset): ExportAsset {
  const { content: _strippedContent, ...rest } = asset;
  const localPath = asset.assetHash
    ? canonicalAssetPath(asset.assetHash, asset.mime, asset.localPath || asset.sourceUrl)
    : asset.localPath;
  return {
    ...rest,
    ...(localPath ? { localPath } : {}),
    status: asset.assetHash ? "downloaded" : rest.status
  };
}

/**
 * Prepares a SourceConversation for clean Git storage under `sources/<id>.json`:
 * - Strips inline binary `assets[].content`
 * - Normalizes asset paths to global `assets/<hash16>.<ext>`
 * - Drops bulky `fidelity` HTML/CSS snapshots by default
 */
export function normalizeSourceForWorkspace(
  source: SourceConversation,
  options: { keepFidelity?: boolean } = {}
): SourceConversation {
  const { fidelity, assets, ...docRest } = source.document;
  return {
    ...source,
    document: {
      ...docRest,
      assets: (assets || []).map(normalizeSourceAsset),
      ...(options.keepFidelity && fidelity ? { fidelity } : {})
    }
  };
}

export function serializeWorkspaceSourceJson(
  source: SourceConversation,
  options: { keepFidelity?: boolean } = {}
): string {
  return `${JSON.stringify(normalizeSourceForWorkspace(source, options), null, 2)}\n`;
}
