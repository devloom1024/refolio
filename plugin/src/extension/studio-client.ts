import type { ExportAsset, SourceConversation } from "@core/contracts";

export const LOCAL_STUDIO_PORTS = [18475, 18476, 18477, 18478, 18479] as const;
export const STUDIO_APP_ID = "refolio";

export type StudioHealth = {
  app: string;
  version: string;
  instanceId: string;
  mode: "local" | "desktop" | "remote";
  port: number;
  authRequired: boolean;
};

export type StudioProfile = {
  id: string;
  name: string;
  kind: "local" | "remote";
  url: string;
  token?: string;
  instanceId?: string;
};

export type StudioConnectionState = {
  status: "connected" | "needs-pair" | "unauthorized" | "offline";
  activeProfile: StudioProfile;
  profiles: StudioProfile[];
  health?: StudioHealth;
  error?: string;
};

export type PairStartResult = {
  id: string;
  code: string;
  status: string;
  expiresAt: string;
  instanceId: string;
};

export type PairPollResult = {
  id: string;
  status: "pending" | "approved" | "rejected" | "expired";
  token?: string;
  instanceId: string;
};

export type PushSourcesResult = {
  ok: true;
  pushedCount: number;
  uploadedAssets: number;
  totalAssets: number;
};

export type TransportAsset = Omit<ExportAsset, "content"> & {
  contentText?: string;
  contentBase64?: string;
};

export type TransportSourceConversation = Omit<SourceConversation, "document"> & {
  document: Omit<SourceConversation["document"], "assets"> & {
    assets: TransportAsset[];
  };
};

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function serializeSourcesForTransport(sources: SourceConversation[]): TransportSourceConversation[] {
  return sources.map((src) => ({
    ...src,
    document: {
      ...src.document,
      assets: (src.document.assets || []).map((asset): TransportAsset => {
        const { content, ...rest } = asset;
        if (typeof content === "string") {
          return { ...rest, contentText: content };
        }
        if (content instanceof Uint8Array) {
          return { ...rest, contentBase64: bytesToBase64(content) };
        }
        return rest;
      })
    }
  }));
}

export function deserializeSourcesFromTransport(sources: TransportSourceConversation[]): SourceConversation[] {
  return sources.map((src) => ({
    ...src,
    document: {
      ...src.document,
      assets: (src.document.assets || []).map((asset): ExportAsset => {
        const { contentText, contentBase64, ...rest } = asset;
        if (typeof contentText === "string") {
          return { ...rest, content: contentText };
        }
        if (typeof contentBase64 === "string") {
          return { ...rest, content: base64ToBytes(contentBase64) };
        }
        return rest;
      })
    }
  }));
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function checkStudioHealth(
  baseUrl: string,
  fetchImpl: FetchLike = globalThis.fetch,
  timeoutMs = 1500
): Promise<StudioHealth | null> {
  const cleanUrl = normalizeBaseUrl(baseUrl);
  if (!cleanUrl) return null;

  try {
    const res = await fetchImpl(`${cleanUrl}/api/health`, {
      method: "GET",
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<StudioHealth>;
    if (data?.app !== STUDIO_APP_ID || typeof data.instanceId !== "string") return null;
    return data as StudioHealth;
  } catch {
    return null;
  }
}

export async function discoverLocalStudio(
  fetchImpl: FetchLike = globalThis.fetch,
  ports: readonly number[] = LOCAL_STUDIO_PORTS
): Promise<{ url: string; health: StudioHealth } | null> {
  const checks = await Promise.all(
    ports.map(async (port) => {
      const url = `http://127.0.0.1:${port}`;
      const health = await checkStudioHealth(url, fetchImpl, 1200);
      return health ? { url, health } : null;
    })
  );
  return checks.find((item): item is { url: string; health: StudioHealth } => item !== null) || null;
}

export type TokenVerifyResult = {
  status: "valid" | "unauthorized" | "error";
  httpStatus?: number;
};

export async function verifyStudioToken(
  baseUrl: string,
  token: string,
  fetchImpl: FetchLike = globalThis.fetch
): Promise<TokenVerifyResult> {
  if (!token.trim()) return { status: "unauthorized" };
  try {
    const res = await fetchImpl(`${normalizeBaseUrl(baseUrl)}/api/auth/verify`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token.trim()}` }
    });
    if (res.ok) return { status: "valid", httpStatus: res.status };
    if (res.status === 401 || res.status === 403) return { status: "unauthorized", httpStatus: res.status };
    return { status: "error", httpStatus: res.status };
  } catch {
    return { status: "error" };
  }
}

export async function requestLocalPairing(
  baseUrl: string,
  clientName = "Chrome Extension",
  fetchImpl: FetchLike = globalThis.fetch
): Promise<PairStartResult> {
  const res = await fetchImpl(`${normalizeBaseUrl(baseUrl)}/api/pair/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientName })
  });
  if (!res.ok) {
    throw new Error(`配对请求失败 (${res.status})`);
  }
  const pair = (await res.json()) as PairStartResult;
  if (typeof pair?.id !== "string" || !pair.id.trim()) {
    throw new Error("Studio 未返回有效的配对编号，请重新配对");
  }
  return pair;
}

