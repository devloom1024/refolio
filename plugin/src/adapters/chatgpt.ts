import {
  CHATGPT_ADAPTER_DESCRIPTOR,
  identifyChatgptPage,
  parseChatgptPage,
  parseChatgptPayload
} from "@core/adapters/chatgpt";
import type { MessagesErrorResponse, ParseResult } from "@core/contracts";
import { createConversationDocument } from "@core/document";
import { getMessagesResponse } from "@core/panel";
import { fetchConversationPayload, type FetchLike } from "../extension/chatgpt-api";
import type { AdapterReadOptions, BrowserCaptureAdapter, FetchByUrlResult, PageResponse } from "./types";

type CachedApiParse = {
  key: string;
  parsed: ParseResult;
};

let apiCache: CachedApiParse | undefined;

function hash(value: string): string {
  let result = 2166136261;
  for (let index = 0; index < value.length; index++) {
    result = Math.imul(result ^ value.charCodeAt(index), 16777619);
  }
  return (result >>> 0).toString(36);
}

function buildChatgptResponse(
  document: Document,
  url: string,
  parsed: ParseResult,
  errorCode?: MessagesErrorResponse["errorCode"],
  pageMessage?: string
): PageResponse {
  if (errorCode) {
    return {
      ok: false,
      errorCode,
      message: errorCode === "UNSUPPORTED_PAGE"
        ? (pageMessage || "请打开 chatgpt.com 的对话页面")
        : errorCode === "NO_MESSAGES"
          ? "当前页面未识别到对话消息"
          : "解析对话失败，请刷新后重试"
    };
  }
  const title = parsed.title || document.title || "ChatGPT 对话导出";
  return {
    ...getMessagesResponse(url, title, parsed.source, parsed.messages, "chatgpt"),
    revision: hash(JSON.stringify(parsed.messages))
  };
}

function domTurnSignature(document: Document): string {
  const units = Array.from(document.querySelectorAll("[data-chatgpt-search-unit-key], [data-message-id]"));
  const states = Array.from(document.querySelectorAll("[data-talvt-turn-state]"))
    .map((el) => el.getAttribute("data-talvt-turn-state") || "")
    .join(",");
  return `${units.length}|${states}`;
}

