import { memo, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  Archive,
  ArrowLeft,
  ExternalLink,
  Library,
  Search,
  Trash2,
  Upload
} from "lucide-react";
import type { Message, MessageRole, SourceConversation } from "@core/contracts";
import { extractMessageTitle } from "@core/bundle";
import { messageToContentBlocks } from "@refolio/core/conversation-preview";
import { buildAssetUrlMap, hydrateContentBlocksWithAssets } from "../loaders/importer";
import { Button } from "@refolio/ui/components/button";
import { Input } from "@refolio/ui/components/input";
import { Skeleton } from "@refolio/ui/components/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@refolio/ui/components/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@refolio/ui/components/tooltip";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ImportStatusCard } from "../components/ImportStatusCard";
import { SourceMessageOutline } from "../components/SourceMessageOutline";
import { PreviewSlot, StudioDocumentPreview } from "../components/StudioDocumentPreview";
import { StudioPaneDivider } from "../components/StudioPaneDivider";
import { clampPaneWidth, SOURCE_PANE, usePaneContainerWidth, usePaneWidthPreference } from "../lib/pane-width";
import { cn } from "../lib/utils";
import type { ImportProgress, ImportReport, StudioSnapshotStatus } from "../state/useStudioStore";

type SourcesViewProps = {
  visible: boolean;
  sources: SourceConversation[];
  selectedSourceId?: string;
  snapshotStatus: StudioSnapshotStatus;
  importProgress: ImportProgress | null;
  importReport: ImportReport | null;
  onReloadSnapshot: () => Promise<void>;
  onSelectSource: (sourceId: string) => void;
  onTriggerImport: () => void;
  onRetryImport: () => void;
  onDismissImportReport: () => void;
  onExportSourcesPack: () => void;
  onCreateProjectFromSource: (source: SourceConversation) => void;
  onDeleteSource: (sourceId: string) => void;
};

type MessageFilter = "all" | "assistant" | "user";
const SOURCE_READER_MIN_WIDTH = 360;
const EMPTY_MESSAGE_LABELS: Record<MessageFilter, string> = {
  all: "没有消息",
  assistant: "没有助手回复",
  user: "没有用户消息",
};
const MESSAGE_ROLE_LABELS: Record<MessageRole, string> = {
  user: "用户消息",
  assistant: "助手回复",
  system: "系统消息",
  unknown: "其他消息",
};

const SourceMessageBody = memo(function SourceMessageBody({
  message,
  assetUrlMap,
}: {
  message: Message;
  assetUrlMap: Record<string, string>;
}) {
  const contentBlocks = hydrateContentBlocksWithAssets(messageToContentBlocks(message), assetUrlMap);
  return (
    <div className="studio-block-preview">
      <StudioDocumentPreview blocks={contentBlocks} />
    </div>
  );
});

const SourceMessageArticle = memo(function SourceMessageArticle({
  message,
  assetUrlMap,
  hidden,
}: {
  message: Message;
  assetUrlMap: Record<string, string>;
  hidden: boolean;
}) {
  const isUser = message.role === "user";
  const isInteractive = !isUser && Boolean(message.interactive?.code);
  const deferBody = isInteractive || (!isUser && (
    message.blocks.length > 4 || message.blocks.some((block) => block.type === "markdown" && block.value.length > 2500)
  ));
  const body = <SourceMessageBody message={message} assetUrlMap={assetUrlMap} />;
  return (
    <article
      hidden={hidden}
      data-source-user-message={isUser && !hidden ? message.id : undefined}
      tabIndex={isUser ? -1 : undefined}
      aria-label={MESSAGE_ROLE_LABELS[message.role]}
      className={cn(
        "min-w-0 break-anywhere",
        isUser && "w-fit max-w-4/5 self-end rounded-2xl bg-muted/60 px-4 py-3 focus-visible:outline-2 focus-visible:outline-ring sm:px-5"
      )}
    >
      {deferBody ? <PreviewSlot estimatedHeight={isInteractive ? 640 : 320}>{body}</PreviewSlot> : body}
    </article>
  );
});

function SourceMessageSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-7">
      <Skeleton className="h-10 w-2/5 min-w-24 self-end rounded-2xl motion-reduce:animate-none" />
      <div className="flex flex-col gap-2.5">
        <Skeleton className="h-4 w-full motion-reduce:animate-none" />
        <Skeleton className="h-4 w-11/12 motion-reduce:animate-none" />
        <Skeleton className="h-4 w-2/3 motion-reduce:animate-none" />
      </div>
    </div>
  );
}

export function SourcesView({
  visible,
  sources,
  selectedSourceId,
  snapshotStatus,
  importProgress,
  importReport,
  onReloadSnapshot,
  onSelectSource,
  onTriggerImport,
  onRetryImport,
  onDismissImportReport,
  onExportSourcesPack,
  onCreateProjectFromSource,
  onDeleteSource,
}: SourcesViewProps) {
  const [search, setSearch] = useState("");
  const [messageFilter, setMessageFilter] = useState<MessageFilter>("all");
  const [pendingDelete, setPendingDelete] = useState<SourceConversation | null>(null);
  const [showListOnNarrow, setShowListOnNarrow] = useState(!selectedSourceId);
  const searchRef = useRef<HTMLInputElement>(null);
  const sourceListId = useId();
  const { ref: workspaceRef, width: workspaceWidth } = usePaneContainerWidth();
  const listPreference = usePaneWidthPreference(SOURCE_PANE);
  const listMax = clampPaneWidth(workspaceWidth - SOURCE_READER_MIN_WIDTH, SOURCE_PANE.min, SOURCE_PANE.max);
  const defaultListWidth = clampPaneWidth(workspaceWidth * 0.34, 256, 288);
  const listWidth = clampPaneWidth(listPreference.preview ?? listPreference.preferred ?? defaultListWidth, SOURCE_PANE.min, listMax);
  const backRef = useRef<HTMLButtonElement>(null);
  const readerRef = useRef<HTMLElement>(null);
  const previousShowListOnNarrow = useRef(showListOnNarrow);

  const filteredSources = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sources.filter((s) => {
      if (!q) return true;
      return (
        (s.document.title || "").toLowerCase().includes(q) ||
        s.document.messages.some((m) => extractMessageTitle(m).toLowerCase().includes(q))
      );
    });
  }, [sources, search]);

  const activeSource = useMemo(() => {
    if (selectedSourceId) {
      const exact = sources.find((s) => s.id === selectedSourceId);
      if (exact) return exact;
    }
    return filteredSources[0] || sources[0] || null;
  }, [selectedSourceId, filteredSources, sources]);

  const loadingLibrary = snapshotStatus === "loading" && sources.length === 0;
  const deferredSource = useDeferredValue(activeSource, null);
  const readerSource = deferredSource?.id === activeSource?.id ? deferredSource : null;
  const loadingReader = Boolean(activeSource && !readerSource);
  const readerAssets = readerSource?.document.assets;
  const assetUrlMap = useMemo(() => buildAssetUrlMap(readerAssets ?? []), [readerAssets]);
  const activeSourceId = activeSource?.id;
  const lastReadSourceId = useRef(activeSourceId);
  const lastReaderSourceId = useRef(activeSourceId);
  const lastSelectedSourceId = useRef(selectedSourceId);

  useEffect(() => {
    if (!visible) return;
    if (importProgress && !selectedSourceId && lastReadSourceId.current) {
      // Pin the implicit selection before newly imported sources can reorder the list.
      lastSelectedSourceId.current = lastReadSourceId.current;
      onSelectSource(lastReadSourceId.current);
      return;
    }
    if (!importProgress) lastReadSourceId.current = activeSourceId;
    if (selectedSourceId !== lastSelectedSourceId.current) {
      lastSelectedSourceId.current = selectedSourceId;
      if (selectedSourceId) setShowListOnNarrow(false);
    }
  }, [activeSourceId, importProgress, onSelectSource, selectedSourceId, visible]);

  useEffect(() => {
    if (!visible || lastReaderSourceId.current === activeSourceId) return;
    lastReaderSourceId.current = activeSourceId;
    if (readerRef.current) readerRef.current.scrollTop = 0;
  }, [activeSourceId, visible]);

  useLayoutEffect(() => {
    if (!visible || previousShowListOnNarrow.current === showListOnNarrow) return;
    previousShowListOnNarrow.current = showListOnNarrow;
    const target = showListOnNarrow ? searchRef.current : backRef.current;
    if (target?.offsetWidth) target.focus({ preventScroll: true });
  }, [showListOnNarrow, visible]);

  useLayoutEffect(() => {
    if (visible) return;
    setPendingDelete(null);
    readerRef.current?.querySelectorAll<HTMLDialogElement>("dialog[open]").forEach((dialog) => dialog.close());
  }, [visible]);

  const displayedMessages = useMemo(() => {
    if (!readerSource) return [];
    const messages = readerSource.document.messages;
    return messageFilter === "all" ? messages : messages.filter((msg) => msg.role === messageFilter);
  }, [readerSource, messageFilter]);

  function selectSource(sourceId: string) {
    onSelectSource(sourceId);
    setShowListOnNarrow(false);
  }

  const importLabel = importProgress ? "导入中…" : "导入";
  const importStatus = (importProgress || importReport) && (
    <ImportStatusCard
      progress={importProgress}
      report={importReport}
      onRetry={onRetryImport}
      onDismiss={onDismissImportReport}
    />
  );

  return (
    <div
      ref={workspaceRef}
      inert={!visible}
      className={cn(
        "studio-sources flex min-h-0 flex-1 flex-col overflow-hidden bg-background",
        !visible && "invisible pointer-events-none absolute inset-0 [content-visibility:hidden]"
      )}
    >
      {(loadingLibrary || loadingReader) && (
        <span className="sr-only" role="status">{loadingLibrary ? "正在加载素材库" : "正在加载会话正文"}</span>
      )}
      {sources.length === 0 && !loadingLibrary ? (
        <div className="studio-scroll-region min-h-0 flex-1 overflow-y-auto px-4 pb-6 sm:px-7">
          <div aria-hidden="true" className="wails-drag-bar -mx-4 h-6 sm:-mx-7" />
          <div className="mx-auto flex max-w-(--studio-page-width) flex-col gap-6">
            <header className="wails-drag-bar flex flex-wrap items-center justify-between gap-3">
              <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">素材库</h1>
            </header>
            {importStatus || (snapshotStatus === "error" ? (
              <section className="flex flex-col items-center gap-3 rounded-xl border border-(--studio-chrome-border) px-4 py-12 text-center">
                <h2 role="alert" className="text-lg font-semibold tracking-tight">素材库加载失败</h2>
                <Button variant="outline" onClick={() => { void onReloadSnapshot(); }}>重试</Button>
              </section>
            ) : <section className="flex flex-col items-center gap-3 rounded-xl border border-(--studio-chrome-border) px-4 py-12 text-center">
              <Library className="size-7 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
              <h2 className="text-lg font-semibold tracking-tight">还没有素材</h2>
              <p className="text-sm leading-relaxed text-muted-foreground">
                从 Chrome 扩展推送会话，或将导出的会话包拖入窗口。
              </p>
              <Button onClick={onTriggerImport}>导入素材</Button>
            </section>)}
          </div>
        </div>
      ) : (
        <div
          className="studio-source-body flex min-h-0 flex-1 overflow-hidden"
          data-pane={showListOnNarrow || (!activeSource && !loadingLibrary) ? "list" : "reader"}
        >
          <aside
            id={sourceListId}
            aria-label="素材会话列表"
            className="studio-source-list relative flex h-full shrink-0 flex-col border-e border-(--studio-chrome-border) bg-sidebar/50"
            style={workspaceWidth ? { "--studio-source-list-width": `${listWidth}px` } as CSSProperties : undefined}
          >
            <header className="wails-drag-bar studio-scroll-header flex min-h-8 shrink-0 flex-wrap items-center justify-between gap-2 px-2 pt-6 pb-4">
              <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">素材库</h1>
              <div className="flex shrink-0 items-center gap-1">
                <Tooltip>
                  <TooltipTrigger render={<Button variant="ghost" size="icon" onClick={onExportSourcesPack} disabled={loadingLibrary} aria-label="备份全库" />}>
                    <Archive aria-hidden="true" />
                  </TooltipTrigger>
                  <TooltipContent side="bottom">备份全库</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger render={
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={onTriggerImport}
                      disabled={Boolean(importProgress)}
                      aria-label={importLabel}
                    />
                  }>
                    <Upload aria-hidden="true" />
                  </TooltipTrigger>
                  <TooltipContent side="bottom">{importLabel}</TooltipContent>
                </Tooltip>
              </div>
            </header>
            <div className="studio-scroll-header flex flex-col gap-3 border-b border-(--studio-chrome-border) px-2 pb-3">
              {importStatus}
              <search className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  ref={searchRef}
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索会话或消息"
                  aria-label="搜索素材会话"
                  disabled={loadingLibrary}
                  className="w-full bg-background pl-9"
                />
              </search>
            </div>

            <div
              aria-busy={loadingLibrary || undefined}
              className="studio-scroll-region flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2"
            >
              {loadingLibrary ? (
                <div aria-hidden="true" className="flex flex-col gap-1">
                  {[70, 54, 78].map((width) => (
                    <div key={width} className="flex flex-col gap-2 px-2.5 py-2.5">
                      <Skeleton className="h-4 motion-reduce:animate-none" style={{ width: `${width}%` }} />
                      <Skeleton className="h-3 w-1/4 motion-reduce:animate-none" />
                    </div>
                  ))}
                </div>
              ) : filteredSources.length === 0 ? (
                <p role="status" className="px-3 py-8 text-center text-sm text-muted-foreground">找不到匹配的会话</p>
              ) : (
                filteredSources.map((src) => {
                  const isActive = activeSource?.id === src.id;

                  return (
                    <button
                      key={src.id}
                      type="button"
                      aria-current={isActive ? "true" : undefined}
                      onClick={() => selectSource(src.id)}
                      className={`w-full shrink-0 cursor-pointer rounded-lg px-2.5 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                        isActive
                          ? "bg-accent text-accent-foreground"
                          : "text-foreground/85 hover:bg-sidebar-accent"
                      }`}
                    >
                      <div className="line-clamp-2 text-sm font-medium leading-snug">
                        {src.document.title || src.id}
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                        <span>{src.document.messages.length} 条消息</span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
            {listMax > SOURCE_PANE.min && (
              <StudioPaneDivider
                paneId={sourceListId}
                label="调整素材列表宽度"
                edge="end"
                width={listWidth}
                min={SOURCE_PANE.min}
                max={listMax}
                onPreview={listPreference.setPreview}
                onSave={listPreference.save}
                className="studio-source-pane-divider"
              />
            )}
          </aside>

          {visible && readerSource && (
            <SourceMessageOutline
              key={readerSource.id}
              messages={readerSource.document.messages}
              displayedMessages={displayedMessages}
              readerRef={readerRef}
              onRevealMessages={() => setMessageFilter("all")}
            />
          )}

          <section
            ref={readerRef}
            aria-label="素材会话详情"
            aria-busy={loadingLibrary || loadingReader || undefined}
            className="studio-source-reader studio-scroll-region min-h-0 min-w-0 flex-1 overflow-y-auto bg-background px-4 pb-6 sm:px-7"
          >
            <div aria-hidden="true" className="wails-drag-bar -mx-4 h-6 sm:-mx-7" />
            {importStatus && <div className="studio-source-reader-import">{importStatus}</div>}
            {loadingLibrary && (
              <div aria-hidden="true" className="mx-auto flex max-w-(--studio-reading-width) flex-col gap-5">
                <div className="flex flex-col gap-3 border-b border-(--studio-chrome-border) pb-4">
                  <Skeleton className="h-7 w-2/5 motion-reduce:animate-none" />
                  <Skeleton className="h-3 w-1/4 motion-reduce:animate-none" />
                  <Skeleton className="h-7 w-36 motion-reduce:animate-none" />
                </div>
                <SourceMessageSkeleton />
              </div>
            )}
            {activeSource && (
              <div className="mx-auto flex max-w-(--studio-reading-width) flex-col gap-5">
                <header className="flex flex-col gap-4 border-b border-(--studio-chrome-border) pb-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-[1_1_16rem] flex-col gap-2">
                      <div className="wails-drag-bar flex min-w-0 items-start gap-2">
                        <Tooltip>
                          <TooltipTrigger render={
                            <Button
                              ref={backRef}
                              variant="ghost"
                              size="icon"
                              className="studio-source-back"
                              onClick={() => setShowListOnNarrow(true)}
                              aria-label="返回素材列表"
                            />
                          }>
                            <ArrowLeft aria-hidden="true" />
                          </TooltipTrigger>
                          <TooltipContent side="bottom">返回素材列表</TooltipContent>
                        </Tooltip>
                        <h2 className="min-w-0 text-xl font-semibold tracking-tight break-anywhere sm:text-2xl">
                          {activeSource.document.title || activeSource.id}
                        </h2>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
                        <span>{activeSource.document.messages.length} 条消息</span>
                        <span>导入于 {new Date(activeSource.importedAt).toLocaleString()}</span>
                        {activeSource.document.sourceUrl && /^https?:\/\//i.test(activeSource.document.sourceUrl) && (
                          <a
                            href={activeSource.document.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline"
                          >
                            查看原对话
                            <ExternalLink className="size-3" aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    </div>
                    <div className="ms-auto flex shrink-0 items-center gap-1">
                      <Button variant="outline" onClick={() => onCreateProjectFromSource(activeSource)}>创建项目</Button>
                      <Tooltip>
                        <TooltipTrigger render={
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => setPendingDelete(activeSource)}
                            aria-label="删除素材"
                            aria-haspopup="dialog"
                          />
                        }>
                          <Trash2 aria-hidden="true" />
                        </TooltipTrigger>
                        <TooltipContent side="bottom">删除素材</TooltipContent>
                      </Tooltip>
                    </div>
                  </div>

                  <ToggleGroup
                    size="sm"
                    spacing={0}
                    variant="outline"
                    aria-label="筛选消息视图"
                    value={[messageFilter]}
                    onValueChange={([value]) => {
                      if (value === "all" || value === "assistant" || value === "user") {
                        setMessageFilter(value);
                      }
                    }}
                  >
                    <ToggleGroupItem value="all">全部</ToggleGroupItem>
                    <ToggleGroupItem value="assistant">仅助手</ToggleGroupItem>
                    <ToggleGroupItem value="user">仅用户</ToggleGroupItem>
                  </ToggleGroup>
                </header>

                <div key={readerSource?.id} className="flex min-w-0 flex-col gap-6 sm:gap-8">
                  {loadingReader && <SourceMessageSkeleton />}
                  {!loadingReader && displayedMessages.length === 0 && (
                    <div role="status" className="px-4 py-12 text-center text-sm text-muted-foreground">
                      {EMPTY_MESSAGE_LABELS[messageFilter]}
                    </div>
                  )}
                  {readerSource?.document.messages.map((message) => (
                    <SourceMessageArticle
                      key={message.id}
                      message={message}
                      assetUrlMap={assetUrlMap}
                      hidden={messageFilter !== "all" && message.role !== messageFilter}
                    />
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      <ConfirmDialog
        open={visible && pendingDelete !== null}
        title="删除素材？"
        message={pendingDelete
          ? `《${pendingDelete.document.title || pendingDelete.id}》将从素材库删除。此操作无法撤销。`
          : ""}
        confirmLabel="删除"
        cancelLabel="取消"
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) onDeleteSource(pendingDelete.id);
          setPendingDelete(null);
        }}
      />
    </div>
  );
}
