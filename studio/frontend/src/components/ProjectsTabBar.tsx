import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  FileText,
  FolderKanban,
  Plus,
  X
} from "lucide-react";
import type { StudioMdxProject } from "../lib/workspace-project";
import { Button } from "@refolio/ui/components/button";
import { Input } from "@refolio/ui/components/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@refolio/ui/components/tooltip";
import { cn } from "../lib/utils";
import { StudioHeader } from "./StudioHeader";

type ProjectsTabBarProps = {
  macDesktop: boolean;
  activeTab: "all" | string;
  openProjects: StudioMdxProject[];
  rightSlot?: ReactNode;
  onSelectAllProjects: () => void;
  onSelectProjectTab: (projectId: string) => void;
  onCloseProjectTab: (projectId: string) => void;
  onRenameProject: (projectId: string, title: string) => void;
  onCreateNewProject: () => void;
};

export function ProjectsTabBar({
  macDesktop,
  activeTab,
  openProjects,
  rightSlot,
  onSelectAllProjects,
  onSelectProjectTab,
  onCloseProjectTab,
  onRenameProject,
  onCreateNewProject
}: ProjectsTabBarProps) {
  const isAllActive = activeTab === "all";
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const activeTabRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    activeTabRef.current?.scrollIntoView({
      block: "nearest",
      inline: "nearest"
    });
  }, [activeTab]);

  const commitRename = (projectId: string) => {
    if (titleDraft.trim()) {
      onRenameProject(projectId, titleDraft.trim());
    }
    setEditingTabId(null);
  };

  return (
    <StudioHeader macDesktop={macDesktop}>
      <nav aria-label="项目标签页" className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          aria-current={isAllActive ? "page" : undefined}
          onClick={onSelectAllProjects}
          className={cn(
            "flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
            isAllActive ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"
          )}
        >
          <FolderKanban className={`size-3.5 shrink-0 ${isAllActive ? "text-primary" : "opacity-75"}`} aria-hidden="true" />
          <span>全部项目</span>
        </button>

        <div className="studio-tabs-scroller flex min-w-0 items-center gap-1 overflow-x-auto p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {openProjects.map((proj) => {
            const isActive = activeTab === proj.id;
            const isEditing = editingTabId === proj.id;

            return (
              <div
                key={proj.id}
                ref={isActive ? activeTabRef : undefined}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    onCloseProjectTab(proj.id);
                  }
                }}
                className={cn(
                  "group flex h-8 min-w-28 max-w-48 shrink-0 items-center gap-1 rounded-md pl-2.5 pr-1 text-xs transition-colors",
                  isActive ? "bg-accent font-medium text-accent-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"
                )}
              >
                {isEditing ? (
                  <Input
                    autoFocus
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onBlur={() => commitRename(proj.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                        e.preventDefault();
                        commitRename(proj.id);
                      }
                      if (e.key === "Escape") setEditingTabId(null);
                    }}
                    aria-label="项目名称"
                    className="h-6 w-36 rounded px-1.5 text-xs font-medium"
                  />
                ) : (
                  <button
                    type="button"
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => onSelectProjectTab(proj.id)}
                    onDoubleClick={() => {
                      setTitleDraft(proj.title || "");
                      setEditingTabId(proj.id);
                    }}
                    title={isActive ? `${proj.title || "未命名项目"}（双击重命名）` : (proj.title || "未命名项目")}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded py-1 text-left focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <FileText
                      className={`size-3.5 shrink-0 ${isActive ? "text-primary" : "opacity-65"}`}
                      aria-hidden="true"
                    />
                    <span className="truncate">{proj.title || "未命名项目"}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseProjectTab(proj.id);
                  }}
                  aria-label={`关闭标签页 ${proj.title || "未命名项目"}`}
                  className={`studio-hover-reveal inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring ${
                    isActive ? "opacity-70 hover:opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                  }`}
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>

        {!isAllActive && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={onCreateNewProject}
                  aria-label="新建空白项目"
                  className="shrink-0"
                />
              }
            >
              <Plus aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent side="bottom">新建空白项目</TooltipContent>
          </Tooltip>
        )}
      </nav>
      {rightSlot && (
        <div className="flex shrink-0 items-center gap-1">
          {rightSlot}
        </div>
      )}
    </StudioHeader>
  );
}
