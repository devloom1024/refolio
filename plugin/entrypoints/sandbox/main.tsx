import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { ConversationDocument, MessageExclusions } from "@core/contracts";
import { DilControlsProvider } from "@refolio/core/dil";
import { DIL_RUNTIME_CSS } from "@refolio/core/dil/styles";
import { splitDilToIdiomaticMdx, type MdxSplitResult, type SplitTarget } from "@core/mdx-splitter";
import { clearMessageExclusions, toggleMessageExclusion } from "@core/segments";
import { LONG_TASK_BUDGET_MS, yieldToMain } from "@core/yield";
import { ConversationPreview, EXPORT_PAGE_CSS, type PreviewTrimConfig } from "@refolio/core/conversation-preview";
import { shadcnDilControls } from "@refolio/ui/dil-controls";
import "@refolio/ui/styles.css";

type SandboxMessage =
  | {
    type: "RENDER_PREVIEW";
    document: ConversationDocument;
    exclusions?: MessageExclusions;
    showTrimControls?: boolean;
    hideExcluded?: boolean;
  }
  | {
    type: "UPDATE_TRIM_STATE";
    exclusions: MessageExclusions;
    showTrimControls: boolean;
    hideExcluded: boolean;
  }
  | { type: "SCROLL_TO_MESSAGE"; messageId: string }
  | { type: "CLEAR_PREVIEW"; message?: string }
  | {
    type: "SPLIT_MDX";
    requestId: string;
    document: ConversationDocument;
    target?: SplitTarget;
    extractSvgFiles?: boolean;
    assetPrefix?: string;
  };

function SandboxApp() {
  const [doc, setDoc] = useState<ConversationDocument | null>(null);
  const [exclusions, setExclusions] = useState<MessageExclusions>({});
  const [showTrimControls, setShowTrimControls] = useState(true);
  const [hideExcluded, setHideExcluded] = useState(false);
  const [emptyMessage, setEmptyMessage] = useState("请在消息列表中勾选需要导出的消息");
  const parentOriginRef = useRef("*");

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (window.parent && window.parent !== window && event.source !== window.parent) return;
      if (event.origin && event.origin !== "null") {
        parentOriginRef.current = event.origin;
      }
      const payload = event.data as SandboxMessage | undefined;
      if (!payload || typeof payload !== "object") return;
      if (payload.type === "RENDER_PREVIEW" && payload.document) {
        setDoc(payload.document);
        if (payload.exclusions !== undefined) setExclusions(payload.exclusions);
        if (typeof payload.showTrimControls === "boolean") setShowTrimControls(payload.showTrimControls);
        if (typeof payload.hideExcluded === "boolean") setHideExcluded(payload.hideExcluded);
        return;
      }
      if (payload.type === "UPDATE_TRIM_STATE") {
        setExclusions(payload.exclusions || {});
        setShowTrimControls(Boolean(payload.showTrimControls));
        setHideExcluded(Boolean(payload.hideExcluded));
        return;
      }
      if (payload.type === "SCROLL_TO_MESSAGE" && payload.messageId) {
        const target = Array.from(document.querySelectorAll<HTMLElement>("[data-message-id]"))
          .find((el) => el.getAttribute("data-message-id") === payload.messageId);
        const reduceMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        target?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
        return;
      }
      if (payload.type === "CLEAR_PREVIEW") {
        setDoc(null);
        setEmptyMessage(payload.message || "请在消息列表中勾选需要导出的消息");
        return;
      }
      if (payload.type === "SPLIT_MDX" && payload.requestId && payload.document) {
        const target: SplitTarget = payload.target || "mdx";
        const extractSvgFiles = payload.extractSvgFiles ?? true;
        const assetPrefix = payload.assetPrefix ?? "./";
        const requestId = payload.requestId;
        const messages = payload.document.messages || [];
        void (async () => {
          const results: Record<string, MdxSplitResult | null> = {};
          let nextWidgetIndex = 1;
          let deadline = performance.now() + LONG_TASK_BUDGET_MS;
          for (const message of messages) {
            if (message.interactive?.kind === "dil" && message.interactive.code) {
              const split = splitDilToIdiomaticMdx(message.id, message.interactive, {
                target,
                widgetStartIndex: nextWidgetIndex,
                extractSvgFiles,
                assetPrefix
              });
              results[message.id] = split;
              if (split) nextWidgetIndex += split.widgetAssets.length;
              if (performance.now() >= deadline) {
                await yieldToMain();
                deadline = performance.now() + LONG_TASK_BUDGET_MS;
              }
            }
          }
          if (window.parent && window.parent !== window) {
            window.parent.postMessage({ type: "SPLIT_MDX_RESULT", requestId, results }, parentOriginRef.current);
          }
        })();
      }
    };

    window.addEventListener("message", onMessage);
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: "PREVIEW_SANDBOX_READY" }, "*");
    }
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const handleToggleSegment = useCallback((messageId: string, segmentIndex: number) => {
    setExclusions((current) => toggleMessageExclusion(current, messageId, segmentIndex));
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: "TOGGLE_SEGMENT_EXCLUSION", messageId, segmentIndex }, parentOriginRef.current);
    }
  }, []);

  const handleResetMessage = useCallback((messageId: string) => {
    setExclusions((current) => clearMessageExclusions(current, messageId));
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: "RESET_MESSAGE_EXCLUSIONS", messageId }, parentOriginRef.current);
    }
  }, []);

  const trimConfig = useMemo<PreviewTrimConfig>(() => ({
    enabled: showTrimControls,
    hideExcluded,
    exclusions,
    onToggleSegment: handleToggleSegment,
    onResetMessage: handleResetMessage
  }), [showTrimControls, hideExcluded, exclusions, handleToggleSegment, handleResetMessage]);

  return (
    <>
      <style>{`${DIL_RUNTIME_CSS}\n${EXPORT_PAGE_CSS}`}</style>
      {doc && doc.messages.length > 0 ? (
        <DilControlsProvider controls={shadcnDilControls}>
          <ConversationPreview doc={doc} compact trimConfig={trimConfig} />
        </DilControlsProvider>
      ) : (
        <div className="export-empty">
          <span>{emptyMessage}</span>
        </div>
      )}
    </>
  );
}

createRoot(document.getElementById("root")!).render(<SandboxApp />);
