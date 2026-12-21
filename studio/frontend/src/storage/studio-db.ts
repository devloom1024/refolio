import {
  DEFAULT_SITE_CONFIG,
  type ExportAsset,
  type InteractiveData,
  type ProjectLogo,
  type SiteConfig,
  type SourceConversation
} from "@core/contracts";
import type { GeneratedAssetFile } from "@core/source-to-mdx";
import {
  canonicalAssetPath,
  resolveWorkspaceAssetPath,
  type WorkspaceProjectConfig,
  type WorkspaceSiteConfig
} from "@core/workspace-schema";
import {
  hydrateMdxPage,
  toWorkspaceProjectConfig,
  type StudioMdxPage,
  type StudioMdxProject,
  type StudioMdxSection
} from "../lib/workspace-project";

const LAST_PROJECT_KEY = "refolio-last-project-slug-v1";
const REMOTE_TOKEN_KEY = "refolio-remote-token-v1";

export type StudioBackendMode = "local" | "desktop" | "remote" | "memory";

export type StudioHealthInfo = {
  app: string;
  version: string;
  instanceId: string;
  mode: StudioBackendMode;
  port: number;
  workspaceDir?: string;
  requiresAuth?: boolean;
};

export type PendingPairRequest = {
  id: string;
  clientName: string;
  origin?: string;
  code: string;
  status: string;
  createdAt: string;
  expiresAt: string;
};

export type BackendZipRequest = {
  filename?: string;
  files: Array<{ path: string; content: string; encoding?: "utf8" | "base64" }>;
  assetRefs?: Array<{ path: string; assetHash: string }>;
};

export type BackendPublishRequest = {
  files: Array<{ path: string; content: string; encoding?: "utf8" | "base64" }>;
  assetRefs?: Array<{ path: string; assetHash: string }>;
};

export type SitePublishStatus = {
  published: boolean;
  title?: string;
  theme?: string;
  publishedAt?: string;
  projectCount: number;
  pageCount: number;
  fileCount: number;
  previewPath: string;
  warnings?: string[];
};

export type WorkspaceChangeEvent = {
  kind: string;
  paths?: string[];
  timestamp?: string;
};

export type GitFileChange = {
  status: string;
  path: string;
};

export type GitCommitSummary = {
  hash: string;
  shortHash: string;
  message: string;
  date: string;
};

export type GitStatus = {
  available: boolean;
  isRepo: boolean;
  branch?: string;
  remoteName?: string;
  remoteUrl?: string;
  ahead: number;
  behind: number;
  dirty: boolean;
  hasCommits: boolean;
  changes: GitFileChange[];
  lastCommit?: GitCommitSummary;
};

export type GitCommitResponse = {
  ok: boolean;
  committed: boolean;
  pushed: boolean;
  commit?: GitCommitSummary;
  message: string;
  status: GitStatus;
};

export type GitPushResponse = {
  ok: boolean;
  pushed: boolean;
  output?: string;
  status: GitStatus;
};

export type SwitchWorkspaceRequest = {
  path: string;
  initScaffold?: boolean;
  initGit?: boolean;
  title?: string;
  remoteUrl?: string;
};

declare global {
  interface Window {
    __STUDIO_API_BASE__?: string;
    __STUDIO_LOCAL_TOKEN__?: string;
    __STUDIO_NATIVE_SAVE__?: (filename: string, bytes: Uint8Array) => Promise<boolean>;
  }
}

const memorySources = new Map<string, SourceConversation>();
const memoryProjects = new Map<string, StudioMdxProject>();
const memoryAssets = new Map<string, { mime: string; bytes: Uint8Array }>();
let memoryLastProjectSlug: string | null = null;
let memorySiteConfig: SiteConfig = { ...DEFAULT_SITE_CONFIG };
let memorySiteStatus: SitePublishStatus = {
  published: false,
  projectCount: 0,
  pageCount: 0,
  fileCount: 0,
  previewPath: "/site/"
};

let detectedMode: StudioBackendMode | null = null;
let cachedHealth: StudioHealthInfo | null = null;
let cachedToken: string | null = null;
let initPromise: Promise<StudioBackendMode> | null = null;

export function getStudioApiBaseUrl(): string {
  if (typeof window !== "undefined" && typeof window.__STUDIO_API_BASE__ === "string") {
    return window.__STUDIO_API_BASE__.replace(/\/+$/, "");
  }
  return "";
}

export function getStudioBackendMode(): StudioBackendMode {
  return detectedMode || "memory";
}

export function getStudioHealth(): StudioHealthInfo | null {
  return cachedHealth;
}

