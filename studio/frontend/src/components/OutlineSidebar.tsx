import { useId, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  Copy,
  Download,
  Eye,
  EyeOff,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  GripVertical,
  MoreHorizontal,
  Pencil,
  Plus,
  Sparkles,
  Trash2
} from "lucide-react";
import type { StudioMdxProject } from "../lib/workspace-project";
import { Button } from "@refolio/ui/components/button";
import { Collapsible, CollapsibleContent } from "@refolio/ui/components/collapsible";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from "@refolio/ui/components/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@refolio/ui/components/dropdown-menu";
import { Input } from "@refolio/ui/components/input";
import { Kbd } from "@refolio/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@refolio/ui/components/tooltip";
import { cn } from "../lib/utils";
import { StudioPaneDivider, type StudioPaneDividerProps } from "./StudioPaneDivider";

type OutlineSidebarProps = {
  open: boolean;
  width: number;
  divider?: Pick<StudioPaneDividerProps, "min" | "max" | "onPreview" | "onSave">;
  onToggle: () => void;
  project: StudioMdxProject;
  activePageId: string | null;
  sourceCount: number;
  canExport: boolean;
  onOpenExportModal: () => void;
  onSelectPage: (pageId: string) => void;
  onAddSection: (title: string) => void;
  onRenameSection: (sectionId: string, title: string) => void;
  onToggleSectionCollapsed: (sectionId: string) => void;
  onReorderSection: (fromIndex: number, toIndex: number) => void;
  onDeleteSection: (sectionId: string) => void;
  onAddPage: (sectionId: string, afterPageId?: string) => void;
  onRenamePage: (pageId: string, title: string) => void;
  onTogglePageDraft?: (pageId: string, nextDraft: boolean) => void;
  onDeletePage: (pageId: string) => void;
  onMovePage: (pageId: string, targetSectionId: string, targetIndex?: number) => void;
  onOpenQuickInit: () => void;
};

const OUTLINE_MENU_CLASS = "w-44 [&_[data-slot=dropdown-menu-item]]:text-xs/5 [&_[data-slot=context-menu-item]]:text-xs/5";

