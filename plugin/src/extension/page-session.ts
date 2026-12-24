import type { ParseResult } from "@core/contracts";
import { createConversationDocument, selectMessages } from "@core/document";
import { exportDocumentSelected } from "@core/export";
import { renderSnapshotHtml } from "@core/snapshot";
import {
  clearAllAdapterCaches,
  defaultBrowserAdapterRegistry,
  type BrowserAdapterRegistry,
  type PageResponse
} from "../adapters";
import type { FetchLike } from "./chatgpt-api";

export type { PageResponse };

export function clearPageCache(registry: BrowserAdapterRegistry = defaultBrowserAdapterRegistry): void {
  if (registry === defaultBrowserAdapterRegistry) {
    clearAllAdapterCaches();
  } else {
    registry.clearAllCaches();
  }
}

function unsupportedResponse(
  registry: BrowserAdapterRegistry,
  message?: string
): { parsed: ParseResult; response: PageResponse } {
  return {
    parsed: { source: "none", messages: [] },
    response: {
      ok: false,
      errorCode: "UNSUPPORTED_PAGE",
      message: message || registry.getUnsupportedMessage()
    }
  };
}

export async function readPageAsync(
  document: Document,
  url: string,
  options: { forceRefresh?: boolean; fetchImpl?: FetchLike; registry?: BrowserAdapterRegistry } = {}
): Promise<{ parsed: ParseResult; response: PageResponse }> {
  const registry = options.registry ?? defaultBrowserAdapterRegistry;
  const resolved = registry.resolve(url);
  if (!resolved) {
    return unsupportedResponse(registry);
  }
  return resolved.adapter.readPageAsync(document, url, {
    forceRefresh: options.forceRefresh,
    fetchImpl: options.fetchImpl
  });
}

const SUPPORTED_REQUEST_TYPES = new Set([
  "GET_MESSAGES",
  "REFRESH_MESSAGES",
  "EXPORT_PREVIEW",
  "EXPORT_DOWNLOAD",
  "FETCH_CONVERSATION_BY_URL"
]);

export function isPageRequest(
  request: unknown
): request is { type: string; selectedIds?: unknown; format?: unknown; url?: unknown } {
  return Boolean(
    request
    && typeof request === "object"
    && "type" in request
    && SUPPORTED_REQUEST_TYPES.has(String((request as { type: unknown }).type))
  );
}

function resolveExportRequest(
  request: { type: string; selectedIds?: unknown; format?: unknown },
  document: Document,
  url: string,
  parsed: ParseResult,
  response: PageResponse
): unknown {
  if ("errorCode" in response || request.type === "GET_MESSAGES" || request.type === "REFRESH_MESSAGES") {
    return response;
  }
  const ids = Array.isArray(request.selectedIds)
    ? request.selectedIds.filter((id): id is string => typeof id === "string")
    : [];
  if (ids.some((id) => !parsed.messages.some((message) => message.id === id))) {
    return { ok: false, errorCode: "STALE_SELECTION", message: "当前页面消息已更新，请重新选择" };
  }
  const requestedFormat = typeof request.format === "string" ? request.format : "";
  const title = parsed.title || document.title || "Refolio 内容导出";
  const conversation = createConversationDocument(url, title, parsed, [], {
    provider: parsed.provider ?? response.provider,
    contentKind: parsed.contentKind
  });
  if (request.type === "EXPORT_PREVIEW" && requestedFormat === "full-document") {
    return { ok: true, document: conversation };
  }
  if (request.type === "EXPORT_PREVIEW" && requestedFormat === "document") {
    if (!ids.length) return { ok: false, errorCode: "NO_SELECTION", message: "请先选择消息" };
    return { ok: true, document: selectMessages(conversation, ids) };
  }
  const selectedHaveInteractive = parsed.messages
    .filter((message) => ids.includes(message.id))
    .some((message) => message.interactive?.kind === "dil" && Boolean(message.interactive.code));
  if (requestedFormat === "html" && !selectedHaveInteractive) {
    const snapshot = renderSnapshotHtml(document, parsed.messages, ids);
    if (snapshot) return snapshot;
  }
  return exportDocumentSelected(conversation, ids, requestedFormat);
}

export async function handlePageRequestAsync(
  request: unknown,
  document: Document,
  url: string,
  fetchImpl?: FetchLike,
  registry: BrowserAdapterRegistry = defaultBrowserAdapterRegistry
): Promise<unknown> {
  if (!isPageRequest(request)) return undefined;
  try {
    if (request.type === "FETCH_CONVERSATION_BY_URL") {
      const targetUrl = typeof request.url === "string" ? request.url.trim() : "";
      const resolved = registry.resolve(targetUrl);
      if (!resolved?.adapter.fetchByUrl) {
        return {
          ok: false,
          errorCode: "UNSUPPORTED_PAGE",
          message: registry.getUnsupportedMessage()
        };
      }
      return await resolved.adapter.fetchByUrl(targetUrl, fetchImpl);
    }

    const { response, parsed } = await readPageAsync(document, url, {
      forceRefresh: request.type === "REFRESH_MESSAGES",
      fetchImpl,
      registry
    });
    return resolveExportRequest(request, document, url, parsed, response);
  } catch {
    return { ok: false, errorCode: "PARSE_FAILED", message: "解析对话失败，请刷新后重试" };
  }
}

export function observePage(
  document: Document,
  getUrl: () => string,
  publish: (snapshot: PageResponse) => void,
  fetchImpl?: FetchLike,
  registry: BrowserAdapterRegistry = defaultBrowserAdapterRegistry
): () => void {
  let activeAdapterId: string | undefined;
  let activeCleanup: (() => void) | undefined;

  const syncAdapterObserver = () => {
    const resolved = registry.resolve(getUrl());
    const nextId = resolved?.adapter.id;
    if (nextId === activeAdapterId) return;
    activeCleanup?.();
    activeCleanup = undefined;
    activeAdapterId = nextId;
    if (resolved?.adapter.observePage) {
      activeCleanup = resolved.adapter.observePage(document, getUrl, publish, fetchImpl);
    }
  };

  syncAdapterObserver();
  const interval = setInterval(syncAdapterObserver, 500);

  return () => {
    clearInterval(interval);
    activeCleanup?.();
  };
}