export async function pollLocalPairing(
  baseUrl: string,
  id: string,
  fetchImpl: FetchLike = globalThis.fetch
): Promise<PairPollResult> {
  if (!id?.trim()) throw new Error("缺少配对编号，请重新配对");
  const res = await fetchImpl(`${normalizeBaseUrl(baseUrl)}/api/pair/status/${encodeURIComponent(id)}`, {
    method: "GET"
  });
  if (!res.ok) {
    throw new Error(`配对状态查询失败 (${res.status})`);
  }
  const result = (await res.json()) as PairPollResult;
  if (result?.id !== id) throw new Error("Studio 返回的配对编号不匹配，请重新配对");
  return result;
}

function assetToBytes(asset: ExportAsset): Uint8Array | null {
  if (asset.content == null) return null;
  if (typeof asset.content === "string") return new TextEncoder().encode(asset.content);
  return asset.content;
}

export async function pushSourcesToStudio(
  baseUrl: string,
  token: string,
  sources: SourceConversation[],
  fetchImpl: FetchLike = globalThis.fetch
): Promise<PushSourcesResult> {
  const cleanUrl = normalizeBaseUrl(baseUrl);
  const authHeaders = { Authorization: `Bearer ${token.trim()}` };

  const uniqueAssets: Array<{ hash: string; bytes: Uint8Array; asset: ExportAsset }> = [];
  const seenHashes = new Set<string>();
  const assetHashLookup = new WeakMap<ExportAsset, string>();

  for (const src of sources) {
    for (const asset of src.document.assets || []) {
      const bytes = assetToBytes(asset);
      if (!bytes || bytes.byteLength === 0) continue;
      const hash = asset.assetHash || (await sha256Hex(bytes));
      assetHashLookup.set(asset, hash);
      if (!seenHashes.has(hash)) {
        seenHashes.add(hash);
        uniqueAssets.push({ hash, bytes, asset });
      }
    }
  }

  let uploadedAssets = 0;
  if (uniqueAssets.length > 0) {
    const checkRes = await fetchImpl(`${cleanUrl}/api/sources/check-assets`, {
      method: "POST",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ hashes: uniqueAssets.map((a) => a.hash) })
    });
    if (checkRes.status === 401) throw new Error("UNAUTHORIZED");
    if (!checkRes.ok) throw new Error(`check-assets failed (${checkRes.status})`);
    const checkData = (await checkRes.json()) as { missing?: string[] };
    const missing = new Set(checkData.missing || []);

    for (const entry of uniqueAssets) {
      if (!missing.has(entry.hash)) continue;
      const bodyCopy = new Uint8Array(entry.bytes.byteLength);
      bodyCopy.set(entry.bytes);
      const putRes = await fetchImpl(`${cleanUrl}/api/assets/${entry.hash}`, {
        method: "PUT",
        headers: {
          ...authHeaders,
          "Content-Type": entry.asset.mime || "application/octet-stream",
          "X-Asset-Mime": entry.asset.mime || "application/octet-stream",
          "X-Asset-Kind": entry.asset.kind || "image",
          ...(entry.asset.sourceUrl ? { "X-Asset-Source-Url": entry.asset.sourceUrl } : {})
        },
        body: bodyCopy
      });
      if (putRes.status === 401) throw new Error("UNAUTHORIZED");
      if (!putRes.ok) throw new Error(`asset upload failed (${putRes.status})`);
      uploadedAssets += 1;
    }
  }

  const sanitizedSources = sources.map((src) => ({
    ...src,
    document: {
      ...src.document,
      assets: (src.document.assets || []).map((asset) => {
        const hash = assetHashLookup.get(asset) || asset.assetHash;
        if (!hash) return asset;
        const { content: _stripped, ...rest } = asset;
        return { ...rest, assetHash: hash };
      })
    }
  }));

  const pushRes = await fetchImpl(`${cleanUrl}/api/sources`, {
    method: "POST",
    headers: { ...authHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ sources: sanitizedSources })
  });
  if (pushRes.status === 401) throw new Error("UNAUTHORIZED");
  if (!pushRes.ok) throw new Error(`push sources failed (${pushRes.status})`);

  return {
    ok: true,
    pushedCount: sanitizedSources.length,
    uploadedAssets,
    totalAssets: uniqueAssets.length
  };
}
