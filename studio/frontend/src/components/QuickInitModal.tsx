import { Sparkles } from "lucide-react";
import type { SourceConversation } from "@core/contracts";
import { Button } from "@refolio/ui/components/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle
} from "@refolio/ui/components/dialog";
import { ProjectSourcePicker, useProjectSourceSelection, type ProjectSourceOptions } from "./ProjectSourcePicker";

type QuickInitModalProps = {
  sources: SourceConversation[];
  initialSelectedIds?: string[];
  onConfirm: (sources: SourceConversation[], options: ProjectSourceOptions) => void;
  onClose: () => void;
};

export function QuickInitModal({ sources, initialSelectedIds, onConfirm, onClose }: QuickInitModalProps) {
  const selection = useProjectSourceSelection(sources, initialSelectedIds);
  const { selectedSources, strategy } = selection;
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
        <DialogHeader className="border-b border-border px-5 py-3.5 pr-12">
          <DialogTitle className="flex items-center gap-1.5 text-sm font-semibold">
            <Sparkles className="size-4" aria-hidden="true" />
            从素材库生成分组与页面
          </DialogTitle>
          <DialogDescription>选择会话和拆页方式。</DialogDescription>
        </DialogHeader>
        <div className="studio-scroll-region min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <ProjectSourcePicker selection={selection} />
        </div>
        <DialogFooter className="mx-0 mb-0 rounded-b-xl border-t border-border bg-muted/40 px-5 py-3">
          <Button type="button" variant="ghost" onClick={onClose}>取消</Button>
          <Button
            type="button"
            autoFocus
            disabled={selectedSources.length === 0}
            onClick={() => onConfirm(selectedSources, { strategy })}
          >
            生成并追加到当前项目
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
