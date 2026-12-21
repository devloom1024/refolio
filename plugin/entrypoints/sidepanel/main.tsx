import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  Layers,
  Link2,
  Plus,
  RefreshCw,
  Scissors,
  Send,
  Settings2,
  Trash2,
  X
} from "lucide-react";
import { Button } from "@refolio/ui/components/button";
import { Checkbox } from "@refolio/ui/components/checkbox";
import { Input } from "@refolio/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@refolio/ui/components/native-select";
import { Progress, ProgressLabel, ProgressValue } from "@refolio/ui/components/progress";
import { Tabs, TabsList, TabsTrigger } from "@refolio/ui/components/tabs";
import { Textarea } from "@refolio/ui/components/textarea";
import { yieldToMain } from "@core/yield";
import {
  serializeSourcesForTransport,
  type PairStartResult,
  type PushSourcesResult,
  type StudioConnectionState
} from "../../src/extension/studio-client";
import { localizeDocumentImages, type AssetProgress } from "@core/assets";
import {
  createHtmlBundle,
  createMarkdownBundle,
  createMdxBundle,
  createPlainMarkdownFilesBundle,
  renderSingleMarkdownWithSplits,
  type BundleExportOptions
} from "@core/bundle";
import { buildExportFilename, exportDocumentSelected, packBundleToZipBytes } from "@core/export";
import type { MdxSplitResult, SplitTarget } from "@core/mdx-splitter";
import {
  DEFAULT_EXPORT_SETTINGS,
  type ConversationDocument,
  type ExportFormat,
  type ExportSettings,
  type Message,
  type MessageExclusions,
  type MessageRole,
  type MessagesErrorResponse,
  type MessagesResponse,
  type PerMessageNaming,
  type SourceConversation
} from "@core/contracts";
import { createSourceConversation } from "@core/project";
import { createSourcesOnlyBundle, packBundleBytes } from "@core/project-export";
import {
  conversationSelectionKey,
  normalizeExportSettings,
  orderedSelectedIds,
  reconcileSnapshot,
  restoreConversationState,
  saveConversationState,
  selectAssistantOnly,
  type ConversationTabState
} from "@core/panel";
import { matchSupportedUrl } from "../../src/adapters";
import {
  applyMessageExclusions,
  clearMessageExclusions,
  countExcludedSegments,
  normalizeExclusions,
  toggleMessageExclusion
} from "@core/segments";
import "../../src/styles.css";

declare const chrome: {
  tabs: {
    query(
      query: { active?: boolean; currentWindow?: boolean },
      callback: (tabs: Array<{ id?: number; url?: string; title?: string }>) => void
    ): void;
    create?(createProperties: { url: string }, callback?: (tab: { id?: number }) => void): void;
    sendMessage(tabId: number, message: unknown, callback: (response: unknown) => void): void;
    onActivated?: { addListener(listener: (activeInfo: { tabId: number }) => void): void; removeListener(listener: (activeInfo: { tabId: number }) => void): void };
    onUpdated?: { addListener(listener: (tabId: number, changeInfo: { status?: string; url?: string }) => void): void; removeListener(listener: (tabId: number, changeInfo: { status?: string; url?: string }) => void): void };
  };
  runtime: {
    lastError?: { message?: string };
    getURL?: (path: string) => string;
    sendMessage?(message: unknown, callback: (response: unknown) => void): void;
    onMessage: {
      addListener(listener: (message: unknown, sender?: { tab?: { id?: number } }) => void): void;
      removeListener(listener: (message: unknown, sender?: { tab?: { id?: number } }) => void): void;
    };
  };
  downloads: { download(options: { url: string; filename: string; saveAs: boolean }, callback?: (id?: number) => void): void };
  permissions?: {
    request(permissions: { origins: string[] }): Promise<boolean>;
  };
  scripting?: {
    executeScript(
      injection: { target: { tabId: number }; files: string[] },
      callback?: () => void
    ): Promise<unknown> | void;
  };
};

type ExportProgressState = {
  stage: "fetching" | "downloading" | "packing" | "done";
  completed: number;
  total: number;
  failed: number;
  label: string;
};

const isErrorResponse = (value: unknown): value is MessagesErrorResponse =>
  Boolean(value && typeof value === "object" && (value as { ok?: boolean }).ok === false && "errorCode" in value);

const sourceLabel = (source: MessagesResponse["source"]) =>
  source === "api-json" ? "JSON 接口"
    : source === "embedded-json" ? "内嵌 JSON"
      : source === "dom" ? "DOM 解析"
        : "无消息";

const roleDisplay = (role: MessageRole) =>
  role === "user" ? "你"
    : role === "assistant" ? "ChatGPT"
      : role === "system" ? "系统"
        : "未知";

const errorLabel = (code: string) => ({
  UNSUPPORTED_PAGE: "请打开 chatgpt.com 的对话页面",
  NO_MESSAGES: "当前页面暂无可导出的对话消息",
  PARSE_FAILED: "解析对话失败，请刷新后重试",
  CONTENT_DISCONNECTED: "页面连接已断开，请刷新目标页面或点击重新连接",
  DOWNLOAD_FAILED: "下载失败，请重试",
  NO_SELECTION: "请先选择消息",
  EMPTY_EXPORT: "选中的消息在排除后没有可导出的内容",
  UNSUPPORTED_FORMAT: "不支持当前导出格式",
  STALE_SELECTION: "当前页面消息已更新，请重新选择"
}[code] || code);

function queryActiveTab(): Promise<{ id?: number; url?: string; title?: string } | undefined> {
  if (typeof chrome === "undefined" || !chrome.tabs) return Promise.resolve(undefined);
  return new Promise((resolve) => chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => resolve(tabs[0])));
}

function queryWindowTabs(): Promise<Array<{ id: number; url: string; title: string }>> {
  if (typeof chrome === "undefined" || !chrome.tabs) return Promise.resolve([]);
  return new Promise((resolve) => {
    chrome.tabs.query({ currentWindow: true }, (tabs) => {
      const supported = tabs
        .filter((t): t is { id: number; url: string; title?: string } => typeof t.id === "number" && typeof t.url === "string")
        .filter((t) => {
          const info = matchSupportedUrl(t.url);
          return info.supported && (info.pageType === "conversation" || info.pageType === "share");
        })
        .map((t) => ({ id: t.id, url: t.url, title: t.title || t.url }));
      resolve(supported);
    });
  });
}

function sendTabMessageOnce(tabId: number, message: unknown): Promise<{ ok: boolean; value: unknown; error?: string }> {
  return new Promise((resolve) => {
    try {
      chrome.tabs.sendMessage(tabId, message, (response) => {
        const runtimeError = chrome.runtime.lastError;
        if (runtimeError) {
          resolve({ ok: false, value: undefined, error: runtimeError.message || errorLabel("CONTENT_DISCONNECTED") });
          return;
        }
        resolve({ ok: true, value: response });
      });
    } catch (error) {
      resolve({ ok: false, value: undefined, error: error instanceof Error ? error.message : errorLabel("CONTENT_DISCONNECTED") });
    }
  });
}

async function ensureContentScriptInjected(tabId: number): Promise<boolean> {
  if (typeof chrome === "undefined" || !chrome.scripting?.executeScript) return false;
  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        const runtimeError = chrome.runtime.lastError;
        if (runtimeError) reject(new Error(runtimeError.message));
        else resolve();
      };
      const maybePromise = chrome.scripting!.executeScript(
        { target: { tabId }, files: ["content-scripts/content.js"] },
        done
      );
      if (maybePromise && typeof (maybePromise as Promise<unknown>).then === "function") {
        (maybePromise as Promise<unknown>).then(
          () => { if (!settled) { settled = true; resolve(); } },
          (err) => { if (!settled) { settled = true; reject(err); } }
        );
      }
    });
    return true;
  } catch {
    return false;
  }
}

async function sendMessageToTab(tabId: number, message: unknown): Promise<{ ok: boolean; value: unknown; error?: string }> {
  const first = await sendTabMessageOnce(tabId, message);
  if (first.ok) return first;
  const injected = await ensureContentScriptInjected(tabId);
  if (injected) return sendTabMessageOnce(tabId, message);
  return first;
}

async function activeTabMessage(message: unknown): Promise<{ tabId?: number; value: unknown }> {
  if (typeof chrome === "undefined" || !chrome.tabs) {
    return { value: { ok: false, errorCode: "CONTENT_DISCONNECTED", message: errorLabel("CONTENT_DISCONNECTED") } };
  }
  const tab = await queryActiveTab();
  const id = tab?.id;
  if (id == null) {
    return { value: { ok: false, errorCode: "CONTENT_DISCONNECTED", message: errorLabel("CONTENT_DISCONNECTED") } };
  }
  const page = tab?.url ? matchSupportedUrl(tab.url) : { supported: false, message: errorLabel("UNSUPPORTED_PAGE") };
  if (!page.supported) {
    return { tabId: id, value: { ok: false, errorCode: "UNSUPPORTED_PAGE", message: page.message } };
  }
  const attempt = await sendMessageToTab(id, message);
  if (attempt.ok) return { tabId: id, value: attempt.value };
  return { tabId: id, value: { ok: false, errorCode: "CONTENT_DISCONNECTED", message: attempt.error || errorLabel("CONTENT_DISCONNECTED") } };
}

function sendBackgroundMessage<T = unknown>(message: unknown): Promise<T | null> {
  if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage!(message, (response) => {
        if (chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        resolve(response as T);
      });
    } catch {
      resolve(null);
    }
  });
}

