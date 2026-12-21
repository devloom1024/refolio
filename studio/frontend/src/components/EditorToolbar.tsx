import type { Ref } from "react";
import { AlertCircle, BookOpen, Code2, Columns2, Library, Loader2 } from "lucide-react";
import { Button } from "@refolio/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@refolio/ui/components/tooltip";

export type EditorCanvasMode = "source" | "split" | "preview";

type EditorToolbarProps = {
  canvasMode: EditorCanvasMode;
  rightPanelMode: "closed" | "insert-sources";
  rightPanelId: string;
  sourcesButtonRef: Ref<HTMLButtonElement>;
  saveState: "idle" | "saving" | "saved" | "error";
  lastSavedAt: Date | null;
  onChangeCanvasMode: (mode: EditorCanvasMode) => void;
  onChangeRightPanelMode: (mode: "closed" | "insert-sources") => void;
};

export function EditorToolbar({
  canvasMode,
  rightPanelMode,
  rightPanelId,
  sourcesButtonRef,
  saveState,
  lastSavedAt,
  onChangeCanvasMode,
  onChangeRightPanelMode
}: EditorToolbarProps) {
  const sourcesOpen = rightPanelMode === "insert-sources";

  return (
    <div role="group" aria-label="编辑器操作" className="flex shrink-0 items-center gap-1.5">
      <span role="status" className="flex items-center gap-1 whitespace-nowrap text-xs">
        {saveState === "saving" && (
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <Loader2 className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">保存中…</span>
          </span>
        )}
        {saveState === "error" && (
          <span
            className="inline-flex items-center gap-1 text-destructive"
            title={lastSavedAt ? `最近保存于 ${lastSavedAt.toLocaleString()}` : undefined}
          >
            <AlertCircle className="size-3.5" aria-hidden="true" />
            保存失败
          </span>
        )}
      </span>

      <div role="group" aria-label="编辑视图模式" className="flex items-center rounded-lg bg-muted/65 p-0.5">
        <Tooltip>
          <TooltipTrigger render={
            <Button
              variant={canvasMode === "source" ? "outline" : "ghost"}
              size="icon-sm"
              aria-label="MDX 源码模式"
              aria-pressed={canvasMode === "source"}
              onClick={() => onChangeCanvasMode("source")}
            />
          }>
            <Code2 className="size-3.5" aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent side="bottom">MDX 源码</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger render={
            <Button
              variant={canvasMode === "split" ? "outline" : "ghost"}
              size="icon-sm"
              aria-label="源码与预览双栏模式"
              aria-pressed={canvasMode === "split"}
              onClick={() => onChangeCanvasMode("split")}
            />
          }>
            <Columns2 className="size-3.5" aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent side="bottom">双栏预览</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger render={
            <Button
              variant={canvasMode === "preview" ? "outline" : "ghost"}
              size="icon-sm"
              aria-label="纯阅读预览模式"
              aria-pressed={canvasMode === "preview"}
              onClick={() => onChangeCanvasMode("preview")}
            />
          }>
            <BookOpen className="size-3.5" aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent side="bottom">阅读预览</TooltipContent>
        </Tooltip>
      </div>

      {canvasMode !== "preview" && (
        <Tooltip>
          <TooltipTrigger render={
            <Button
              variant="ghost"
              size="icon"
              ref={sourcesButtonRef}
              aria-label="插入素材"
              aria-expanded={sourcesOpen}
              aria-controls={sourcesOpen ? rightPanelId : undefined}
              onClick={() => onChangeRightPanelMode(sourcesOpen ? "closed" : "insert-sources")}
            />
          }>
            <Library aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent side="bottom">{sourcesOpen ? "收起素材面板" : "插入素材"}</TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}
