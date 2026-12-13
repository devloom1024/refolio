import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  ChevronRight,
  FilePlus2,
  Library,
  MoreHorizontal,
  Plus,
  Search,
  X
} from "lucide-react";
import type { SourceConversation } from "@core/contracts";
import { extractMessageTitle } from "@core/bundle";
import { Button } from "@refolio/ui/components/button";
import { Collapsible, CollapsibleContent } from "@refolio/ui/components/collapsible";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@refolio/ui/components/dropdown-menu";
import { Input } from "@refolio/ui/components/input";
import { cn } from "../lib/utils";

type SourceInsertDrawerProps = {
  sources: SourceConversation[];
  activePageId: string | null;
  onClose: () => void;
  onOpenFullLibrary: (sourceId?: string) => void;
  onAddMessageToCurrentPage: (source: SourceConversation, messageId: string) => void;
  onAddMessageAsNewPage: (source: SourceConversation, messageId: string) => void;
};

export function SourceInsertDrawer({
  sources,
  activePageId,
  onClose,
  onOpenFullLibrary,
  onAddMessageToCurrentPage,
  onAddMessageAsNewPage
}: SourceInsertDrawerProps) {
  const [search, setSearch] = useState("");
  const [expandedSourceIds, setExpandedSourceIds] = useState<Record<string, boolean>>({});

  const filteredSources = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sources;
    return sources.filter((s) =>
      (s.document.title || "").toLowerCase().includes(q) ||
      s.document.messages.some((m) => extractMessageTitle(m).toLowerCase().includes(q))
    );
  }, [sources, search]);

  const toggleExpand = (id: string) => {
    setExpandedSourceIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <aside
      aria-label="插入素材选择器"
      className="flex h-full min-w-0 flex-col bg-background"
    >
      {/* Header */}
      <div className="studio-scroll-header flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <div className="flex min-w-0 items-center gap-2">
          <Library className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
          <span className="truncate text-xs font-semibold text-foreground">
            插入素材
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onOpenFullLibrary()}
            title="在全局素材库中完整阅读与管理"
            className="inline-flex h-6 cursor-pointer items-center gap-0.5 rounded-md px-1.5 text-[11px] font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span>素材库</span>
            <ArrowUpRight className="size-3" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="收起插入面板"
            aria-label="收起插入面板"
            className="inline-flex h-6.5 w-6.5 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Search */}
      <div className="studio-scroll-header shrink-0 border-b border-sidebar-border px-3 py-2.5">
        <search className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索素材会话或消息标题…"
            aria-label="搜索要插入的素材"
            className="h-7.5 w-full bg-background pl-8 text-xs"
          />
        </search>
      </div>

      {/* Source list */}
      <div className="studio-scroll-region min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {filteredSources.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border px-4 py-10 text-center text-xs text-muted-foreground">
            {sources.length === 0
              ? "素材库为空。拖入导出的 -source.zip 或 .json 即可在此挑选消息插入。"
              : "找不到匹配的会话"}
          </div>
        ) : (
          filteredSources.map((src) => {
            const expanded = Boolean(expandedSourceIds[src.id]);

            return (
              <div key={src.id} className="rounded-lg border border-border bg-background">
                <div className="flex items-start justify-between gap-2 p-2.5">
                  <button
                    type="button"
                    onClick={() => toggleExpand(src.id)}
                    aria-expanded={expanded}
                    title={expanded ? "收起消息列表" : "展开挑选消息"}
                    className="min-w-0 flex-1 cursor-pointer rounded text-left focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="shrink-0 text-muted-foreground">
                        <ChevronRight
                          className={cn("size-3.5 transition-transform duration-180 motion-reduce:transition-none", expanded && "rotate-90")}
                          aria-hidden="true"
                        />
                      </span>
                      <span className="truncate text-xs font-medium text-foreground">
                        {src.document.title || src.id}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 pl-5 text-[10.5px] text-muted-foreground tabular-nums">
                      <span>{src.document.messages.length} 条消息</span>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-0.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => onOpenFullLibrary(src.id)}
                      title="在素材库中完整阅读"
                      aria-label={`在素材库中查看 ${src.document.title || src.id}`}
                      className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <ArrowUpRight className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <Collapsible open={expanded} onOpenChange={() => toggleExpand(src.id)}>
                  <CollapsibleContent className="studio-collapsible-panel">
                    <div className="space-y-1.5 border-t border-border/70 p-2">
                    {src.document.messages.map((msg) => {
                      const title = extractMessageTitle(msg).slice(0, 64);

                      return (
                        <div
                          key={msg.id}
                          className="rounded-md border border-border/60 bg-sidebar/40 p-2 text-xs transition-colors hover:border-border"
                        >
                          <div className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
                            <span className={msg.role === "assistant" ? "font-medium text-foreground" : ""}>
                              {msg.role === "user" ? "你" : "ChatGPT"}
                            </span>
                          </div>
                          <div className="mt-1 line-clamp-2 text-[11.5px] text-foreground">{title}</div>
                          <div className="mt-2 flex items-center gap-1">
                            {activePageId ? (
                              <>
                                <Button variant="secondary" size="xs" className="flex-1"
                                  onClick={() => onAddMessageToCurrentPage(src, msg.id)}>
                                  <Plus aria-hidden="true" />加入本页
                                </Button>
                                <DropdownMenu>
                                  <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" aria-label={`更多操作：${title}`} />}>
                                    <MoreHorizontal aria-hidden="true" />
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent align="end">
                                    <DropdownMenuItem onClick={() => onAddMessageAsNewPage(src, msg.id)}>
                                      <FilePlus2 aria-hidden="true" />独立建页
                                    </DropdownMenuItem>
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              </>
                            ) : (
                              <Button variant="secondary" size="xs" className="flex-1"
                                onClick={() => onAddMessageAsNewPage(src, msg.id)}>
                                <FilePlus2 aria-hidden="true" />独立建页
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