async function requestOriginPermission(rawUrl: string): Promise<{ ok: boolean; originPattern?: string; error?: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: "请输入有效的 Studio 地址（如 https://studio.example.com）" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "仅支持 http:// 或 https:// 协议" };
  }
  const isLoopback = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
  if (parsed.protocol === "http:" && !isLoopback) {
    return { ok: false, error: "远程 Studio 建议使用 https:// 加密连接（仅本地支持 http://）" };
  }
  const originPattern = `${parsed.origin}/*`;
  if (isLoopback) return { ok: true, originPattern };
  if (typeof chrome === "undefined" || !chrome.permissions?.request) {
    return { ok: true, originPattern };
  }
  try {
    const granted = await chrome.permissions.request({ origins: [originPattern] });
    return granted
      ? { ok: true, originPattern }
      : { ok: false, error: `未授予访问 ${parsed.origin} 的网络权限` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "权限申请失败" };
  }
}

function openExternalUrl(url: string): void {
  if (typeof chrome !== "undefined" && chrome.tabs?.create) {
    chrome.tabs.create({ url });
  } else if (typeof window !== "undefined") {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

function triggerBlobDownload(blob: Blob, filename: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let url = "";
    try {
      url = URL.createObjectURL(blob);
      chrome.downloads.download({ url, filename, saveAs: true }, () => {
        const runtimeError = chrome.runtime.lastError;
        setTimeout(() => { if (url) URL.revokeObjectURL(url); }, 10_000);
        if (runtimeError) reject(new Error(runtimeError.message || "downloads.download failed"));
        else resolve();
      });
    } catch (error) {
      if (url) URL.revokeObjectURL(url);
      reject(error);
    }
  });
}

function summaryMessages(response: MessagesResponse): Message[] {
  return response.summaries.map((summary) => ({
    ...summary,
    blocks: summary.excerpt ? [{ type: "text" as const, value: summary.excerpt }] : []
  }));
}

const SELECTION_STORAGE_KEY = "refolio-clipper-selections-v1";
const SETTINGS_STORAGE_KEY = "refolio-clipper-settings-v1";

function loadPersistedSettings(): ExportSettings {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(SETTINGS_STORAGE_KEY) : null;
    if (!raw) return { ...DEFAULT_EXPORT_SETTINGS };
    return normalizeExportSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_EXPORT_SETTINGS };
  }
}

function persistSettings(settings: ExportSettings): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    }
  } catch {
    // Ignore storage errors.
  }
}

function loadPersistedStates(): Map<string, ConversationTabState> {
  const map = new Map<string, ConversationTabState>();
  try {
    const raw = typeof sessionStorage !== "undefined" ? sessionStorage.getItem(SELECTION_STORAGE_KEY) : null;
    if (!raw) return map;
    const parsed = JSON.parse(raw) as Array<[string, ConversationTabState]>;
    if (!Array.isArray(parsed)) return map;
    for (const entry of parsed) {
      if (!Array.isArray(entry) || typeof entry[0] !== "string" || !entry[1] || typeof entry[1] !== "object") continue;
      const ids = Array.isArray(entry[1].selectedIds)
        ? entry[1].selectedIds.filter((id): id is string => typeof id === "string")
        : [];
      const tab = entry[1].activeTab === "preview" ? "preview" : "messages";
      const rawExcl = entry[1].excludedSegments;
      const excludedSegments: MessageExclusions = {};
      if (rawExcl && typeof rawExcl === "object") {
        for (const [msgId, indices] of Object.entries(rawExcl)) {
          if (!Array.isArray(indices)) continue;
          const clean = indices.filter((n): n is number => Number.isInteger(n) && n >= 0);
          if (clean.length > 0) excludedSegments[msgId] = clean;
        }
      }
      map.set(entry[0], {
        selectedIds: ids,
        activeTab: tab,
        ...(Object.keys(excludedSegments).length > 0 ? { excludedSegments } : {})
      });
    }
  } catch {
    // Ignore storage errors.
  }
  return map;
}

function persistStates(store: Map<string, ConversationTabState>): void {
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.setItem(SELECTION_STORAGE_KEY, JSON.stringify(Array.from(store.entries())));
    }
  } catch {
    // Ignore storage errors.
  }
}