export function isDesktopRuntime(): boolean {
  if (detectedMode === "desktop") return true;
  if (typeof window !== "undefined" && window.location?.protocol === "wails:") return true;
  return false;
}

export function getStudioAuthToken(): string | null {
  if (cachedToken) return cachedToken;
  if (typeof window !== "undefined" && typeof window.__STUDIO_LOCAL_TOKEN__ === "string" && window.__STUDIO_LOCAL_TOKEN__) {
    cachedToken = window.__STUDIO_LOCAL_TOKEN__;
    return cachedToken;
  }
  try {
    if (typeof localStorage !== "undefined") {
      const saved = localStorage.getItem(REMOTE_TOKEN_KEY);
      if (saved) {
        cachedToken = saved;
        return saved;
      }
    }
  } catch {
    // Ignore storage errors.
  }
  return null;
}

export function setStudioAuthToken(token: string | null): void {
  cachedToken = token;
  try {
    if (typeof localStorage !== "undefined") {
      if (token) localStorage.setItem(REMOTE_TOKEN_KEY, token);
      else localStorage.removeItem(REMOTE_TOKEN_KEY);
    }
  } catch {
    // Ignore storage errors.
  }
}

export function resetStudioBackendCache(): void {
  detectedMode = null;
  cachedHealth = null;
  cachedToken = null;
  initPromise = null;
}

export function clearMemoryStudioState(): void {
  memorySources.clear();
  memoryProjects.clear();
  memoryAssets.clear();
  memoryLastProjectSlug = null;
  memorySiteConfig = { ...DEFAULT_SITE_CONFIG };
}

function canUseHttpBackend(): boolean {
  if (typeof window === "undefined" || typeof fetch === "undefined") return false;
  if (typeof window.__STUDIO_API_BASE__ === "string" && window.__STUDIO_API_BASE__) return true;
  const proto = window.location?.protocol || "";
  return proto === "http:" || proto === "https:" || proto === "wails:";
}