export const chatgptBrowserAdapter: BrowserCaptureAdapter = {
  id: CHATGPT_ADAPTER_DESCRIPTOR.id,
  name: CHATGPT_ADAPTER_DESCRIPTOR.name,
  provider: CHATGPT_ADAPTER_DESCRIPTOR.provider,
  contentKind: CHATGPT_ADAPTER_DESCRIPTOR.contentKind,
  supportedHosts: CHATGPT_ADAPTER_DESCRIPTOR.supportedHosts,

  match(url: string) {
    return identifyChatgptPage(url);
  },

  clearCache() {
    apiCache = undefined;
  },

  async readPageAsync(document: Document, url: string, options: AdapterReadOptions = {}) {
    const page = identifyChatgptPage(url);
    if (!page.supported) {
      const parsed: ParseResult = { source: "none", provider: "chatgpt", contentKind: "conversation", messages: [] };
      return { parsed, response: buildChatgptResponse(document, url, parsed, "UNSUPPORTED_PAGE", page.message) };
    }

    const cacheKey = page.pageType === "conversation" && page.conversationId
      ? `conversation:${page.conversationId}`
      : page.pageType === "share" && page.shareId
        ? `share:${page.shareId}`
        : undefined;

    if (cacheKey && !options.forceRefresh && apiCache?.key === cacheKey) {
      const parsed = apiCache.parsed;
      return { parsed, response: buildChatgptResponse(document, url, parsed) };
    }

    if (cacheKey) {
      const payload = await fetchConversationPayload(page, options.fetchImpl);
      if (payload) {
        const fromApi = parseChatgptPayload(payload);
        if (fromApi.messages.length) {
          const parsed: ParseResult = {
            source: "api-json",
            provider: "chatgpt",
            contentKind: "conversation",
            messages: fromApi.messages,
            title: fromApi.title
          };
          apiCache = { key: cacheKey, parsed };
          return { parsed, response: buildChatgptResponse(document, url, parsed) };
        }
      }
    }

    // Fallback: embedded JSON (for share pages) -> DOM
    const parsed = parseChatgptPage({ document, url });
    return { parsed, response: buildChatgptResponse(document, url, parsed, parsed.errorCode, page.message) };
  },

  async fetchByUrl(targetUrl: string, fetchImpl?: FetchLike): Promise<FetchByUrlResult> {
    const targetPage = identifyChatgptPage(targetUrl);
    if (!targetPage.supported || (targetPage.pageType !== "conversation" && targetPage.pageType !== "share")) {
      return {
        ok: false,
        errorCode: "UNSUPPORTED_PAGE",
        message: "仅支持 chatgpt.com 的会话链接（/c/*、/g/*/c/*、/share/*）"
      };
    }
    const payload = await fetchConversationPayload(targetPage, fetchImpl);
    if (!payload) {
      return { ok: false, errorCode: "PARSE_FAILED", message: `无法拉取会话：${targetUrl}` };
    }
    const parsedPayload = parseChatgptPayload(payload);
    if (!parsedPayload.messages.length) {
      return { ok: false, errorCode: "NO_MESSAGES", message: `会话暂无可导出消息：${targetUrl}` };
    }
    const parsedResult: ParseResult = {
      source: "api-json",
      provider: "chatgpt",
      contentKind: "conversation",
      messages: parsedPayload.messages,
      title: parsedPayload.title
    };
    const convDoc = createConversationDocument(
      targetUrl,
      parsedResult.title || "ChatGPT 对话导出",
      parsedResult,
      [],
      { provider: "chatgpt", contentKind: "conversation" }
    );
    return { ok: true, document: convDoc };
  },

  observePage(
    document: Document,
    getUrl: () => string,
    publish: (snapshot: PageResponse) => void,
    fetchImpl?: FetchLike
  ): () => void {
    let lastKey = "";
    let lastUrl = getUrl();
    let lastDomSignature = domTurnSignature(document);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    let pendingForce = false;

    const runCheck = async (forceRefresh: boolean) => {
      if (inFlight) {
        pendingForce = pendingForce || forceRefresh;
        return;
      }
      inFlight = true;
      try {
        const { response } = await chatgptBrowserAdapter.readPageAsync(document, getUrl(), { forceRefresh, fetchImpl });
        const key = JSON.stringify(response);
        if (key !== lastKey) {
          lastKey = key;
          publish(response);
        }
      } finally {
        inFlight = false;
        if (pendingForce) {
          const nextForce = pendingForce;
          pendingForce = false;
          void runCheck(nextForce);
        }
      }
    };

    const schedule = (forceRefresh: boolean, delay = 450) => {
      clearTimeout(timer);
      timer = setTimeout(() => { void runCheck(forceRefresh); }, delay);
    };

    const Observer = document.defaultView!.MutationObserver;
    const observer = new Observer(() => {
      const currentUrl = getUrl();
      const page = identifyChatgptPage(currentUrl);
      if (page.pageType === "conversation") {
        const signature = domTurnSignature(document);
        if (signature !== lastDomSignature) {
          lastDomSignature = signature;
          schedule(true, 600);
        }
        return;
      }
      if (page.pageType === "home") {
        schedule(false, 400);
      }
    });

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        "hidden",
        "aria-hidden",
        "data-message-id",
        "data-message-author-role",
        "data-role",
        "data-talvt-turn-state",
        "data-chatgpt-search-unit-key"
      ]
    });

    const interval = setInterval(() => {
      const url = getUrl();
      if (url !== lastUrl) {
        lastUrl = url;
        lastDomSignature = domTurnSignature(document);
        chatgptBrowserAdapter.clearCache();
        schedule(true, 150);
      }
    }, 500);

    return () => {
      observer.disconnect();
      clearTimeout(timer);
      clearInterval(interval);
    };
  }
};