function App() {
  // Top-level mode: "current" (single active conversation) vs "batch" (multi-tab / URL collector)
  const [panelMode, setPanelMode] = useState<"current" | "batch">("current");
  const [currentSubView, setCurrentSubView] = useState<"messages" | "preview">("messages");

  // Current conversation state
  const [response, setResponse] = useState<MessagesResponse | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [excludedSegments, setExcludedSegments] = useState<MessageExclusions>({});
  const [settings, setSettings] = useState<ExportSettings>(loadPersistedSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [format, setFormat] = useState<ExportFormat>("html-package");
  const [notice, setNotice] = useState("");
  const [previewDoc, setPreviewDoc] = useState<ConversationDocument | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExportProgressState | null>(null);
  const [pageBlocked, setPageBlocked] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sandboxReady, setSandboxReady] = useState(false);

  // Studio connection, pairing & multi-profile state (proxied via Background SW)
  const [studioState, setStudioState] = useState<StudioConnectionState | null>(null);
  const [studioChecking, setStudioChecking] = useState(false);
  const [activePair, setActivePair] = useState<PairStartResult | null>(null);
  const [studioBanner, setStudioBanner] = useState("");
  const [studioPanelOpen, setStudioPanelOpen] = useState(false);
  const [addingRemote, setAddingRemote] = useState(false);
  const [remoteName, setRemoteName] = useState("");
  const [remoteUrl, setRemoteUrl] = useState("");
  const [remoteToken, setRemoteToken] = useState("");

  // Batch collector state
  const [batchNotice, setBatchNotice] = useState("");
  const [tabsPanelOpen, setTabsPanelOpen] = useState(true);
  const [urlsPanelOpen, setUrlsPanelOpen] = useState(false);
  const [openChatTabs, setOpenChatTabs] = useState<Array<{ id: number; url: string; title: string }>>([]);
  const [selectedTabIds, setSelectedTabIds] = useState<number[]>([]);
  const [batchUrlsText, setBatchUrlsText] = useState("");
  const [batchAssistantOnly, setBatchAssistantOnly] = useState(true);

  const activeTabIdRef = useRef<number | undefined>(undefined);
  const lastUrlRef = useRef<string>("");
  const loadSeqRef = useRef(0);
  const savedStatesRef = useRef<Map<string, ConversationTabState>>(loadPersistedStates());
  const currentSubViewRef = useRef<"messages" | "preview">("messages");
  const selectedRef = useRef<string[]>([]);
  const excludedRef = useRef<MessageExclusions>({});
  const settingsRef = useRef<ExportSettings>(settings);
  const pendingScrollIdRef = useRef<string | null>(null);
  const sandboxRef = useRef<HTMLIFrameElement | null>(null);
  const sandboxReadyRef = useRef(false);
  const clearProgressTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const messages = useMemo<Message[]>(() => response ? summaryMessages(response) : [], [response]);

  const flashBatchNotice = useCallback((msg: string) => {
    setBatchNotice(msg);
    setTimeout(() => setBatchNotice((cur) => (cur === msg ? "" : cur)), 4000);
  }, []);

  const updateSettings = useCallback((patch: Partial<ExportSettings>) => {
    setSettings((current) => {
      const next = { ...current, ...patch };
      settingsRef.current = next;
      persistSettings(next);
      return next;
    });
  }, []);

  const commitCurrentConversationState = useCallback((
    nextSelected: string[],
    nextTab: "messages" | "preview",
    nextExcluded: MessageExclusions
  ) => {
    selectedRef.current = nextSelected;
    currentSubViewRef.current = nextTab;
    excludedRef.current = nextExcluded;
    if (!lastUrlRef.current) return;
    saveConversationState(savedStatesRef.current, lastUrlRef.current, {
      selectedIds: nextSelected,
      activeTab: nextTab,
      excludedSegments: nextExcluded
    });
    persistStates(savedStatesRef.current);
  }, []);

  const updateSelected = useCallback((next: string[] | ((current: string[]) => string[])) => {
    setSelected((current) => {
      const resolved = typeof next === "function" ? next(current) : next;
      commitCurrentConversationState(resolved, currentSubViewRef.current, excludedRef.current);
      return resolved;
    });
  }, [commitCurrentConversationState]);

  const updateExcludedSegments = useCallback((next: MessageExclusions | ((current: MessageExclusions) => MessageExclusions)) => {
    setExcludedSegments((current) => {
      const resolved = typeof next === "function" ? next(current) : next;
      commitCurrentConversationState(selectedRef.current, currentSubViewRef.current, resolved);
      return resolved;
    });
  }, [commitCurrentConversationState]);

  const updateSubView = useCallback((nextView: "messages" | "preview") => {
    setCurrentSubView(nextView);
    commitCurrentConversationState(selectedRef.current, nextView, excludedRef.current);
  }, [commitCurrentConversationState]);

  const clearSelectionAndExclusions = useCallback(() => {
    setSelected([]);
    setExcludedSegments({});
    commitCurrentConversationState([], currentSubViewRef.current, {});
  }, [commitCurrentConversationState]);

  const sandboxUrl = useMemo(() => (
    typeof chrome !== "undefined" && chrome.runtime?.getURL
      ? chrome.runtime.getURL("sandbox.html")
      : "./sandbox.html"
  ), []);

  const splitMdxInSandbox = useCallback((
    doc: ConversationDocument,
    target: SplitTarget = "mdx",
    extractSvgFiles = true,
    assetPrefix = "./"
  ): Promise<Record<string, MdxSplitResult | null> | undefined> => {
    const hasDil = doc.messages.some((m) => m.interactive?.kind === "dil" && Boolean(m.interactive.code));
    if (!hasDil) return Promise.resolve(undefined);

    const requestId = `split-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value: Record<string, MdxSplitResult | null> | undefined) => {
        if (settled) return;
        settled = true;
        window.removeEventListener("message", onResult);
        clearTimeout(timeout);
        clearInterval(poll);
        resolve(value);
      };
      const onResult = (event: MessageEvent) => {
        if (!sandboxRef.current?.contentWindow || event.source !== sandboxRef.current.contentWindow) return;
        const data = event.data as { type?: string; requestId?: string; results?: Record<string, MdxSplitResult | null> } | undefined;
        if (data?.type === "SPLIT_MDX_RESULT" && data.requestId === requestId) finish(data.results);
      };
      const sendRequest = () => {
        const win = sandboxRef.current?.contentWindow;
        if (!win) return false;
        win.postMessage({ type: "SPLIT_MDX", requestId, document: doc, target, extractSvgFiles, assetPrefix }, "*");
        return true;
      };
      window.addEventListener("message", onResult);
      const timeout = setTimeout(() => finish(undefined), 5000);
      let sent = sandboxReadyRef.current ? sendRequest() : false;
      const poll = setInterval(() => {
        if (!sent && sandboxReadyRef.current) sent = sendRequest();
      }, 60);
    });
  }, []);

  const postToSandbox = useCallback((doc: ConversationDocument | null, emptyMessage?: string) => {
    const win = sandboxRef.current?.contentWindow;
    if (!win) return;
    if (doc && doc.messages.length > 0) {
      win.postMessage({
        type: "RENDER_PREVIEW",
        document: doc,
        exclusions: excludedRef.current,
        showTrimControls: settingsRef.current.showBlockTrimControls,
        hideExcluded: settingsRef.current.hideExcludedBlocks
      }, "*");
      if (pendingScrollIdRef.current) {
        const scrollId = pendingScrollIdRef.current;
        pendingScrollIdRef.current = null;
        setTimeout(() => {
          sandboxRef.current?.contentWindow?.postMessage({ type: "SCROLL_TO_MESSAGE", messageId: scrollId }, "*");
        }, 50);
      }
    } else {
      win.postMessage({ type: "CLEAR_PREVIEW", message: emptyMessage || "请在消息列表中勾选需要导出的消息" }, "*");
    }
  }, []);

  const scrollPreviewToMessage = useCallback((messageId: string) => {
    updateSubView("preview");
    pendingScrollIdRef.current = messageId;
    if (sandboxReadyRef.current && previewDoc?.messages.some((m) => m.id === messageId)) {
      pendingScrollIdRef.current = null;
      setTimeout(() => {
        sandboxRef.current?.contentWindow?.postMessage({ type: "SCROLL_TO_MESSAGE", messageId }, "*");
      }, 40);
    }
  }, [updateSubView, previewDoc]);

  useEffect(() => {
    type WebOriginLike = { isSameOrigin(other: WebOriginLike): boolean };
    const OriginCtor = (globalThis as { Origin?: { new (): WebOriginLike; from(input: unknown): WebOriginLike } }).Origin;
    let pinnedSandboxOrigin: WebOriginLike | null = OriginCtor ? new OriginCtor() : null;
    let isSandboxPinned = false;

    const isTrustedSandboxEvent = (event: MessageEvent, dataType?: string): boolean => {
      const expectedWindow = sandboxRef.current?.contentWindow;
      if (!expectedWindow || event.source !== expectedWindow) return false;
      if (OriginCtor && pinnedSandboxOrigin) {
        try {
          const senderOrigin = OriginCtor.from(event);
          if (!isSandboxPinned && dataType === "PREVIEW_SANDBOX_READY") {
            pinnedSandboxOrigin = senderOrigin;
            isSandboxPinned = true;
            return true;
          }
          return isSandboxPinned ? senderOrigin.isSameOrigin(pinnedSandboxOrigin) : true;
        } catch {
          // Synthetic MessageEvent in tests lacks an internal browser origin; fall back to event.source check.
          return true;
        }
      }
      return true;
    };

    const onWindowMessage = (event: MessageEvent) => {
      if (!event.data || typeof event.data !== "object") return;
      const data = event.data as { type?: string; messageId?: string; segmentIndex?: number };
      if (!isTrustedSandboxEvent(event, data.type)) return;
      if (data.type === "PREVIEW_SANDBOX_READY") {
        sandboxReadyRef.current = true;
        setSandboxReady(true);
        return;
      }
      if (data.type === "TOGGLE_SEGMENT_EXCLUSION" && typeof data.messageId === "string" && typeof data.segmentIndex === "number") {
        updateExcludedSegments((current) => toggleMessageExclusion(current, data.messageId!, data.segmentIndex!));
        return;
      }
      if (data.type === "RESET_MESSAGE_EXCLUSIONS" && typeof data.messageId === "string") {
        updateExcludedSegments((current) => clearMessageExclusions(current, data.messageId!));
      }
    };
    window.addEventListener("message", onWindowMessage);
    return () => window.removeEventListener("message", onWindowMessage);
  }, [updateExcludedSegments]);

  useEffect(() => {
    if (!sandboxReady) return;
    if (pageBlocked) {
      postToSandbox(null, "页面暂时不可用，请刷新或重新连接");
      return;
    }
    if (!selected.length) {
      postToSandbox(null, "请在消息列表中勾选需要导出的消息");
      return;
    }
    if (previewDoc) postToSandbox(previewDoc);
  }, [sandboxReady, previewDoc, selected.length, pageBlocked, postToSandbox]);

  useEffect(() => {
    if (!sandboxReady || !previewDoc || !selected.length || pageBlocked) return;
    sandboxRef.current?.contentWindow?.postMessage({
      type: "UPDATE_TRIM_STATE",
      exclusions: excludedSegments,
      showTrimControls: settings.showBlockTrimControls,
      hideExcluded: settings.hideExcludedBlocks
    }, "*");
  }, [sandboxReady, previewDoc, selected.length, pageBlocked, excludedSegments, settings.showBlockTrimControls, settings.hideExcludedBlocks]);

  const applyResponse = useCallback((value: unknown) => {
    setLoading(false);
    if (isErrorResponse(value)) {
      setNotice(value.errorCode);
      setPageBlocked(true);
      if (value.errorCode === "UNSUPPORTED_PAGE" || value.errorCode === "NO_MESSAGES") {
        setResponse(null);
        setSelected([]);
        selectedRef.current = [];
        setExcludedSegments({});
        excludedRef.current = {};
        setPreviewDoc(null);
        lastUrlRef.current = "";
      }
      return;
    }
    if (!value || typeof value !== "object" || !("messageIds" in value)) {
      setNotice("CONTENT_DISCONNECTED");
      setPageBlocked(true);
      return;
    }
    const next = value as MessagesResponse;
    const prevKey = conversationSelectionKey(lastUrlRef.current);
    const nextKey = conversationSelectionKey(next.url);
    const switchedConversation = prevKey !== nextKey;
    lastUrlRef.current = next.url;

    const nextMessages = summaryMessages(next);
    setResponse(next);
    setPageBlocked(false);

    if (switchedConversation) {
      const restored = restoreConversationState(savedStatesRef.current, next.url, nextMessages);
      const restoredExcluded = restored.excludedSegments || {};
      selectedRef.current = restored.selectedIds;
      currentSubViewRef.current = restored.activeTab;
      excludedRef.current = restoredExcluded;
      setSelected(restored.selectedIds);
      setCurrentSubView(restored.activeTab);
      setExcludedSegments(restoredExcluded);
      setPreviewDoc(null);
      setNotice(restored.notice === "PARTIAL_SELECTION_INVALIDATED" ? "PARTIAL_SELECTION_INVALIDATED" : "");
      saveConversationState(savedStatesRef.current, next.url, {
        selectedIds: restored.selectedIds,
        activeTab: restored.activeTab,
        excludedSegments: restoredExcluded
      });
      persistStates(savedStatesRef.current);
      return;
    }

    const validIds = new Set(nextMessages.map((m) => m.id));
    const reconciledExcluded = normalizeExclusions(excludedRef.current, validIds);
    excludedRef.current = reconciledExcluded;
    setExcludedSegments(reconciledExcluded);

    setSelected((currentSelected) => {
      const reconciled = reconcileSnapshot({ messages: nextMessages, selectedIds: currentSelected }, nextMessages);
      selectedRef.current = reconciled.selectedIds;
      setNotice(reconciled.notice === "PARTIAL_SELECTION_INVALIDATED" ? "PARTIAL_SELECTION_INVALIDATED" : "");
      saveConversationState(savedStatesRef.current, next.url, {
        selectedIds: reconciled.selectedIds,
        activeTab: currentSubViewRef.current,
        excludedSegments: reconciledExcluded
      });
      persistStates(savedStatesRef.current);
      return reconciled.selectedIds;
    });
  }, []);

  const loadMessages = useCallback((type: "GET_MESSAGES" | "REFRESH_MESSAGES") => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setNotice("");
    void activeTabMessage({ type }).then(({ tabId, value }) => {
      if (seq !== loadSeqRef.current) return;
      activeTabIdRef.current = tabId;
      applyResponse(value);
    });
  }, [applyResponse]);

  const refreshStudioStatus = useCallback(async () => {
    setStudioChecking(true);
    try {
      const res = await sendBackgroundMessage<{ ok?: boolean; state?: StudioConnectionState }>({
        type: "STUDIO_GET_STATUS"
      });
      if (res?.ok && res.state) {
        setStudioState(res.state);
      }
    } finally {
      setStudioChecking(false);
    }
  }, []);

  useEffect(() => {
    void refreshStudioStatus();
  }, [refreshStudioStatus]);

  useEffect(() => {
    if (!activePair) return;
    let alive = true;
    const timer = setInterval(() => {
      void sendBackgroundMessage<{
        ok?: boolean;
        poll?: { status: string; token?: string };
      }>({
        type: "STUDIO_POLL_PAIR",
        requestId: activePair.requestId
      }).then((res) => {
        if (!alive || !res?.ok || !res.poll) return;
        if (res.poll.status === "approved") {
          setActivePair(null);
          setStudioBanner("已成功配对本地 Studio");
          void refreshStudioStatus();
        } else if (res.poll.status === "rejected" || res.poll.status === "expired") {
          setActivePair(null);
          setStudioBanner(res.poll.status === "rejected" ? "Studio 拒绝了配对请求" : "配对请求已过期，请重试");
        }
      });
    }, 1500);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [activePair, refreshStudioStatus]);

  const startLocalPairing = async () => {
    setStudioBanner("");
    const res = await sendBackgroundMessage<{ ok?: boolean; pair?: PairStartResult; error?: string }>({
      type: "STUDIO_START_PAIR",
      clientName: "Chrome SidePanel"
    });
    if (res?.ok && res.pair) {
      setActivePair(res.pair);
      setStudioPanelOpen(false);
    } else {
      setStudioBanner(res?.error || "发起配对失败，请确认本地 Studio 已启动");
    }
  };

  const selectStudioProfile = async (profileId: string) => {
    setStudioChecking(true);
    setStudioBanner("");
    try {
      const res = await sendBackgroundMessage<{ ok?: boolean; state?: StudioConnectionState }>({
        type: "STUDIO_SELECT_PROFILE",
        profileId
      });
      if (res?.ok && res.state) setStudioState(res.state);
    } finally {
      setStudioChecking(false);
    }
  };

  const saveRemoteProfile = async () => {
    setStudioBanner("");
    const perm = await requestOriginPermission(remoteUrl);
    if (!perm.ok) {
      setStudioBanner(perm.error || "无效的远程 Studio 配置");
      return;
    }
    setStudioChecking(true);
    try {
      const res = await sendBackgroundMessage<{ ok?: boolean; state?: StudioConnectionState; error?: string }>({
        type: "STUDIO_SAVE_PROFILE",
        profile: {
          name: remoteName.trim() || "远程 Studio",
          kind: "remote",
          url: remoteUrl.trim(),
          token: remoteToken.trim() || undefined
        }
      });
      if (res?.ok && res.state) {
        setStudioState(res.state);
        setAddingRemote(false);
        setRemoteName("");
        setRemoteUrl("");
        setRemoteToken("");
        if (res.state.status === "connected") {
          setStudioBanner(`已连接到远程 Studio：${res.state.activeProfile.name}`);
        } else if (res.state.error) {
          setStudioBanner(res.state.error);
        }
      } else {
        setStudioBanner(res?.error || "保存远程配置失败");
      }
    } finally {
      setStudioChecking(false);
    }
  };

  const deleteStudioProfile = async (profileId: string) => {
    const res = await sendBackgroundMessage<{ ok?: boolean; state?: StudioConnectionState }>({
      type: "STUDIO_DELETE_PROFILE",
      profileId
    });
    if (res?.ok && res.state) setStudioState(res.state);
  };

  const refresh = () => {
    loadMessages("REFRESH_MESSAGES");
    void refreshStudioStatus();
    if (panelMode === "batch") void refreshOpenChatTabs();
  };

  useEffect(() => {
    loadMessages("GET_MESSAGES");
  }, [loadMessages]);

  useEffect(() => {
    if (typeof chrome === "undefined") return;
    const onMessage = (message: unknown, sender?: { tab?: { id?: number } }) => {
      if (!message || typeof message !== "object" || (message as { type?: string }).type !== "MESSAGES_UPDATED") return;
      if (sender?.tab?.id != null && activeTabIdRef.current != null && sender.tab.id !== activeTabIdRef.current) return;
      applyResponse((message as { snapshot: unknown }).snapshot);
    };
    const onActivated = (activeInfo: { tabId: number }) => {
      activeTabIdRef.current = activeInfo.tabId;
      loadMessages("GET_MESSAGES");
    };
    const onUpdated = (tabId: number, changeInfo: { status?: string; url?: string }) => {
      if (changeInfo.status !== "complete" && !changeInfo.url) return;
      void queryActiveTab().then((tab) => {
        if (tab?.id === tabId) {
          activeTabIdRef.current = tabId;
          loadMessages("GET_MESSAGES");
        }
      });
    };
    chrome.runtime?.onMessage?.addListener(onMessage);
    chrome.tabs?.onActivated?.addListener(onActivated);
    chrome.tabs?.onUpdated?.addListener(onUpdated);
    return () => {
      chrome.runtime?.onMessage?.removeListener(onMessage);
      chrome.tabs?.onActivated?.removeListener(onActivated);
      chrome.tabs?.onUpdated?.removeListener(onUpdated);
    };
  }, [applyResponse, loadMessages]);

  useEffect(() => {
    if (!selected.length || pageBlocked) {
      setPreviewDoc(null);
      setPreviewLoading(false);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    void activeTabMessage({
      type: "EXPORT_PREVIEW",
      selectedIds: orderedSelectedIds({ messages, selectedIds: selected }),
      format: "document"
    }).then(({ value }) => {
      if (cancelled) return;
      setPreviewLoading(false);
      if (value && typeof value === "object" && "document" in value) {
        setPreviewDoc((value as { document: ConversationDocument }).document);
      } else if (isErrorResponse(value)) {
        setNotice(value.errorCode);
      } else {
        setNotice("PARSE_FAILED");
      }
    });
    return () => { cancelled = true; };
  }, [selected, response, pageBlocked, messages]);

  useEffect(() => () => clearTimeout(clearProgressTimerRef.current), []);

  const refreshOpenChatTabs = useCallback(async () => {
    const tabs = await queryWindowTabs();
    setOpenChatTabs(tabs);
    setSelectedTabIds(tabs.map((t) => t.id));
  }, []);

  useEffect(() => {
    if (panelMode === "batch" && tabsPanelOpen) {
      void refreshOpenChatTabs();
    }
  }, [panelMode, tabsPanelOpen, refreshOpenChatTabs]);

  const isExporting = Boolean(exportProgress && exportProgress.stage !== "done");

  const finalizeSuccessfulExport = useCallback((label: string, failedCount = 0) => {
    setExportProgress({ stage: "done", completed: 1, total: 1, failed: failedCount, label });
    clearProgressTimerRef.current = setTimeout(() => setExportProgress(null), failedCount > 0 ? 4000 : 3000);
    if (settingsRef.current.resetSelectionAfterExport) {
      setSelected([]);
      setExcludedSegments({});
      setCurrentSubView("messages");
      commitCurrentConversationState([], "messages", {});
    }
  }, [commitCurrentConversationState]);

  const pushSourcesViaBackground = async (collected: SourceConversation[]): Promise<{ ok: boolean; result?: PushSourcesResult; error?: string }> => {
    const serialized = serializeSourcesForTransport(collected);
    const res = await sendBackgroundMessage<{ ok?: boolean; result?: PushSourcesResult; error?: string }>({
      type: "STUDIO_PUSH_SOURCES",
      sources: serialized
    });
    if (res?.ok && res.result) {
      return { ok: true, result: res.result };
    }
    return { ok: false, error: res?.error || "推送到 Studio 失败" };
  };

  const sendCurrentToStudio = async () => {
    if (isExporting) return;
    clearTimeout(clearProgressTimerRef.current);
    setNotice("");
    setStudioBanner("");
    const orderedIds = orderedSelectedIds({ messages, selectedIds: selected });
    if (!orderedIds.length) {
      setNotice("NO_SELECTION");
      return;
    }

    setExportProgress({ stage: "fetching", completed: 0, total: 1, failed: 0, label: "正在采集会话准备推送到 Studio…" });
    try {
      const { value: fullValue } = await activeTabMessage({
        type: "EXPORT_PREVIEW",
        selectedIds: orderedIds,
        format: "full-document"
      });
      if (isErrorResponse(fullValue)) {
        setNotice(fullValue.errorCode);
        setExportProgress(null);
        return;
      }
      if (!fullValue || typeof fullValue !== "object" || !("document" in fullValue)) {
        setNotice("PARSE_FAILED");
        setExportProgress(null);
        return;
      }

      const fullDoc = (fullValue as { document: ConversationDocument }).document;
      let failedCount = 0;
      const localized = await localizeDocumentImages(fullDoc, {
        messageIds: orderedIds,
        onProgress: (progress: AssetProgress) => {
          failedCount = progress.failed;
          setExportProgress({
            stage: "downloading",
            completed: progress.completed,
            total: progress.total,
            failed: progress.failed,
            label: `正在拉取原始图片 (${progress.completed}/${progress.total})…`
          });
        }
      });

      setExportProgress({ stage: "packing", completed: 1, total: 1, failed: failedCount, label: "正在推送至 Studio…" });
      const sourceItem = createSourceConversation(localized, {
        selectedMessageIds: orderedIds,
        initialExclusions: excludedRef.current
      });
      const pushRes = await pushSourcesViaBackground([sourceItem]);
      if (!pushRes.ok) {
        setStudioBanner(pushRes.error || "推送失败");
        setExportProgress(null);
        void refreshStudioStatus();
        return;
      }
      const uploadedInfo = pushRes.result && pushRes.result.totalAssets > 0
        ? `（上传 ${pushRes.result.uploadedAssets}/${pushRes.result.totalAssets} 张新图）`
        : "";
      finalizeSuccessfulExport(`已发送至 Studio${uploadedInfo}`, failedCount);
    } catch {
      setNotice("PARSE_FAILED");
      setExportProgress(null);
    }
  };

  const exportCollectedSourcesZip = async (collected: SourceConversation[], successMsg: string, failedCount = 0) => {
    setExportProgress({ stage: "packing", completed: 1, total: 1, failed: failedCount, label: "正在打包素材源包…" });
    const zipBytes = packBundleBytes(createSourcesOnlyBundle(collected, "ChatGPT-批量采集"));
    const blob = new Blob([zipBytes as unknown as BlobPart], { type: "application/zip" });
    await triggerBlobDownload(blob, buildExportFilename({ documentTitle: "ChatGPT-批量采集", format: "source-package" }));
    flashBatchNotice(successMsg);
    setExportProgress({ stage: "done", completed: 1, total: 1, failed: failedCount, label: successMsg });
    clearProgressTimerRef.current = setTimeout(() => setExportProgress(null), 3500);
  };

  const deliverBatchSources = async (collected: SourceConversation[], failedCount: number, zipSuccessMsg: string) => {
    if (studioState?.status === "connected") {
      setExportProgress({ stage: "packing", completed: 1, total: 1, failed: failedCount, label: `正在推送 ${collected.length} 个会话至 Studio…` });
      const pushRes = await pushSourcesViaBackground(collected);
      if (pushRes.ok) {
        const msg = `已推送 ${collected.length} 个会话至 ${studioState.activeProfile.name}`;
        flashBatchNotice(msg);
        setExportProgress({ stage: "done", completed: 1, total: 1, failed: failedCount, label: msg });
        clearProgressTimerRef.current = setTimeout(() => setExportProgress(null), 3500);
        return;
      }
      setStudioBanner(pushRes.error || "推送失败，已回退导出源包");
    }
    await exportCollectedSourcesZip(collected, zipSuccessMsg, failedCount);
  };

  const collectSelectedTabs = async () => {
    if (isExporting || !selectedTabIds.length) return;
    clearTimeout(clearProgressTimerRef.current);
    const targets = openChatTabs.filter((t) => selectedTabIds.includes(t.id));
    if (!targets.length) return;

    const collected: SourceConversation[] = [];
    let failedImages = 0;

    try {
      for (let i = 0; i < targets.length; i += 1) {
        const tab = targets[i]!;
        setExportProgress({
          stage: "downloading",
          completed: i,
          total: targets.length,
          failed: failedImages,
          label: `正在采集标签页 (${i + 1}/${targets.length})：${tab.title.slice(0, 20)}…`
        });
        const res = await sendMessageToTab(tab.id, { type: "EXPORT_PREVIEW", format: "full-document" });
        if (!res.ok || !res.value || typeof res.value !== "object" || !("document" in res.value)) continue;
        const doc = (res.value as { document: ConversationDocument }).document;
        const pickedIds = batchAssistantOnly
          ? doc.messages.filter((m) => m.role === "assistant").map((m) => m.id)
          : doc.messages.map((m) => m.id);
        if (!pickedIds.length) continue;

        const localized = await localizeDocumentImages(doc, {
          messageIds: pickedIds,
          onProgress: (p) => { failedImages += p.failed; }
        });
        collected.push(createSourceConversation(localized, { selectedMessageIds: pickedIds }));
      }

      if (collected.length > 0) {
        await deliverBatchSources(collected, failedImages, `已批量采集并导出 ${collected.length} 个会话源包`);
      } else {
        setExportProgress(null);
        flashBatchNotice("未读取到有效会话，请确认目标标签页已加载完成");
      }
    } catch {
      setExportProgress(null);
      setNotice("PARSE_FAILED");
    }
  };

  const collectUrls = async () => {
    if (isExporting) return;
    const urls = batchUrlsText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /^https?:\/\/chatgpt\.com\//i.test(line));
    if (!urls.length) {
      flashBatchNotice("请每行粘贴一个有效的 https://chatgpt.com/ 会话链接");
      return;
    }

    clearTimeout(clearProgressTimerRef.current);
    const collected: SourceConversation[] = [];
    let failedUrls = 0;

    try {
      for (let i = 0; i < urls.length; i += 1) {
        const targetUrl = urls[i]!;
        setExportProgress({
          stage: "downloading",
          completed: i,
          total: urls.length,
          failed: failedUrls,
          label: `正在抓取链接 (${i + 1}/${urls.length})…`
        });
        const { value } = await activeTabMessage({ type: "FETCH_CONVERSATION_BY_URL", url: targetUrl });
        if (!value || typeof value !== "object" || !("document" in value)) {
          failedUrls += 1;
          continue;
        }
        const doc = (value as { document: ConversationDocument }).document;
        const pickedIds = batchAssistantOnly
          ? doc.messages.filter((m) => m.role === "assistant").map((m) => m.id)
          : doc.messages.map((m) => m.id);
        if (!pickedIds.length) continue;

        const localized = await localizeDocumentImages(doc, { messageIds: pickedIds });
        collected.push(createSourceConversation(localized, { selectedMessageIds: pickedIds }));
      }

      if (collected.length > 0) {
        setBatchUrlsText("");
        const msg = failedUrls > 0
          ? `已抓取并导出 ${collected.length} 个会话源包（${failedUrls} 个失败）`
          : `已抓取并导出 ${collected.length} 个会话源包`;
        await deliverBatchSources(collected, failedUrls, msg);
      } else {
        setExportProgress(null);
        flashBatchNotice("未能拉取链接内容，请确保当前标签页已登录 chatgpt.com");
      }
    } catch {
      setExportProgress(null);
      setNotice("PARSE_FAILED");
    }
  };

  // Single-session direct download
  const download = async () => {
    if (isExporting) return;
    clearTimeout(clearProgressTimerRef.current);
    setNotice("");
    const orderedIds = orderedSelectedIds({ messages, selectedIds: selected });
    if (!orderedIds.length) {
      setNotice("NO_SELECTION");
      return;
    }

    const currentSettings = settingsRef.current;
    setExportProgress({ stage: "fetching", completed: 0, total: 1, failed: 0, label: "正在获取会话数据…" });

    try {
      if (format === "source-package") {
        const { value: fullValue } = await activeTabMessage({
          type: "EXPORT_PREVIEW",
          selectedIds: orderedIds,
          format: "full-document"
        });
        if (isErrorResponse(fullValue)) {
          setNotice(fullValue.errorCode);
          setExportProgress(null);
          return;
        }
        if (!fullValue || typeof fullValue !== "object" || !("document" in fullValue)) {
          setNotice("DOWNLOAD_FAILED");
          setExportProgress(null);
          return;
        }

        const fullDoc = (fullValue as { document: ConversationDocument }).document;
        let failedCount = 0;
        const localized = await localizeDocumentImages(fullDoc, {
          messageIds: orderedIds,
          onProgress: (progress: AssetProgress) => {
            failedCount = progress.failed;
            setExportProgress({
              stage: "downloading",
              completed: progress.completed,
              total: progress.total,
              failed: progress.failed,
              label: `正在下载原始图片 (${progress.completed}/${progress.total})…`
            });
          }
        });
        setExportProgress({ stage: "packing", completed: 1, total: 1, failed: failedCount, label: "正在打包原始素材包…" });
        await new Promise((r) => setTimeout(r, 20));
        const src = createSourceConversation(localized, {
          selectedMessageIds: orderedIds,
          initialExclusions: excludedRef.current
        });
        const zipBytes = packBundleBytes(createSourcesOnlyBundle([src], localized.title || response?.title));
        const blob = new Blob([zipBytes as unknown as BlobPart], { type: "application/zip" });
        await triggerBlobDownload(
          blob,
          buildExportFilename({
            documentTitle: localized.title || response?.title,
            selectedMessages: localized.messages.filter((m) => orderedIds.includes(m.id)),
            format: "source-package"
          })
        );
        finalizeSuccessfulExport(
          failedCount > 0 ? `素材源包已导出（${failedCount} 张图保留外链）` : "原始素材包导出完成（可拖入 Studio）",
          failedCount
        );
        return;
      }

      const { value } = await activeTabMessage({
        type: "EXPORT_PREVIEW",
        selectedIds: orderedIds,
        format: "document"
      });
      if (isErrorResponse(value)) {
        setNotice(value.errorCode);
        setExportProgress(null);
        return;
      }
      if (!value || typeof value !== "object" || !("document" in value)) {
        setNotice("DOWNLOAD_FAILED");
        setExportProgress(null);
        return;
      }

      const rawDoc = (value as { document: ConversationDocument }).document;
      const trimmedDoc = applyMessageExclusions(rawDoc, excludedRef.current);
      if (trimmedDoc.messages.length === 0) {
        setNotice("EMPTY_EXPORT");
        setExportProgress(null);
        return;
      }

      const trimmedIds = trimmedDoc.messages.map((m) => m.id);
      const selectedMessages = trimmedDoc.messages;
      const singleId = selectedMessages.length === 1 ? selectedMessages[0]!.id : undefined;

      if (format === "markdown") {
        setExportProgress({ stage: "packing", completed: 1, total: 1, failed: 0, label: "正在生成 Markdown…" });
        const hasDil = selectedMessages.some((m) => m.interactive?.kind === "dil" && Boolean(m.interactive.code));
        const preSplit = hasDil ? await splitMdxInSandbox(trimmedDoc, "markdown", false, "./") : undefined;
        const singleSplitMd = singleId ? preSplit?.[singleId]?.markdown : undefined;

        if (currentSettings.splitMode === "per-message" && selectedMessages.length >= 2) {
          const bundle = createPlainMarkdownFilesBundle(trimmedDoc, trimmedIds, preSplit, {
            perMessageNaming: currentSettings.perMessageNaming,
            includeIndex: currentSettings.includeIndex
          });
          const zipBytes = packBundleToZipBytes(bundle);
          await triggerBlobDownload(
            new Blob([zipBytes as unknown as BlobPart], { type: "application/zip" }),
            buildExportFilename({
              documentTitle: trimmedDoc.title || response?.title,
              selectedMessages,
              splitMarkdown: singleSplitMd,
              format: "markdown",
              splitMode: "per-message"
            })
          );
          finalizeSuccessfulExport("导出完成");
          return;
        }

        const mdContent = hasDil
          ? renderSingleMarkdownWithSplits(trimmedDoc, trimmedIds, preSplit)
          : (() => {
            const rendered = exportDocumentSelected(trimmedDoc, trimmedIds, "markdown");
            if (!rendered.ok) throw new Error(rendered.errorCode);
            return rendered.content;
          })();
        await triggerBlobDownload(
          new Blob([mdContent], { type: "text/markdown;charset=utf-8" }),
          buildExportFilename({
            documentTitle: trimmedDoc.title || response?.title,
            selectedMessages,
            splitMarkdown: singleSplitMd,
            format: "markdown",
            splitMode: currentSettings.splitMode
          })
        );
        finalizeSuccessfulExport("导出完成");
        return;
      }

      let failedCount = 0;
      const localizedDoc = await localizeDocumentImages(trimmedDoc, {
        onProgress: (progress: AssetProgress) => {
          failedCount = progress.failed;
          setExportProgress({
            stage: "downloading",
            completed: progress.completed,
            total: progress.total,
            failed: progress.failed,
            label: `正在下载原始图片 (${progress.completed}/${progress.total})…`
          });
        }
      });

      setExportProgress({ stage: "packing", completed: 1, total: 1, failed: failedCount, label: "正在打包资源包…" });
      await yieldToMain();

      const assetPrefix = currentSettings.splitMode === "per-message" ? "../" : "./";
      const preSplit = format === "mdx-package"
        ? await splitMdxInSandbox(localizedDoc, "mdx", true, assetPrefix)
        : format === "markdown-package"
          ? await splitMdxInSandbox(localizedDoc, "markdown", true, assetPrefix)
          : undefined;

      const bundleOptions: BundleExportOptions = {
        splitMode: currentSettings.splitMode,
        perMessageNaming: currentSettings.perMessageNaming,
        includeIndex: currentSettings.includeIndex
      };

      const bundle = format === "html-package"
        ? createHtmlBundle(localizedDoc, trimmedIds, bundleOptions)
        : format === "mdx-package"
          ? createMdxBundle(localizedDoc, trimmedIds, preSplit, bundleOptions)
          : createMarkdownBundle(localizedDoc, trimmedIds, preSplit, bundleOptions);

      const zipBytes = packBundleToZipBytes(bundle);
      await triggerBlobDownload(
        new Blob([zipBytes as unknown as BlobPart], { type: "application/zip" }),
        buildExportFilename({
          documentTitle: localizedDoc.title || response?.title,
          selectedMessages,
          splitMarkdown: singleId ? preSplit?.[singleId]?.markdown : undefined,
          format,
          splitMode: currentSettings.splitMode
        })
      );

      finalizeSuccessfulExport(
        failedCount > 0 ? `导出完成（${failedCount} 张图保留外链）` : "导出完成",
        failedCount
      );
    } catch {
      setNotice("DOWNLOAD_FAILED");
      setExportProgress(null);
    }
  };

  const displayNotice = notice === "PARTIAL_SELECTION_INVALIDATED" ? "部分选择已失效" : errorLabel(notice);
  const totalCount = response?.messageIds.length ?? 0;
  const selectedExcludedCount = useMemo(
    () => countExcludedSegments(excludedSegments, selected),
    [excludedSegments, selected]
  );
  const progressPercent = exportProgress
    ? exportProgress.stage === "done"
      ? 100
      : exportProgress.stage === "packing"
        ? 95
        : exportProgress.stage === "downloading" && exportProgress.total > 0
          ? Math.max(8, Math.round((exportProgress.completed / exportProgress.total) * 90))
          : 5
    : 0;

  return (
    <div className="flex h-screen w-full flex-col overflow-hidden bg-background text-foreground">
      {/* Clean Dual-Mode Header */}
      <header className="w-full shrink-0 border-b border-border bg-card px-3 py-2.5">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-sm font-semibold leading-5 text-foreground">
              {panelMode === "current" ? (response?.title || "ChatGPT 对话采集") : "批量采集"}
            </h1>
            <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
              {panelMode === "current"
                ? (response ? `${totalCount} 条消息 · ${sourceLabel(response.source)}` : "打开任意 chatgpt.com 会话即可采集")
                : "批量采集多个标签页或链接，导出源包供独立 Studio 使用"}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              aria-expanded={studioPanelOpen}
              onClick={() => setStudioPanelOpen((v) => !v)}
              title={
                studioState?.status === "connected"
                  ? `已连接 ${studioState.activeProfile.name} (${studioState.activeProfile.url})，点击管理连接`
                  : studioState?.status === "needs-pair"
                    ? "检测到本地 Studio，点击发起配对或管理连接"
                    : "点击配置本地 / 远程 Studio 连接"
              }
              className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition-colors ${
                studioState?.status === "connected"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : studioState?.status === "needs-pair" || studioState?.status === "unauthorized"
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                    : "border-border bg-secondary text-muted-foreground hover:text-foreground"
              }`}
            >
              <span
                className={`size-1.5 rounded-full ${
                  studioState?.status === "connected"
                    ? "bg-emerald-500"
                    : studioState?.status === "needs-pair" || studioState?.status === "unauthorized"
                      ? "bg-amber-500"
                      : "bg-muted-foreground/50"
                }`}
              />
              <span>
                {studioChecking
                  ? "探测中…"
                  : studioState?.status === "connected"
                    ? (studioState.activeProfile.kind === "remote" ? "远程 Studio" : "本地 Studio")
                    : studioState?.status === "needs-pair"
                      ? "配对 Studio"
                      : studioState?.status === "unauthorized"
                        ? "Token 无效"
                        : "Studio 离线"}
              </span>
            </button>
            <Button
              variant="outline"
              size="sm"
              className="h-7 w-7 rounded-full px-0"
              disabled={loading}
              onClick={refresh}
              title="刷新"
              aria-label="刷新当前对话"
            >
              <RefreshCw className={`size-3.5 ${loading ? "motion-safe:animate-spin" : ""}`} aria-hidden="true" />
            </Button>
          </div>
        </div>

        {/* Clean 2-Way Top-Level Mode Switch (Base UI Tabs) */}
        <Tabs
          value={panelMode}
          onValueChange={(next) => {
            if (next === "current" || next === "batch") setPanelMode(next);
          }}
          className="mt-2.5 w-full gap-0"
        >
          <TabsList className="grid h-auto w-full grid-cols-2 gap-1 rounded-full bg-muted p-1">
            <TabsTrigger value="current" className="truncate rounded-full px-2.5 py-1.5 text-xs font-medium">
              当前会话{selected.length > 0 ? ` (${selected.length}/${totalCount})` : totalCount > 0 ? ` (${totalCount})` : ""}
            </TabsTrigger>
            <TabsTrigger value="batch" className="truncate rounded-full px-2.5 py-1.5 text-xs font-medium">
              批量采集
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </header>

      {/* Studio Connection & Multi-Profile Drawer */}
      {studioPanelOpen && (
        <section aria-label="Studio 连接配置" className="w-full shrink-0 border-b border-border bg-card px-3 py-2.5 text-xs space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-foreground">Studio 连接管理</span>
            <div className="flex items-center gap-1.5">
              <Button variant="ghost" size="sm" className="h-6 px-2 text-[11px]" onClick={() => { void refreshStudioStatus(); }}>
                重新探测
              </Button>
              <button
                type="button"
                onClick={() => setStudioPanelOpen(false)}
                className="cursor-pointer rounded p-0.5 text-muted-foreground hover:text-foreground"
                aria-label="关闭连接配置"
              >
                <X className="size-3.5" />
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            {(studioState?.profiles || []).map((prof) => {
              const isActive = studioState?.activeProfile.id === prof.id;
              return (
                <div
                  key={prof.id}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 ${
                    isActive ? "border-primary/50 bg-selected" : "border-border bg-background"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => { void selectStudioProfile(prof.id); }}
                    className="min-w-0 flex-1 cursor-pointer text-left"
                  >
                    <div className="truncate font-medium text-foreground">
                      {prof.name}
                      <span className="ml-1.5 rounded bg-muted px-1 py-0.5 text-[10px] font-normal text-muted-foreground">
                        {prof.kind === "local" ? "本地" : "远程"}
                      </span>
                    </div>
                    <div className="truncate font-mono text-[10px] text-muted-foreground">{prof.url}</div>
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    {isActive && studioState?.status === "connected" && (
                      <button
                        type="button"
                        onClick={() => openExternalUrl(prof.url)}
                        title="在浏览器标签页打开 Studio"
                        aria-label={`打开 ${prof.name}`}
                        className="inline-flex min-h-6 min-w-6 cursor-pointer items-center justify-center rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <ExternalLink className="size-3" aria-hidden="true" />
                      </button>
                    )}
                    {prof.kind === "remote" && (
                      <button
                        type="button"
                        onClick={() => { void deleteStudioProfile(prof.id); }}
                        title="删除远程配置"
                        aria-label={`删除远程配置 ${prof.name}`}
                        className="inline-flex min-h-6 min-w-6 cursor-pointer items-center justify-center rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <Trash2 className="size-3" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {studioState?.status === "needs-pair" && studioState.activeProfile.kind === "local" && (
            <Button variant="default" size="sm" className="w-full rounded-full text-xs" onClick={() => { void startLocalPairing(); }}>
              一键配对本地 Studio ({studioState.activeProfile.url})
            </Button>
          )}

          {addingRemote ? (
            <form
              className="space-y-1.5 rounded-xl border border-border bg-background p-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (remoteUrl.trim() && !studioChecking) void saveRemoteProfile();
              }}
            >
              <div className="text-[11px] font-medium text-foreground">添加远程 Studio（按需动态申请单域名权限）</div>
              <Input
                type="text"
                aria-label="远程 Studio 名称"
                value={remoteName}
                onChange={(e) => setRemoteName(e.target.value)}
                placeholder="名称（如：我的 NAS Studio）"
                className="h-7 bg-card text-xs"
              />
              <Input
                type="url"
                required
                aria-label="远程 Studio 地址"
                value={remoteUrl}
                onChange={(e) => setRemoteUrl(e.target.value)}
                placeholder="https://studio.example.com"
                className="h-7 bg-card font-mono text-xs"
              />
              <Input
                type="password"
                aria-label="Bearer API Token"
                autoComplete="current-password"
                value={remoteToken}
                onChange={(e) => setRemoteToken(e.target.value)}
                placeholder="Bearer API Token (rfl_...)"
                className="h-7 bg-card font-mono text-xs"
              />
              <div className="flex items-center justify-end gap-1.5 pt-0.5">
                <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-[11px]" onClick={() => setAddingRemote(false)}>
                  取消
                </Button>
                <Button
                  type="submit"
                  variant="default"
                  size="sm"
                  className="h-6 px-3 text-[11px]"
                  disabled={!remoteUrl.trim() || studioChecking}
                >
                  授权并保存
                </Button>
              </div>
            </form>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setAddingRemote(true)}
                className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-primary hover:underline"
              >
                <Plus className="size-3" />
                <span>添加远程 Studio</span>
              </button>
              <span className="text-[10.5px] text-muted-foreground">离线时仍可单页导出</span>
            </div>
          )}
        </section>
      )}

      {/* Active local pairing confirmation bar */}
      {activePair && (
        <div role="status" className="flex w-full shrink-0 items-center justify-between gap-2 border-b border-primary/30 bg-primary/10 px-3 py-2 text-xs text-foreground">
          <span>
            请在本地 Studio 点击「允许配对」，确认码：
            <code className="ml-1 rounded bg-background px-1.5 py-0.5 font-mono font-semibold">{activePair.code}</code>
          </span>
          <button
            type="button"
            onClick={() => setActivePair(null)}
            className="cursor-pointer rounded p-0.5 text-muted-foreground hover:text-foreground"
            aria-label="取消配对"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {studioBanner && (
        <div role="status" className="flex w-full shrink-0 items-center justify-between gap-2 border-b border-border bg-secondary/70 px-3 py-1.5 text-xs text-foreground">
          <span className="truncate">{studioBanner}</span>
          <button type="button" onClick={() => setStudioBanner("")} aria-label="关闭通知" className="inline-flex min-h-6 min-w-6 cursor-pointer items-center justify-center rounded p-0.5 opacity-70 hover:opacity-100 focus-visible:outline-2 focus-visible:outline-ring">
            <X className="size-3" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Notice alert bar */}
      {notice && panelMode === "current" && (
        <div role="alert" className="w-full shrink-0 border-b border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {displayNotice}
        </div>
      )}

      {/* Main Content */}
      <main className="flex min-h-0 w-full flex-1 flex-col overflow-hidden lg:flex-row">
        {/* MODE 1: Current Active Conversation */}
        {panelMode === "current" && (
          <>
            {/* Message selection pane */}
            <section
              aria-label="消息选择"
              className={`${currentSubView === "messages" ? "flex" : "hidden"} min-h-0 w-full flex-1 flex-col lg:flex lg:max-w-sm lg:border-r lg:border-border`}
            >
              <div className="flex w-full shrink-0 items-center justify-between gap-1.5 border-b border-border bg-card px-3 py-1.5">
                <div className="flex items-center gap-0.5">
                  <Button variant="ghost" size="sm" className="h-6 px-2 text-[11px]" disabled={!totalCount} onClick={() => updateSelected(response?.messageIds || [])}>
                    全选
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    disabled={!messages.some((m) => m.role === "assistant")}
                    onClick={() => updateSelected(selectAssistantOnly({ messages, selectedIds: selected }).selectedIds)}
                  >
                    仅回复
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    disabled={!selected.length && Object.keys(excludedSegments).length === 0}
                    onClick={clearSelectionAndExclusions}
                  >
                    清空
                  </Button>
                </div>
                <button
                  type="button"
                  onClick={() => updateSubView("preview")}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border bg-secondary px-2.5 py-0.5 text-[11px] font-medium text-foreground hover:bg-accent lg:hidden"
                >
                  <Scissors className="size-3" />
                  <span>预览裁剪 {selected.length > 0 ? `(${selected.length})` : ""}</span>
                  <ArrowRight className="size-3" />
                </button>
              </div>

              <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overflow-x-hidden p-3">
                {response?.summaries.map((summary, index) => {
                  const checked = selected.includes(summary.id);
                  const isAssistant = summary.role === "assistant";
                  const msgExcludedCount = excludedSegments[summary.id]?.length ?? 0;
                  const toggleMessage = () =>
                    updateSelected((current) =>
                      current.includes(summary.id)
                        ? current.filter((item) => item !== summary.id)
                        : [...current, summary.id]
                    );

                  return (
                    <div
                      key={summary.id}
                      onClick={toggleMessage}
                      className={`flex cursor-pointer items-start gap-2.5 rounded-2xl border p-2.5 transition-all ${
                        checked
                          ? "border-primary/55 bg-selected shadow-xs ring-1 ring-primary/12"
                          : "border-border bg-card hover:border-input"
                      }`}
                    >
                      <Checkbox
                        className="mt-0.5"
                        checked={checked}
                        onClick={(e) => e.stopPropagation()}
                        onCheckedChange={toggleMessage}
                        aria-label={`选择第 ${index + 1} 条消息`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1.5 text-xs">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <span className="font-mono text-[11px] text-muted-foreground">#{index + 1}</span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                                isAssistant ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                              }`}
                            >
                              {roleDisplay(summary.role)}
                            </span>
                          </span>
                          {checked && (
                            <span className="flex shrink-0 items-center gap-1">
                              {msgExcludedCount > 0 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    scrollPreviewToMessage(summary.id);
                                  }}
                                  className="cursor-pointer rounded-full bg-destructive/10 px-1.5 py-0.5 text-[10px] font-medium text-destructive"
                                >
                                  -{msgExcludedCount}块
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  scrollPreviewToMessage(summary.id);
                                }}
                                className="cursor-pointer rounded-full px-1.5 py-0.5 text-[10.5px] text-muted-foreground hover:bg-secondary hover:text-foreground"
                              >
                                裁剪
                              </button>
                            </span>
                          )}
                        </div>
                        {summary.excerpt && (
                          <div className="mt-1 line-clamp-2 text-xs leading-5 text-muted-foreground">
                            {summary.excerpt}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}

                {!response && loading && (
                  <div className="flex h-40 items-center justify-center text-xs text-muted-foreground">正在读取当前对话…</div>
                )}
                {!response && !loading && !notice && (
                  <div className="flex h-40 items-center justify-center text-xs text-muted-foreground">未发现可导出的消息</div>
                )}
              </div>
            </section>
          </>
        )}

        {/* Keep MV3 sandbox iframe mounted in DOM (hidden when in library mode or messages subview) */}
        <section
          aria-label="预览"
          className={`${panelMode === "current" && currentSubView === "preview" ? "flex" : "hidden"} min-h-0 w-full flex-1 flex-col bg-background ${panelMode === "current" ? "lg:flex" : ""}`}
        >
          <div className="flex w-full shrink-0 items-center justify-between gap-2 border-b border-border bg-card px-3 py-1.5">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={() => updateSubView("messages")}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border bg-secondary px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-accent lg:hidden"
              >
                <ArrowLeft className="size-3" />
                <span>返回列表</span>
              </button>
              <span className="truncate text-xs font-medium text-foreground">预览裁剪</span>
              {selectedExcludedCount > 0 && (
                <span className="shrink-0 rounded-full bg-destructive/10 px-2 py-0.5 text-[10.5px] font-medium text-destructive">
                  已排除 {selectedExcludedCount} 块
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {(selectedExcludedCount > 0 || settings.hideExcludedBlocks) && (
                <button
                  type="button"
                  onClick={() => updateSettings({ hideExcludedBlocks: !settings.hideExcludedBlocks })}
                  className="cursor-pointer rounded-full border border-border bg-secondary px-2 py-0.5 text-[10.5px] font-medium text-foreground"
                >
                  {settings.hideExcludedBlocks ? "显示已排除" : "隐藏已排除"}
                </button>
              )}
              {selectedExcludedCount > 0 && (
                <button
                  type="button"
                  onClick={() => updateExcludedSegments({})}
                  className="cursor-pointer rounded-full border border-border bg-card px-2 py-0.5 text-[10.5px] text-foreground"
                >
                  恢复
                </button>
              )}
              <span className="text-[11px] text-muted-foreground">
                {previewLoading ? "加载中…" : `${selected.length} 条`}
              </span>
            </div>
          </div>
          <iframe
            ref={sandboxRef}
            src={sandboxUrl}
            onLoad={() => {
              sandboxReadyRef.current = true;
              setSandboxReady(true);
              if (previewDoc && selected.length && !pageBlocked) postToSandbox(previewDoc);
            }}
            title="选中消息预览"
            className="min-h-0 w-full flex-1 border-0 bg-background"
          />
        </section>

        {/* MODE 2: Batch Collectors */}
        {panelMode === "batch" && (
          <section aria-label="批量采集" className="flex min-h-0 w-full flex-1 flex-col overflow-y-auto bg-background p-3 space-y-3">
            {batchNotice && (
              <div className="rounded-xl border border-border bg-secondary/70 px-3 py-2 text-xs text-foreground">
                {batchNotice}
              </div>
            )}

            {/* Collapsible Batch Tool 1: Scan Open ChatGPT Tabs */}
            <div className="rounded-2xl border border-border bg-card">
              <button
                type="button"
                aria-expanded={tabsPanelOpen}
                onClick={() => setTabsPanelOpen((v) => !v)}
                className="flex w-full cursor-pointer items-center justify-between rounded-2xl px-3 py-2.5 text-xs font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="flex items-center gap-1.5">
                  {tabsPanelOpen ? <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" /> : <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />}
                  <Layers className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  <span>批量采集已打开的 ChatGPT 标签页</span>
                </span>
                <span className="text-[11px] font-normal text-muted-foreground">扫描当前窗口</span>
              </button>
              {tabsPanelOpen && (
                <div className="space-y-2 border-t border-border/70 p-3">
                  <div className="flex items-center justify-between text-[11px]">
                    <label htmlFor="batch-assistant-only" className="flex cursor-pointer items-center gap-1.5 text-muted-foreground">
                      <Checkbox id="batch-assistant-only" checked={batchAssistantOnly} onCheckedChange={(c) => setBatchAssistantOnly(Boolean(c))} />
                      <span>默认仅勾选助手回复</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => { void refreshOpenChatTabs(); }}
                      className="cursor-pointer text-muted-foreground hover:text-foreground"
                    >
                      重新扫描
                    </button>
                  </div>
                  {openChatTabs.length === 0 ? (
                    <p className="py-2 text-center text-[11px] text-muted-foreground">未检测到已打开的 ChatGPT 会话标签页</p>
                  ) : (
                    <>
                      <div className="max-h-36 space-y-1 overflow-y-auto">
                        {openChatTabs.map((tab) => (
                          <label key={tab.id} htmlFor={`batch-tab-${tab.id}`} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-xs hover:bg-muted/60">
                            <Checkbox
                              id={`batch-tab-${tab.id}`}
                              checked={selectedTabIds.includes(tab.id)}
                              onCheckedChange={() => setSelectedTabIds((cur) =>
                                cur.includes(tab.id) ? cur.filter((id) => id !== tab.id) : [...cur, tab.id]
                              )}
                            />
                            <span className="truncate text-foreground">{tab.title}</span>
                          </label>
                        ))}
                      </div>
                      <Button
                        variant="default"
                        size="sm"
                        className="w-full rounded-full"
                        disabled={isExporting || !selectedTabIds.length}
                        onClick={() => { void collectSelectedTabs(); }}
                      >
                        {studioState?.status === "connected"
                          ? `采集所选 ${selectedTabIds.length} 个标签页并发送到 Studio`
                          : `采集所选 ${selectedTabIds.length} 个标签页并导出源包`}
                      </Button>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Collapsible Batch Tool 2: Paste Multiple URLs */}
            <div className="rounded-2xl border border-border bg-card">
              <button
                type="button"
                aria-expanded={urlsPanelOpen}
                onClick={() => setUrlsPanelOpen((v) => !v)}
                className="flex w-full cursor-pointer items-center justify-between rounded-2xl px-3 py-2.5 text-xs font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="flex items-center gap-1.5">
                  {urlsPanelOpen ? <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" /> : <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />}
                  <Link2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  <span>粘贴多个会话链接批量抓取</span>
                </span>
                <span className="text-[11px] font-normal text-muted-foreground">复用登录态</span>
              </button>
              {urlsPanelOpen && (
                <div className="space-y-2 border-t border-border/70 p-3">
                  <Textarea
                    value={batchUrlsText}
                    onChange={(e) => setBatchUrlsText(e.target.value)}
                    aria-label="批量会话链接列表"
                    rows={3}
                    placeholder={"每行一条链接：\nhttps://chatgpt.com/c/xxxx\nhttps://chatgpt.com/c/yyyy"}
                    className="max-h-40 min-h-20 w-full resize-y rounded-xl bg-background p-2 font-mono text-[11px]"
                  />
                  <Button
                    variant="default"
                    size="sm"
                    className="w-full rounded-full"
                    disabled={isExporting || !batchUrlsText.trim()}
                    onClick={() => { void collectUrls(); }}
                  >
                    {studioState?.status === "connected" ? "抓取链接并发送到 Studio" : "抓取链接并导出源包"}
                  </Button>
                </div>
              )}
            </div>
          </section>
        )}
      </main>

      {/* Collapsible Export Settings Drawer (Current Mode only) */}
      {panelMode === "current" && settingsOpen && (
        <section aria-label="导出设置" className="w-full shrink-0 border-t border-border bg-card px-3 py-2.5 text-xs shadow-[0_-4px_16px_rgba(0,0,0,0.06)]">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-semibold text-foreground">单页快捷导出设置</span>
            <button
              type="button"
              onClick={() => setSettingsOpen(false)}
              className="cursor-pointer rounded-md p-1 text-muted-foreground hover:bg-secondary"
              aria-label="关闭导出设置"
            >
              <X className="size-3.5" />
            </button>
          </div>
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-1 rounded-full bg-muted p-0.5" role="group" aria-label="文件拆分模式">
              <button
                type="button"
                aria-pressed={settings.splitMode === "single"}
                onClick={() => updateSettings({ splitMode: "single" })}
                className={`cursor-pointer rounded-full px-2 py-1 text-[11.5px] font-medium focus-visible:outline-2 focus-visible:outline-ring ${
                  settings.splitMode === "single" ? "bg-tab-active text-foreground shadow-xs" : "text-muted-foreground"
                }`}
              >
                合并单文件
              </button>
              <button
                type="button"
                aria-pressed={settings.splitMode === "per-message"}
                onClick={() => updateSettings({ splitMode: "per-message" })}
                className={`cursor-pointer rounded-full px-2 py-1 text-[11.5px] font-medium focus-visible:outline-2 focus-visible:outline-ring ${
                  settings.splitMode === "per-message" ? "bg-tab-active text-foreground shadow-xs" : "text-muted-foreground"
                }`}
              >
                每条独立文件
              </button>
            </div>
            {settings.splitMode === "per-message" && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-background/60 p-2">
                <NativeSelect
                  size="sm"
                  aria-label="单条消息文件命名方式"
                  className="flex-1 text-xs"
                  value={settings.perMessageNaming}
                  onChange={(e) => updateSettings({ perMessageNaming: e.target.value as PerMessageNaming })}
                >
                  <NativeSelectOption value="index-title">序号 + 标题</NativeSelectOption>
                  <NativeSelectOption value="index-role">序号 + 角色</NativeSelectOption>
                  <NativeSelectOption value="title-only">仅标题</NativeSelectOption>
                </NativeSelect>
                <label htmlFor="sidepanel-include-index" className="flex shrink-0 cursor-pointer items-center gap-1.5 text-[11px]">
                  <Checkbox id="sidepanel-include-index" checked={settings.includeIndex} onCheckedChange={(c) => updateSettings({ includeIndex: Boolean(c) })} />
                  <span>目录页</span>
                </label>
              </div>
            )}
            <label htmlFor="sidepanel-reset-selection" className="flex cursor-pointer items-center justify-between gap-2">
              <span className="text-[11.5px] text-foreground">导出完成后自动重置选择</span>
              <Checkbox id="sidepanel-reset-selection" checked={settings.resetSelectionAfterExport} onCheckedChange={(c) => updateSettings({ resetSelectionAfterExport: Boolean(c) })} />
            </label>
          </div>
        </section>
      )}

      {/* Mode-Aware Uncluttered Footer */}
      <footer className="w-full shrink-0 border-t border-border bg-card px-3 py-2.5 space-y-2">
        {exportProgress && (
          <Progress
            value={exportProgress.stage === "fetching" ? null : progressPercent}
            max={100}
            className="gap-1.5"
          >
            <ProgressLabel className="truncate text-[11px] font-normal text-muted-foreground">
              {exportProgress.label}
            </ProgressLabel>
            <ProgressValue className="shrink-0 font-mono text-[11px]">
              {() => `${progressPercent}%`}
            </ProgressValue>
          </Progress>
        )}

        {panelMode === "current" ? (
          <div className="space-y-2">
            {studioState?.status === "connected" && (
              <Button
                variant="default"
                className="w-full gap-1.5 rounded-full"
                disabled={pageBlocked || !selected.length || isExporting}
                onClick={() => { void sendCurrentToStudio(); }}
              >
                <Send className="size-3.5" aria-hidden="true" />
                <span>{isExporting ? "处理中…" : `发送到 Studio${selected.length > 0 ? `（已选 ${selected.length} 条）` : ""}`}</span>
              </Button>
            )}
            <div className="flex min-w-0 items-center gap-1.5">
              <NativeSelect
                className="min-w-0 flex-1 text-xs"
                value={format}
                disabled={isExporting}
                onChange={(e) => setFormat(e.target.value as ExportFormat)}
                aria-label="单页导出格式"
              >
                <NativeSelectOption value="html-package">HTML 资源包</NativeSelectOption>
                <NativeSelectOption value="markdown-package">Markdown 资源包</NativeSelectOption>
                <NativeSelectOption value="mdx-package">MDX 资源包</NativeSelectOption>
                <NativeSelectOption value="markdown">Markdown</NativeSelectOption>
                <NativeSelectOption value="source-package">原始素材包 (-source.zip)</NativeSelectOption>
              </NativeSelect>
              <Button
                variant={settingsOpen || settings.splitMode === "per-message" ? "secondary" : "outline"}
                size="default"
                aria-expanded={settingsOpen}
                className="shrink-0 rounded-full px-2.5 text-xs"
                disabled={isExporting}
                onClick={() => setSettingsOpen((v) => !v)}
                title="单页导出设置"
                aria-label="单页导出设置"
              >
                <Settings2 className="size-3.5" aria-hidden="true" />
              </Button>
              <Button
                variant={studioState?.status === "connected" ? "outline" : "default"}
                size="default"
                className="shrink-0 gap-1 rounded-full px-4 text-xs"
                disabled={pageBlocked || !selected.length || isExporting}
                onClick={download}
              >
                <Download className="size-3.5" aria-hidden="true" />
                <span>{isExporting ? "处理中…" : "导出"}</span>
              </Button>
            </div>
          </div>
        ) : (
          <p className="text-center text-[11px] text-muted-foreground">
            {studioState?.status === "connected"
              ? `已连接 ${studioState.activeProfile.name}，批量采集将直接推送入库`
              : "Studio 未连接时将自动导出 -source.zip 源包作为离线备份"}
          </p>
        )}
      </footer>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