export function OutlineSidebar({
  open,
  width,
  divider,
  onToggle,
  project,
  activePageId,
  sourceCount,
  canExport,
  onOpenExportModal,
  onSelectPage,
  onAddSection,
  onRenameSection,
  onToggleSectionCollapsed,
  onReorderSection,
  onDeleteSection,
  onAddPage,
  onRenamePage,
  onTogglePageDraft,
  onDeletePage,
  onMovePage,
  onOpenQuickInit
}: OutlineSidebarProps) {
  const outlineId = useId();
  const toggleLabel = open ? "收起目录" : "展开目录";
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [sectionDraft, setSectionDraft] = useState("");
  const [editingPageId, setEditingPageId] = useState<string | null>(null);
  const [pageDraft, setPageDraft] = useState("");
  const [dragPageId, setDragPageId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ sectionId: string; index?: number } | null>(null);
  const lastOpenWidthRef = useRef(width > 0 ? width : 256);
  if (open && width > 0) {
    lastOpenWidthRef.current = width;
  }
  const expandedWidth = open && width > 0 ? width : lastOpenWidthRef.current;

  const commitSection = (sectionId: string) => {
    if (sectionDraft.trim()) onRenameSection(sectionId, sectionDraft.trim());
    setEditingSectionId(null);
  };

  const commitPage = (pageId: string) => {
    if (pageDraft.trim()) onRenamePage(pageId, pageDraft.trim());
    setEditingPageId(null);
  };

  return (
    <div
      data-side="left"
      data-open={open ? "true" : "false"}
      style={{ width: open ? expandedWidth : 0 }}
      className="studio-dock-pane z-1 max-w-[40%]"
    >
      <div className={cn(
        "absolute top-1.5 z-10 transition-[left,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
        open ? "left-full -translate-x-1/2" : "left-2 translate-x-0"
      )}>
        <Tooltip>
          <TooltipTrigger render={
            <Button
              variant="ghost"
              size="icon"
              className="rounded-full text-muted-foreground hover:bg-transparent aria-expanded:bg-transparent dark:hover:bg-transparent [&_svg:not([class*='size-'])]:size-2.75"
              aria-label={toggleLabel}
              aria-expanded={open}
              aria-controls={outlineId}
              onClick={onToggle}
            />
          }>
            <span className="pointer-events-none flex size-5.5 items-center justify-center rounded-full border border-(--studio-chrome-border) bg-background shadow-xs group-hover/button:bg-muted">
              <ChevronLeft
                className={cn("transition-transform duration-200 motion-reduce:transition-none", !open && "rotate-180")}
                aria-hidden="true"
              />
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <span>{toggleLabel}</span>
            <Kbd>⌘\</Kbd>
          </TooltipContent>
        </Tooltip>
      </div>

      <div className="studio-dock-pane-clip">
        <aside
          id={outlineId}
          aria-label="项目目录大纲"
          aria-hidden={!open || undefined}
          inert={!open}
          style={{ width: `${expandedWidth}px` }}
          className="studio-dock-pane-inner relative flex flex-col border-r border-(--studio-chrome-border) bg-background text-sidebar-foreground"
        >
        {/* Clean Outline Header */}
        <div className="studio-scroll-header flex h-11 shrink-0 items-center justify-between gap-2 border-b border-(--studio-chrome-border) px-4">
          <span className="shrink-0 text-xs font-semibold text-foreground">目录</span>
          <div className="flex shrink-0 items-center gap-0.5">
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    onClick={() => onAddSection(`分组 ${project.sections.length + 1}`)}
                    aria-label="新建分组"
                    className="flex h-6.5 w-6.5 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                  />
                }
              >
                <Plus className="size-3.5" aria-hidden="true" />
              </TooltipTrigger>
              <TooltipContent side="bottom">新建分组</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    disabled={sourceCount === 0}
                    onClick={onOpenQuickInit}
                    aria-label="从素材库生成目录"
                    className="flex h-6.5 w-6.5 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-primary focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-35"
                  />
                }
              >
                <Sparkles className="size-3.5" aria-hidden="true" />
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {sourceCount === 0 ? "请先导入会话到素材库" : "从素材库生成分组与页面"}
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="cursor-pointer text-muted-foreground"
                  aria-label="导出项目"
                  aria-haspopup="dialog"
                  disabled={!canExport}
                  onClick={onOpenExportModal}
                />
              }>
                <Download aria-hidden="true" />
              </TooltipTrigger>
              <TooltipContent side="bottom">导出项目</TooltipContent>
            </Tooltip>
          </div>
        </div>

        {/* Section -> Page Outline Tree */}
        <ContextMenu>
          <ContextMenuTrigger
            render={<div className="studio-scroll-region min-h-0 flex-1 space-y-2.5 overflow-y-auto px-2 py-2.5" />}
          >
          {project.sections.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-background/70 px-3.5 py-7 text-center">
              <p className="text-xs font-medium text-foreground">暂无章节目录</p>
              <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                新建分组开始撰写，或直接从素材库生成骨架
              </p>
              <div className="mt-3 flex flex-col gap-1.5">
                <Button size="sm" variant="secondary" className="h-7 gap-1.5 text-xs" onClick={() => onAddSection("分组 1")}>
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span>新建分组</span>
                </Button>
                {sourceCount > 0 && (
                  <Button size="sm" variant="outline" className="h-7 gap-1.5 text-xs" onClick={onOpenQuickInit}>
                    <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                    <span>从素材库生成</span>
                  </Button>
                )}
              </div>
            </div>
          ) : (
            project.sections.map((section, secIdx) => {
              const isSectionDrop = dropTarget?.sectionId === section.id && dropTarget.index === undefined;
              return (
                <div
                  key={section.id}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragPageId) setDropTarget({ sectionId: section.id });
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const id = e.dataTransfer.getData("text/plain") || dragPageId;
                    if (id) onMovePage(id, section.id, section.pages.length);
                    setDragPageId(null);
                    setDropTarget(null);
                  }}
                  className={`rounded-lg transition-colors ${
                    isSectionDrop ? "bg-accent/60 ring-1 ring-primary/40" : ""
                  }`}
                >
                  <ContextMenu>
                    <ContextMenuTrigger
                      render={<div className="studio-outline-row flex min-h-7 items-center gap-1 rounded-md ps-1.5 pe-1 hover:bg-sidebar-accent/55" />}
                    >
                    <button
                      type="button"
                      onClick={() => onToggleSectionCollapsed(section.id)}
                      aria-expanded={!section.collapsed}
                      className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                      aria-label={section.collapsed ? `展开分组 ${section.title}` : `折叠分组 ${section.title}`}
                    >
                      {section.collapsed ? <Folder className="size-3.5" aria-hidden="true" /> : <FolderOpen className="size-3.5" aria-hidden="true" />}
                    </button>

                    {editingSectionId === section.id ? (
                      <Input
                        autoFocus
                        value={sectionDraft}
                        onChange={(e) => setSectionDraft(e.target.value)}
                        onBlur={() => commitSection(section.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                            e.preventDefault();
                            commitSection(section.id);
                          }
                          if (e.key === "Escape") setEditingSectionId(null);
                        }}
                        aria-label="分组名称"
                        className="h-6 min-w-0 flex-1 px-1.5 text-xs font-semibold"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => onToggleSectionCollapsed(section.id)}
                        aria-expanded={!section.collapsed}
                        className="min-h-7 min-w-0 flex-1 cursor-pointer truncate rounded-md pe-1 text-start text-xs font-semibold text-foreground/90 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                      >
                        {section.title}
                      </button>
                    )}

                    {editingSectionId !== section.id && (
                      <div className="studio-outline-actions flex shrink-0 items-center gap-0.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => onAddPage(section.id)}
                          aria-label={`在 ${section.title} 新建页面`}
                          className="cursor-pointer text-muted-foreground"
                        >
                          <Plus aria-hidden="true" />
                        </Button>

                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                aria-label={`更多分组操作 ${section.title}`}
                                className="cursor-pointer text-muted-foreground"
                              />
                            }
                          >
                            <MoreHorizontal aria-hidden="true" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" sideOffset={4} className={OUTLINE_MENU_CLASS}>
                            <DropdownMenuItem
                              onClick={() => {
                                setEditingSectionId(section.id);
                                setSectionDraft(section.title);
                              }}
                            >
                              <Pencil className="size-3.5" aria-hidden="true" />
                              <span>重命名分组</span>
                            </DropdownMenuItem>
                            {secIdx > 0 && (
                              <DropdownMenuItem onClick={() => onReorderSection(secIdx, secIdx - 1)}>
                                <ArrowUp className="size-3.5" aria-hidden="true" />
                                <span>分组上移</span>
                              </DropdownMenuItem>
                            )}
                            {secIdx < project.sections.length - 1 && (
                              <DropdownMenuItem onClick={() => onReorderSection(secIdx, secIdx + 1)}>
                                <ArrowDown className="size-3.5" aria-hidden="true" />
                                <span>分组下移</span>
                              </DropdownMenuItem>
                            )}
                            {project.sections.length > 1 && (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  variant="destructive"
                                  onClick={() => onDeleteSection(section.id)}
                                >
                                  <Trash2 className="size-3.5" aria-hidden="true" />
                                  <span>删除分组</span>
                                </DropdownMenuItem>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    )}
                    </ContextMenuTrigger>
                    <ContextMenuContent className={OUTLINE_MENU_CLASS}>
                      <ContextMenuItem onClick={() => onAddPage(section.id)}>
                        <FilePlus2 className="size-3.5" aria-hidden="true" />
                        <span>新建页面</span>
                      </ContextMenuItem>
                      <ContextMenuItem
                        onClick={() => {
                          setEditingSectionId(section.id);
                          setSectionDraft(section.title);
                        }}
                      >
                        <Pencil className="size-3.5" aria-hidden="true" />
                        <span>重命名分组</span>
                      </ContextMenuItem>
                      <ContextMenuItem onClick={() => onToggleSectionCollapsed(section.id)}>
                        {section.collapsed
                          ? <FolderOpen className="size-3.5" aria-hidden="true" />
                          : <Folder className="size-3.5" aria-hidden="true" />}
                        <span>{section.collapsed ? "展开分组" : "折叠分组"}</span>
                      </ContextMenuItem>
                      {secIdx > 0 && (
                        <ContextMenuItem onClick={() => onReorderSection(secIdx, secIdx - 1)}>
                          <ArrowUp className="size-3.5" aria-hidden="true" />
                          <span>分组上移</span>
                        </ContextMenuItem>
                      )}
                      {secIdx < project.sections.length - 1 && (
                        <ContextMenuItem onClick={() => onReorderSection(secIdx, secIdx + 1)}>
                          <ArrowDown className="size-3.5" aria-hidden="true" />
                          <span>分组下移</span>
                        </ContextMenuItem>
                      )}
                      {project.sections.length > 1 && (
                        <>
                          <ContextMenuSeparator />
                          <ContextMenuItem
                            variant="destructive"
                            onClick={() => onDeleteSection(section.id)}
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                            <span>删除分组</span>
                          </ContextMenuItem>
                        </>
                      )}
                    </ContextMenuContent>
                  </ContextMenu>

                  <Collapsible
                    open={!section.collapsed}
                    onOpenChange={() => onToggleSectionCollapsed(section.id)}
                  >
                    <CollapsibleContent className="studio-collapsible-panel">
                      <div className="mt-0.5 flex flex-col gap-0.5">
                      {section.pages.length === 0 ? (
                        <button
                          type="button"
                          onClick={() => onAddPage(section.id)}
                          className="w-full cursor-pointer rounded-md py-1.5 ps-7 pe-2 text-start text-[11px] text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
                        >
                          + 添加页面
                        </button>
                      ) : (
                        section.pages.map((page, pageIdx) => {
                          const isActive = activePageId === page.id;
                          const included = !page.draft;
                          const isDropBefore = dropTarget?.sectionId === section.id && dropTarget.index === pageIdx;

                          return (
                            <ContextMenu key={page.id}>
                              <ContextMenuTrigger
                                render={
                                  <div
                                    data-current={isActive ? "" : undefined}
                                    data-dragging={dragPageId === page.id ? "" : undefined}
                                    onDragOver={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      if (dragPageId && dragPageId !== page.id) {
                                        setDropTarget({ sectionId: section.id, index: pageIdx });
                                      }
                                    }}
                                    onDrop={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      const id = e.dataTransfer.getData("text/plain") || dragPageId;
                                      if (id && id !== page.id) onMovePage(id, section.id, pageIdx);
                                      setDragPageId(null);
                                      setDropTarget(null);
                                    }}
                                    className={`studio-outline-row relative flex min-h-7 items-center gap-0.5 rounded-md pe-1 text-xs text-sidebar-foreground hover:bg-sidebar-accent/55 data-current:bg-sidebar-accent/55 ${
                                      isDropBefore ? "before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-0.5 before:bg-primary" : ""
                                    } ${!included ? "opacity-45 line-through" : ""}`}
                                  />
                                }
                              >
                              <span
                                draggable={editingPageId !== page.id}
                                aria-hidden="true"
                                className="studio-outline-actions flex min-h-7 w-6 shrink-0 cursor-grab select-none items-center justify-center text-muted-foreground active:cursor-grabbing"
                                onDragStart={(e) => {
                                  setDragPageId(page.id);
                                  e.dataTransfer.setData("text/plain", page.id);
                                  e.dataTransfer.effectAllowed = "move";
                                  const row = e.currentTarget.parentElement;
                                  if (row) {
                                    const { left, top } = row.getBoundingClientRect();
                                    e.dataTransfer.setDragImage(row, e.clientX - left, e.clientY - top);
                                  }
                                }}
                                onDragEnd={() => {
                                  setDragPageId(null);
                                  setDropTarget(null);
                                }}
                              >
                                <GripVertical className="pointer-events-none size-3.5" />
                              </span>

                              {editingPageId === page.id ? (
                                <Input
                                  autoFocus
                                  value={pageDraft}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={(e) => setPageDraft(e.target.value)}
                                  onBlur={() => commitPage(page.id)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                                      e.preventDefault();
                                      commitPage(page.id);
                                    }
                                    if (e.key === "Escape") setEditingPageId(null);
                                  }}
                                  aria-label="页面名称"
                                  className="h-6 min-w-0 flex-1 px-1.5 text-xs"
                                />
                              ) : (
                                <button
                                  type="button"
                                  aria-current={isActive ? "page" : undefined}
                                  onClick={() => onSelectPage(page.id)}
                                  onDoubleClick={(e) => {
                                    e.stopPropagation();
                                    setEditingPageId(page.id);
                                    setPageDraft(page.title);
                                  }}
                                  className="flex min-h-7 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md ps-0.5 pe-1 text-start focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                                >
                                  <FileText className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                                  <span className="truncate">{page.title || "未命名页面"}</span>
                                </button>
                              )}

                              {editingPageId !== page.id && (
                                <div className="studio-outline-actions flex shrink-0 items-center gap-0.5">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon-xs"
                                    aria-label={`在 ${page.title} 下方新建页面`}
                                    className="cursor-pointer text-muted-foreground"
                                    onClick={() => onAddPage(section.id, page.id)}
                                  >
                                    <Plus aria-hidden="true" />
                                  </Button>
                                  <DropdownMenu>
                                    <DropdownMenuTrigger
                                      render={
                                        <Button
                                          type="button"
                                          variant="ghost"
                                          size="icon-xs"
                                          onClick={(e) => e.stopPropagation()}
                                          aria-label={`更多页面操作 ${page.title}`}
                                          className="cursor-pointer text-muted-foreground"
                                        />
                                      }
                                    >
                                      <MoreHorizontal aria-hidden="true" />
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent align="end" sideOffset={4} className={OUTLINE_MENU_CLASS}>
                                      <DropdownMenuItem
                                        onClick={() => {
                                          setEditingPageId(page.id);
                                          setPageDraft(page.title);
                                        }}
                                      >
                                        <Pencil className="size-3.5" aria-hidden="true" />
                                        <span>重命名页面</span>
                                      </DropdownMenuItem>
                                      {onTogglePageDraft && (
                                        <DropdownMenuItem onClick={() => onTogglePageDraft(page.id, !page.draft)}>
                                          {page.draft
                                            ? <Eye className="size-3.5" aria-hidden="true" />
                                            : <EyeOff className="size-3.5" aria-hidden="true" />}
                                          <span>{page.draft ? "取消草稿（参与发布）" : "标记为草稿"}</span>
                                        </DropdownMenuItem>
                                      )}
                                      <DropdownMenuSeparator />
                                      <DropdownMenuItem
                                        variant="destructive"
                                        onClick={() => onDeletePage(page.id)}
                                      >
                                        <Trash2 className="size-3.5" aria-hidden="true" />
                                        <span>删除页面</span>
                                      </DropdownMenuItem>
                                    </DropdownMenuContent>
                                  </DropdownMenu>
                                </div>
                              )}
                              </ContextMenuTrigger>
                              <ContextMenuContent className={OUTLINE_MENU_CLASS}>
                                <ContextMenuItem
                                  onClick={() => {
                                    setEditingPageId(page.id);
                                    setPageDraft(page.title);
                                  }}
                                >
                                  <Pencil className="size-3.5" aria-hidden="true" />
                                  <span>重命名页面</span>
                                </ContextMenuItem>
                                <ContextMenuItem onClick={() => onAddPage(section.id, page.id)}>
                                  <FilePlus2 className="size-3.5" aria-hidden="true" />
                                  <span>在下方新建页面</span>
                                </ContextMenuItem>
                                {onTogglePageDraft && (
                                  <ContextMenuItem onClick={() => onTogglePageDraft(page.id, !page.draft)}>
                                    {page.draft
                                      ? <Eye className="size-3.5" aria-hidden="true" />
                                      : <EyeOff className="size-3.5" aria-hidden="true" />}
                                    <span>{page.draft ? "取消草稿（参与发布）" : "标记为草稿"}</span>
                                  </ContextMenuItem>
                                )}
                                <ContextMenuItem
                                  onClick={() => {
                                    if (navigator.clipboard?.writeText) {
                                      void navigator.clipboard.writeText(`${page.slug}.mdx`).catch(() => {});
                                    }
                                  }}
                                >
                                  <Copy className="size-3.5" aria-hidden="true" />
                                  <span>复制文件名</span>
                                </ContextMenuItem>
                                <ContextMenuSeparator />
                                <ContextMenuItem
                                  variant="destructive"
                                  onClick={() => onDeletePage(page.id)}
                                >
                                  <Trash2 className="size-3.5" aria-hidden="true" />
                                  <span>删除页面</span>
                                </ContextMenuItem>
                              </ContextMenuContent>
                            </ContextMenu>
                          );
                        })
                      )}
                      </div>
                    </CollapsibleContent>
                  </Collapsible>
                </div>
              );
            })
          )}
          </ContextMenuTrigger>
          <ContextMenuContent className={OUTLINE_MENU_CLASS}>
            <ContextMenuItem onClick={() => onAddSection(`分组 ${project.sections.length + 1}`)}>
              <Plus className="size-3.5" aria-hidden="true" />
              <span>新建分组</span>
            </ContextMenuItem>
            <ContextMenuItem disabled={sourceCount === 0} onClick={onOpenQuickInit}>
              <Sparkles className="size-3.5" aria-hidden="true" />
              <span>从素材库生成目录</span>
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
        </aside>
      </div>

      {open && divider && (
        <StudioPaneDivider
          {...divider}
          paneId={outlineId}
          label="调整目录栏宽度"
          edge="end"
          width={expandedWidth}
          className="[--studio-pane-divider-offset:2.75rem]"
        />
      )}
    </div>
  );
}
