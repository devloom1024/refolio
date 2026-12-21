export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function escapeXml(value: string): string {
  return escapeHtml(value);
}

export function normalizeHeadingText(value: string): string {
  return value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, "");
}

export function escapeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function shortHash(seed: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).slice(0, 6);
}

/**
 * Produces clean, URL-safe, deterministic slugs supporting both ASCII and CJK titles.
 */
export function slugify(raw: string, fallbackPrefix = "item"): string {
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

  if (cleaned) return cleaned;
  return `${fallbackPrefix}-${shortHash(raw || fallbackPrefix)}`;
}

export function uniqueSlug(raw: string, used: Set<string>, fallbackPrefix = "item"): string {
  const base = slugify(raw, fallbackPrefix);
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

export function encodePathHref(path: string): string {
  return path.split("/").map((seg) => encodeURIComponent(seg)).join("/");
}

/**
 * Computes a relative URL from one site-relative file path to another.
 * Keeps links relocatable across `/`, `/site/`, `/subpath/`, and `file://`.
 */
export function relativeHref(fromPath: string, toPath: string): string {
  const fromParts = fromPath.replace(/^\/+/, "").split("/").slice(0, -1);
  const toParts = toPath.replace(/^\/+/, "").split("/");
  let common = 0;
  while (
    common < fromParts.length
    && common < toParts.length - 1
    && fromParts[common] === toParts[common]
  ) {
    common += 1;
  }
  const ups = Array(fromParts.length - common).fill("..");
  const rel = [...ups, ...toParts.slice(common)];
  const joined = rel.join("/");
  if (!joined) return "./";
  const prefixed = joined.startsWith(".") ? joined : `./${joined}`;
  return prefixed.split("/").map((seg) => (seg === "." || seg === ".." ? seg : encodeURIComponent(seg))).join("/");
}

export function normalizeBasePath(raw?: string): string {
  const trimmed = (raw || "/").trim();
  if (!trimmed || trimmed === "/") return "/";
  const withLead = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withLead.endsWith("/") ? withLead : `${withLead}/`;
}

export function joinPublicUrl(siteUrl: string | undefined, basePath: string, relPath: string): string {
  const cleanRel = relPath.replace(/^\/+/, "");
  const normBase = normalizeBasePath(basePath);
  if (!siteUrl || !siteUrl.trim()) {
    return `${normBase}${cleanRel}`;
  }
  const cleanOrigin = siteUrl.trim().replace(/\/+$/, "");
  return `${cleanOrigin}${normBase}${cleanRel}`;
}

export function normalizeAccentColor(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}