async function detectAndBootstrapBackend(): Promise<StudioBackendMode> {
  if (detectedMode) return detectedMode;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    if (!canUseHttpBackend()) {
      detectedMode = "memory";
      return detectedMode;
    }
    try {
      const base = getStudioApiBaseUrl();
      const res = await fetch(`${base}/api/health`, { method: "GET" });
      if (!res.ok) {
        detectedMode = "memory";
        return detectedMode;
      }
      const health = (await res.json()) as StudioHealthInfo;
      if (health?.app !== "refolio") {
        detectedMode = "memory";
        return detectedMode;
      }
      cachedHealth = health;
      detectedMode = health.mode || "local";

      if (detectedMode === "desktop") {
        cachedToken = null;
      } else if (detectedMode === "local") {
        const sessRes = await fetch(`${base}/api/session/local`, { method: "GET" });
        if (sessRes.ok) {
          const sess = (await sessRes.json()) as { token?: string };
          if (sess.token) cachedToken = sess.token;
        }
      }
      return detectedMode;
    } catch {
      detectedMode = "memory";
      return detectedMode;
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
}

export class StudioUnauthorizedError extends Error {
  constructor(message = "需要提供有效的 Studio API Token") {
    super(message);
    this.name = "StudioUnauthorizedError";
  }
}

async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const base = getStudioApiBaseUrl();
  const headers = new Headers(init.headers || {});
  if (detectedMode !== "desktop") {
    const token = getStudioAuthToken();
    if (token) headers.set("Authorization", `Bearer ${token}`);
  }
  const res = await fetch(`${base}${path}`, { ...init, headers });
  if (res.status === 401) {
    throw new StudioUnauthorizedError();
  }
  return res;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function resolveWorkspaceAssetUrl(hashOrPath: string): string {
  const trimmed = (hashOrPath || "").trim();
  if (!trimmed) return "";
  if (/^(?:https?:|data:|blob:)/i.test(trimmed)) return trimmed;
  const canonical = resolveWorkspaceAssetPath(trimmed);
  const target = canonical ? canonical.replace(/^assets\//, "") : trimmed;
  if (getStudioBackendMode() === "memory") {
    const mem = memoryAssets.get(canonical || `assets/${target}`) || memoryAssets.get(target);
    if (mem) {
      return URL.createObjectURL(new Blob([Uint8Array.from(mem.bytes)], { type: mem.mime }));
    }
    return trimmed;
  }
  const base = getStudioApiBaseUrl();
  return `${base}/api/workspace/assets/${encodeURIComponent(target)}`;
}

export async function uploadAssetBytes(
  bytes: Uint8Array,
  mime: string
): Promise<{ hash: string; filename: string; path: string }> {
  const mode = await detectAndBootstrapBackend();
  const hash = await sha256Hex(bytes);
  const path = canonicalAssetPath(hash, mime);
  const filename = path.replace(/^assets\//, "");

  if (mode === "memory") {
    memoryAssets.set(path, { mime, bytes: new Uint8Array(bytes) });
    memoryAssets.set(hash, { mime, bytes: new Uint8Array(bytes) });
    return { hash, filename, path };
  }

  const bodyCopy = new Uint8Array(bytes.byteLength);
  bodyCopy.set(bytes);
  const res = await apiFetch(`/api/assets/${hash}`, {
    method: "PUT",
    headers: {
      "Content-Type": mime || "application/octet-stream",
      "X-Asset-Mime": mime || "application/octet-stream"
    },
    body: bodyCopy
  });
  if (!res.ok) throw new Error(`上传资源失败 (${res.status})`);
  const data = (await res.json()) as { hash?: string; filename?: string; path?: string };
  return {
    hash: data.hash || hash,
    filename: data.filename || filename,
    path: data.path || path
  };
}

export async function uploadGeneratedAssets(assets: GeneratedAssetFile[]): Promise<void> {
  for (const asset of assets) {
    const bytes = typeof asset.content === "string"
      ? new TextEncoder().encode(asset.content)
      : asset.content;
    await uploadAssetBytes(bytes, asset.mime);
  }
}

export async function uploadProjectLogo(file: File): Promise<{ logo: ProjectLogo; logoPath: string }> {
  const mime = file.type as ProjectLogo["mime"];
  if (mime !== "image/png" && mime !== "image/jpeg" && mime !== "image/webp") {
    throw new Error("项目图标仅支持 PNG、JPEG 或 WebP 图片");
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const uploaded = await uploadAssetBytes(bytes, mime);
  return {
    logo: { assetHash: uploaded.hash, mime },
    logoPath: `../../${uploaded.path}`
  };
}

function assetBytes(asset: ExportAsset): Uint8Array | null {
  if (asset.content == null) return null;
  if (typeof asset.content === "string") return new TextEncoder().encode(asset.content);
  return asset.content;
}

async function uploadSourceAssetsAndStrip(assets: ExportAsset[]): Promise<Map<ExportAsset, ExportAsset>> {
  const entries: Array<{ hash: string; bytes: Uint8Array; asset: ExportAsset }> = [];
  const byHash = new Map<string, { bytes: Uint8Array; asset: ExportAsset }>();
  const lookup = new WeakMap<ExportAsset, string>();

  for (const asset of assets) {
    const bytes = assetBytes(asset);
    if (!bytes || bytes.byteLength === 0) continue;
    const hash = await sha256Hex(bytes);
    lookup.set(asset, hash);
    if (!byHash.has(hash)) {
      byHash.set(hash, { bytes, asset });
      entries.push({ hash, bytes, asset });
    }
  }

  if (entries.length > 0 && getStudioBackendMode() !== "memory") {
    const checkRes = await apiFetch("/api/sources/check-assets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hashes: entries.map((e) => e.hash) })
    });
    if (!checkRes.ok) throw new Error(`check-assets failed: ${checkRes.status}`);
    const checkData = (await checkRes.json()) as { missing?: string[] };
    const missing = new Set(checkData.missing || []);

    for (const entry of entries) {
      if (!missing.has(entry.hash)) continue;
      await uploadAssetBytes(entry.bytes, entry.asset.mime || "application/octet-stream");
    }
  } else if (entries.length > 0) {
    for (const entry of entries) {
      await uploadAssetBytes(entry.bytes, entry.asset.mime || "application/octet-stream");
    }
  }

  return new Map(assets.map((asset) => {
    const hash = lookup.get(asset) || asset.assetHash;
    if (!hash) return [asset, asset];
    const { content: _c, ...rest } = asset;
    return [asset, { ...rest, assetHash: hash, localPath: canonicalAssetPath(hash, asset.mime, asset.localPath) }];
  }));
}

// ---------- Workspace Snapshot & Project/Page/Widget CRUD ----------

type ApiProjectDetail = {
  slug: string;
  config: WorkspaceProjectConfig;
  sections: Array<{ id: string; title: string; collapsed?: boolean; pages: string[] }>;
  pages: Array<{ slug: string; title: string; updatedAt?: string }>;
  widgets: string[];
};

type ApiPageDoc = {
  projectSlug: string;
  slug: string;
  rawMdx: string;
  updatedAt?: string;
};

function apiSiteConfigToSiteConfig(raw: Partial<WorkspaceSiteConfig> | null | undefined): SiteConfig {
  if (!raw) return { ...DEFAULT_SITE_CONFIG };
  return {
    ...DEFAULT_SITE_CONFIG,
    title: raw.title || DEFAULT_SITE_CONFIG.title,
    description: raw.description ?? DEFAULT_SITE_CONFIG.description,
    basePath: raw.basePath || "/",
    siteUrl: raw.siteUrl,
    theme: raw.theme === "editorial" ? "editorial" : "minimal",
    themeId: raw.theme && raw.theme !== "minimal" && raw.theme !== "editorial" ? raw.theme : undefined,
    accentColor: raw.accentColor,
    footerText: raw.footerText ?? DEFAULT_SITE_CONFIG.footerText,
    navLinks: raw.navLinks || [],
    showSourceAttribution: Boolean(raw.showSourceAttribution)
  };
}

function siteConfigToWorkspaceYamlModel(cfg: SiteConfig, projectOrder?: string[]): WorkspaceSiteConfig {
  return {
    schemaVersion: 1,
    title: cfg.title || DEFAULT_SITE_CONFIG.title,
    description: cfg.description ?? "",
    ...(cfg.siteUrl?.trim() ? { siteUrl: cfg.siteUrl.trim() } : {}),
    basePath: cfg.basePath || "/",
    theme: cfg.themeId || cfg.theme || "minimal",
    ...(cfg.accentColor?.trim() ? { accentColor: cfg.accentColor.trim() } : {}),
    footerText: cfg.footerText ?? "",
    showSourceAttribution: Boolean(cfg.showSourceAttribution),
    ...(projectOrder?.length ? { projectOrder } : {}),
    ...(cfg.navLinks?.length ? { navLinks: cfg.navLinks } : {})
  };
}

export async function loadWorkspaceProject(slug: string): Promise<StudioMdxProject | null> {
  const mode = await detectAndBootstrapBackend();
  if (mode === "memory") {
    return memoryProjects.get(slug) || null;
  }

  const detailRes = await apiFetch(`/api/workspace/projects/${encodeURIComponent(slug)}`);
  if (detailRes.status === 404) return null;
  if (!detailRes.ok) throw new Error(`读取项目 ${slug} 失败 (${detailRes.status})`);
  const detail = (await detailRes.json()) as ApiProjectDetail;

  const pageMap = new Map<string, StudioMdxPage>();
  await Promise.all(
    (detail.pages || []).map(async (p) => {
      const pRes = await apiFetch(`/api/workspace/projects/${encodeURIComponent(slug)}/pages/${encodeURIComponent(p.slug)}`);
      if (!pRes.ok) return;
      const doc = (await pRes.json()) as ApiPageDoc;
      pageMap.set(p.slug, hydrateMdxPage(p.slug, doc.rawMdx, doc.updatedAt || p.updatedAt));
    })
  );

  const widgets: Record<string, InteractiveData> = {};
  await Promise.all(
    (detail.widgets || []).map(async (widgetId) => {
      const wRes = await apiFetch(`/api/workspace/projects/${encodeURIComponent(slug)}/widgets/${encodeURIComponent(widgetId)}`);
      if (!wRes.ok) return;
      try {
        const data = (await wRes.json()) as InteractiveData;
        if (data?.kind === "dil") {
          widgets[`widgets/${widgetId}.dil.json`] = data;
        }
      } catch {
        // Ignore malformed widget JSON.
      }
    })
  );

  const sections: StudioMdxSection[] = (detail.sections || []).map((sec) => ({
    id: sec.id,
    title: sec.title,
    ...(sec.collapsed ? { collapsed: true } : {}),
    pages: sec.pages
      .map((pageSlug) => pageMap.get(pageSlug))
      .filter((p): p is StudioMdxPage => Boolean(p))
  }));

  const now = new Date().toISOString();
  return {
    id: detail.slug,
    slug: detail.slug,
    title: detail.config.title || detail.slug,
    description: detail.config.description,
    logoPath: detail.config.logo,
    publishStatus: detail.config.publishStatus === "published" ? "published" : "draft",
    siteEntryPageId: detail.config.entryPage,
    tags: detail.config.tags,
    createdAt: detail.config.createdAt || now,
    updatedAt: detail.config.updatedAt || now,
    sections,
    widgets
  };
}

export async function loadStudioSnapshot(): Promise<{
  sources: SourceConversation[];
  projects: StudioMdxProject[];
  lastActiveProjectId: string | null;
  workspaceDir: string;
  recentWorkspaces: string[];
  siteConfig: SiteConfig;
}> {
  const mode = await detectAndBootstrapBackend();
  if (mode === "memory") {
    return {
      sources: Array.from(memorySources.values()).sort((a, b) => b.importedAt.localeCompare(a.importedAt)),
      projects: Array.from(memoryProjects.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      lastActiveProjectId: memoryLastProjectSlug,
      workspaceDir: "(memory)",
      recentWorkspaces: [],
      siteConfig: { ...memorySiteConfig }
    };
  }

  const [infoRes, sourcesRes, projectsRes, siteCfgRes] = await Promise.all([
    apiFetch("/api/workspace/info"),
    apiFetch("/api/sources?includePayload=1"),
    apiFetch("/api/workspace/projects"),
    apiFetch("/api/workspace/site-config")
  ]);

  if (!infoRes.ok || !sourcesRes.ok || !projectsRes.ok) {
    throw new Error("加载工作区数据失败");
  }

  const infoData = (await infoRes.json()) as {
    workspaceDir?: string;
    lastActiveProject?: string;
    recentWorkspaces?: string[];
  };
  const sourcesData = (await sourcesRes.json()) as {
    sources?: Array<{ id: string; importedAt?: string; payload?: SourceConversation }>;
  };
  const projectsData = (await projectsRes.json()) as { projects?: Array<{ slug: string }> };
  const siteCfgData = siteCfgRes.ok
    ? ((await siteCfgRes.json()) as { config?: WorkspaceSiteConfig })
    : {};

  const sources: SourceConversation[] = [];
  for (const row of sourcesData.sources || []) {
    if (row.payload?.document) {
      sources.push(row.payload);
    }
  }

  const loadedProjects = (await Promise.all(
    (projectsData.projects || []).map((p) => loadWorkspaceProject(p.slug))
  )).filter((p): p is StudioMdxProject => Boolean(p));

  let lastActive = infoData.lastActiveProject || null;
  if (!lastActive && typeof localStorage !== "undefined") {
    try {
      lastActive = localStorage.getItem(LAST_PROJECT_KEY);
    } catch {
      // ignore
    }
  }

  return {
    sources,
    projects: loadedProjects,
    lastActiveProjectId: lastActive,
    workspaceDir: infoData.workspaceDir || cachedHealth?.workspaceDir || "",
    recentWorkspaces: infoData.recentWorkspaces || [],
    siteConfig: apiSiteConfigToSiteConfig(siteCfgData.config)
  };
}

export async function saveWorkspaceProjectConfig(project: StudioMdxProject): Promise<void> {
  const mode = await detectAndBootstrapBackend();
  if (mode === "memory") {
    memoryProjects.set(project.slug, project);
    return;
  }
  const res = await apiFetch(`/api/workspace/projects/${encodeURIComponent(project.slug)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(toWorkspaceProjectConfig(project))
  });
  if (!res.ok) throw new Error(`保存项目配置失败 (${res.status})`);
}

export async function saveWorkspacePage(projectSlug: string, pageSlug: string, rawMdx: string): Promise<void> {
  const mode = await detectAndBootstrapBackend();
  if (mode === "memory") {
    const existing = memoryProjects.get(projectSlug);
    if (existing) {
      const updated = hydrateMdxPage(pageSlug, rawMdx);
      const sections = existing.sections.map((sec) => ({
        ...sec,
        pages: sec.pages.map((p) => (p.slug === pageSlug ? updated : p))
      }));
      memoryProjects.set(projectSlug, { ...existing, sections });
    }
    return;
  }
  const res = await apiFetch(
    `/api/workspace/projects/${encodeURIComponent(projectSlug)}/pages/${encodeURIComponent(pageSlug)}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawMdx })
    }
  );
  if (!res.ok) throw new Error(`保存页面 ${pageSlug}.mdx 失败 (${res.status})`);
}

export async function deleteWorkspacePage(projectSlug: string, pageSlug: string): Promise<void> {
  const mode = await detectAndBootstrapBackend();
  if (mode === "memory") return;
  const res = await apiFetch(
    `/api/workspace/projects/${encodeURIComponent(projectSlug)}/pages/${encodeURIComponent(pageSlug)}`,
    { method: "DELETE" }
  );
  if (!res.ok && res.status !== 404) throw new Error(`删除页面失败 (${res.status})`);
}

export async function saveWorkspaceWidget(
  projectSlug: string,
  widgetPathOrId: string,
  data: InteractiveData
): Promise<void> {
  const widgetId = widgetPathOrId.replace(/^widgets\//, "").replace(/\.dil\.json$/, "").replace(/\.json$/, "");
  const mode = await detectAndBootstrapBackend();
  if (mode === "memory") {
    const existing = memoryProjects.get(projectSlug);
    if (existing) {
      memoryProjects.set(projectSlug, {
        ...existing,
        widgets: { ...existing.widgets, [`widgets/${widgetId}.dil.json`]: data }
      });
    }
    return;
  }
  const res = await apiFetch(
    `/api/workspace/projects/${encodeURIComponent(projectSlug)}/widgets/${encodeURIComponent(widgetId)}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    }
  );
  if (!res.ok) throw new Error(`保存交互组件失败 (${res.status})`);
}

export async function deleteProjectFromDb(slug: string): Promise<void> {
  const mode = await detectAndBootstrapBackend();
  if (mode === "memory") {
    memoryProjects.delete(slug);
    return;
  }
  const res = await apiFetch(`/api/workspace/projects/${encodeURIComponent(slug)}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw new Error(`删除项目失败 (${res.status})`);
}

export async function saveSourcesToDb(sources: SourceConversation[]): Promise<void> {
  if (sources.length === 0) return;
  const mode = await detectAndBootstrapBackend();
  const sanitized = await Promise.all(sources.map(async (src) => {
    const assetMap = await uploadSourceAssetsAndStrip(src.document.assets || []);
    return {
      ...src,
      document: {
        ...src.document,
        assets: (src.document.assets || []).map((a) => assetMap.get(a) ?? a)
      }
    };
  }));

  if (mode === "memory") {
    for (const s of sanitized) memorySources.set(s.id, s);
    return;
  }

  const res = await apiFetch("/api/sources", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sources: sanitized })
  });
  if (!res.ok) throw new Error(`保存素材失败 (${res.status})`);
}

export async function deleteSourceFromDb(id: string): Promise<void> {
  const mode = await detectAndBootstrapBackend();
  if (mode === "memory") {
    memorySources.delete(id);
    return;
  }
  const res = await apiFetch(`/api/sources/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw new Error(`删除素材失败 (${res.status})`);
}

export async function setLastActiveProjectId(slug: string | null): Promise<void> {
  memoryLastProjectSlug = slug;
  try {
    if (typeof localStorage !== "undefined") {
      if (slug) localStorage.setItem(LAST_PROJECT_KEY, slug);
      else localStorage.removeItem(LAST_PROJECT_KEY);
    }
  } catch {
    // ignore
  }
  const mode = await detectAndBootstrapBackend();
  if (mode === "memory") return;
  await apiFetch("/api/state/last-active-project", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ slug: slug || "" })
  }).catch(() => undefined);
}

// ---------- SSE Live Hot Sync (fsnotify) ----------

export function subscribeWorkspaceEvents(onChange: (ev: WorkspaceChangeEvent) => void): () => void {
  if (typeof window === "undefined" || typeof EventSource === "undefined") {
    return () => {};
  }
  const mode = getStudioBackendMode();
  if (mode === "memory") {
    return () => {};
  }

  const base = getStudioApiBaseUrl();
  const token = mode !== "desktop" ? getStudioAuthToken() : null;
  const url = token
    ? `${base}/api/workspace/events?token=${encodeURIComponent(token)}`
    : `${base}/api/workspace/events`;

  const es = new EventSource(url);
  const handler = (evt: MessageEvent) => {
    try {
      const data = JSON.parse(String(evt.data || "{}")) as WorkspaceChangeEvent;
      onChange(data);
    } catch {
      onChange({ kind: "fs-change" });
    }
  };
  es.addEventListener("workspace-changed", handler as EventListener);
  return () => {
    es.removeEventListener("workspace-changed", handler as EventListener);
    es.close();
  };
}

// ---------- Site Config / Publish / Preview Assets / GC ----------

export async function loadSiteConfig(): Promise<SiteConfig> {
  const mode = await detectAndBootstrapBackend();
  if (mode === "memory") return { ...memorySiteConfig };
  const res = await apiFetch("/api/workspace/site-config");
  if (!res.ok) return { ...DEFAULT_SITE_CONFIG };
  const data = (await res.json()) as { config?: WorkspaceSiteConfig };
  return apiSiteConfigToSiteConfig(data.config);
}

export async function saveSiteConfig(config: SiteConfig, projectOrder?: string[]): Promise<SiteConfig> {
  const mode = await detectAndBootstrapBackend();
  if (mode === "memory") {
    memorySiteConfig = { ...config };
    return memorySiteConfig;
  }
  const res = await apiFetch("/api/workspace/site-config", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ config: siteConfigToWorkspaceYamlModel(config, projectOrder) })
  });
  if (!res.ok) throw new Error(`保存站点配置失败 (${res.status})`);
  return config;
}

export async function getSitePublishStatus(): Promise<SitePublishStatus> {
  const mode = await detectAndBootstrapBackend();
  if (mode === "memory") return { ...memorySiteStatus };
  const res = await apiFetch("/api/site/status");
  if (!res.ok) throw new Error(`读取发布状态失败 (${res.status})`);
  return (await res.json()) as SitePublishStatus;
}

export async function publishSiteToBackend(req: BackendPublishRequest): Promise<SitePublishStatus> {
  const mode = await detectAndBootstrapBackend();
  if (mode === "memory") {
    memorySiteStatus = {
      published: true,
      publishedAt: new Date().toISOString(),
      projectCount: 1,
      pageCount: req.files.filter((f) => f.path.endsWith(".html")).length,
      fileCount: req.files.length + (req.assetRefs?.length || 0),
      previewPath: "/site/"
    };
    return { ...memorySiteStatus };
  }
  const res = await apiFetch("/api/site/publish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req)
  });
  if (!res.ok) {
    let detail = "";
    try {
      const errJson = (await res.json()) as { error?: { message?: string } };
      detail = errJson?.error?.message || "";
    } catch {
      // Ignore non-JSON error body
    }
    throw new Error(detail ? `构建静态站点失败：${detail}` : `构建静态站点失败 (${res.status})`);
  }
  const data = (await res.json()) as { status: SitePublishStatus; warnings?: string[] };
  return {
    ...data.status,
    ...(data.warnings?.length ? { warnings: data.warnings } : {})
  };
}

export async function packZipOnBackend(req: BackendZipRequest): Promise<Blob> {
  const res = await apiFetch("/api/export/zip", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req)
  });
  if (!res.ok) throw new Error(`ZIP 打包失败 (${res.status})`);
  return res.blob();
}

export async function loadSitePreviewAsset(hashOrFilename: string, signal?: AbortSignal): Promise<Blob> {
  const mode = await detectAndBootstrapBackend();
  if (mode === "memory") {
    const entry = memoryAssets.get(`assets/${hashOrFilename}`) || memoryAssets.get(hashOrFilename);
    if (!entry) throw new Error("asset not found");
    return new Blob([Uint8Array.from(entry.bytes)], { type: entry.mime });
  }
  const res = await apiFetch(`/api/workspace/assets/${encodeURIComponent(hashOrFilename)}`, { signal });
  if (!res.ok) throw new Error(`读取资源失败 (${res.status})`);
  return res.blob();
}

export async function pruneUnusedAssets(dryRun = false): Promise<{
  deletedCount: number;
  orphanedAssets: string[];
  totalAssets: number;
}> {
  const mode = await detectAndBootstrapBackend();
  if (mode === "memory") return { deletedCount: 0, orphanedAssets: [], totalAssets: memoryAssets.size };
  const res = await apiFetch("/api/workspace/gc", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dryRun })
  });
  if (!res.ok) throw new Error(`清理孤立资源失败 (${res.status})`);
  const data = (await res.json()) as { deletedCount?: number; orphanedAssets?: string[]; totalAssets?: number };
  return {
    deletedCount: data.deletedCount || 0,
    orphanedAssets: data.orphanedAssets || [],
    totalAssets: data.totalAssets || 0
  };
}

export async function reindexWorkspace(): Promise<void> {
  const mode = await detectAndBootstrapBackend();
  if (mode === "memory") return;
  const res = await apiFetch("/api/workspace/reindex", { method: "POST" });
  if (!res.ok) throw new Error(`重建本地索引失败 (${res.status})`);
}

export async function switchWorkspace(req: SwitchWorkspaceRequest): Promise<{
  workspaceDir: string;
  recentWorkspaces: string[];
  git?: GitStatus;
}> {
  const mode = await detectAndBootstrapBackend();
  if (mode === "memory") {
    return { workspaceDir: req.path, recentWorkspaces: [req.path] };
  }
  const res = await apiFetch("/api/workspace/switch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req)
  });
  const data = (await res.json().catch(() => ({}))) as {
    message?: string;
    workspaceDir?: string;
    recentWorkspaces?: string[];
    git?: GitStatus;
  };
  if (!res.ok) {
    throw new Error(data.message || `切换工作区失败 (${res.status})`);
  }
  if (cachedHealth && data.workspaceDir) {
    cachedHealth = { ...cachedHealth, workspaceDir: data.workspaceDir };
  }
  return {
    workspaceDir: data.workspaceDir || req.path,
    recentWorkspaces: data.recentWorkspaces || [],
    git: data.git
  };
}

export async function pickLocalDirectory(): Promise<string | null> {
  if (isDesktopRuntime()) {
    const res = await fetch("/api/desktop/pick-directory", { method: "POST" });
    if (!res.ok) throw new Error(`打开文件夹选择器失败 (${res.status})`);
    const data = (await res.json()) as { path?: string; cancelled?: boolean };
    if (data.cancelled || !data.path) return null;
    return data.path;
  }
  const mode = await detectAndBootstrapBackend();
  if (mode !== "local") return null;
  const res = await apiFetch("/api/workspace/pick-directory", { method: "POST" });
  const data = (await res.json().catch(() => ({}))) as { path?: string; cancelled?: boolean; message?: string };
  if (!res.ok) throw new Error(data.message || `打开文件夹选择器失败 (${res.status})`);
  if (data.cancelled || !data.path) return null;
  return data.path;
}

// ---------- Git Operations ----------

export async function getGitStatus(): Promise<GitStatus> {
  const mode = await detectAndBootstrapBackend();
  if (mode === "memory") {
    return { available: false, isRepo: false, ahead: 0, behind: 0, dirty: false, hasCommits: false, changes: [] };
  }
  const res = await apiFetch("/api/workspace/git/status");
  if (!res.ok) throw new Error(`读取 Git 状态失败 (${res.status})`);
  return (await res.json()) as GitStatus;
}

export async function initGitRepo(remoteUrl?: string): Promise<GitStatus> {
  const res = await apiFetch("/api/workspace/git/init", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ remoteUrl: remoteUrl?.trim() || "" })
  });
  const data = (await res.json().catch(() => ({}))) as { message?: string; status?: GitStatus };
  if (!res.ok || !data.status) {
    throw new Error(data.message || `初始化 Git 仓库失败 (${res.status})`);
  }
  return data.status;
}

export async function setGitRemote(remoteUrl: string): Promise<GitStatus> {
  const res = await apiFetch("/api/workspace/git/remote", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ remoteUrl: remoteUrl.trim() })
  });
  const data = (await res.json().catch(() => ({}))) as { message?: string; status?: GitStatus };
  if (!res.ok || !data.status) {
    throw new Error(data.message || `设置远程仓库失败 (${res.status})`);
  }
  return data.status;
}

export async function commitGitChanges(message: string, push = false): Promise<GitCommitResponse> {
  const res = await apiFetch("/api/workspace/git/commit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, push })
  });
  const data = (await res.json().catch(() => ({}))) as GitCommitResponse & { code?: string };
  if (!res.ok) {
    throw new Error(data.message || `Git 提交失败 (${res.status})`);
  }
  return data;
}

export async function pushGitChanges(): Promise<GitPushResponse> {
  const res = await apiFetch("/api/workspace/git/push", { method: "POST" });
  const data = (await res.json().catch(() => ({}))) as GitPushResponse & { message?: string };
  if (!res.ok) {
    throw new Error(data.message || `Git 推送失败 (${res.status})`);
  }
  return data;
}

// ---------- Pairing & Desktop Helpers ----------

export async function listPendingPairRequests(): Promise<PendingPairRequest[]> {
  const mode = await detectAndBootstrapBackend();
  if (mode !== "local" && mode !== "desktop") return [];
  const res = await apiFetch("/api/pair/pending");
  if (!res.ok) return [];
  const data = (await res.json()) as { requests?: PendingPairRequest[] };
  return data.requests || [];
}

export async function approvePairRequest(id: string): Promise<void> {
  const res = await apiFetch(`/api/pair/approve/${encodeURIComponent(id)}`, { method: "POST" });
  if (!res.ok) throw new Error(`批准配对失败 (${res.status})`);
}

export async function rejectPairRequest(id: string): Promise<void> {
  const res = await apiFetch(`/api/pair/reject/${encodeURIComponent(id)}`, { method: "POST" });
  if (!res.ok) throw new Error(`拒绝配对失败 (${res.status})`);
}

export async function openExternalUrl(url: string): Promise<void> {
  if (isDesktopRuntime()) {
    await fetch("/api/desktop/open-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url })
    }).catch(() => undefined);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}
