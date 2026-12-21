import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { SourceConversation } from "@core/contracts";
import { updateMdxFrontmatter } from "@core/mdx-document";
import { Sheet, SheetContent, SheetTitle } from "@refolio/ui/components/sheet";
import { EditorToolbar, type EditorCanvasMode } from "../components/EditorToolbar";
import { OutlineSidebar } from "../components/OutlineSidebar";
import { PageCanvas } from "../components/PageCanvas";
import { SourceInsertDrawer } from "../components/SourceInsertDrawer";
import { StudioPaneDivider } from "../components/StudioPaneDivider";
import {
  clampPaneWidth,
  EDITOR_DOCK_MIN_WIDTH,
  EDITOR_PANEL,
  getEditorPaneLayout,
  OUTLINE_PANE,
  usePaneContainerWidth,
  usePaneWidthPreference
} from "../lib/pane-width";
import {
  countWorkspaceProjectPages,
  findWorkspacePage,
  type StudioMdxProject
} from "../lib/workspace-project";

type EditorViewProps = {
  project: StudioMdxProject;
  sourcesList: SourceConversation[];
  activePageId: string | null;
  rightPanelMode: "closed" | "insert-sources";
  saveState: "idle" | "saving" | "saved" | "error";
  lastSavedAt: Date | null;
  outlineOpen: boolean;
  onToggleOutline: () => void;
  onChangeRightPanelMode: (mode: "closed" | "insert-sources") => void;
  onOpenExportModal: () => void;
  onSelectPage: (pageSlug: string) => void;
  onAddSection: (title: string) => void;
  onRenameSection: (secId: string, title: string) => void;
  onToggleSectionCollapsed: (secId: string) => void;
  onReorderSection: (from: number, to: number) => void;
  onDeleteSection: (secId: string) => void;
  onAddPage: (secId: string, afterPageSlug?: string) => void;
  onRenamePage: (pageSlug: string, title: string) => void;
  onUpdatePageMdx: (pageSlug: string, rawMdx: string) => void;
  onDeletePage: (pageSlug: string) => void;
  onMovePage: (pageSlug: string, targetSecId: string, idx?: number) => void;
  onAddFirstSection: () => void;
  onAddMessageToCurrentPage: (source: SourceConversation, messageId: string) => void;
  onAddMessageAsNewPage: (source: SourceConversation, messageId: string) => void;
  onOpenQuickInit: (initialSourceIds?: string[]) => void;
  onOpenSourceInLibrary: (sourceId?: string) => void;
  onTriggerImport: () => void;
};

export function EditorView({
  project,
  sourcesList,
  activePageId,
  rightPanelMode,
  saveState,
  lastSavedAt,
  outlineOpen,
  onToggleOutline,
  onChangeRightPanelMode,
  onOpenExportModal,
  onSelectPage,
  onAddSection,
  onRenameSection,
  onToggleSectionCollapsed,
  onReorderSection,
  onDeleteSection,
  onAddPage,
  onRenamePage,
  onUpdatePageMdx,
  onDeletePage,
  onMovePage,
  onAddFirstSection,
  onAddMessageToCurrentPage,
  onAddMessageAsNewPage,
  onOpenQuickInit,
  onOpenSourceInLibrary,
  onTriggerImport
}: EditorViewProps) {
  const activePair = useMemo(() => findWorkspacePage(project, activePageId), [project, activePageId]);
  const canExport = useMemo(() => countWorkspaceProjectPages(project).totalPages > 0, [project]);
  const [canvasMode, setCanvasMode] = useState<EditorCanvasMode>("split");
  const panelId = useId();
  const sourcesButtonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const { ref: workspaceRef, width: workspaceWidth } = usePaneContainerWidth();
  const outlinePreference = usePaneWidthPreference(OUTLINE_PANE);
  const panelPreference = usePaneWidthPreference(EDITOR_PANEL);
  const rightPanelOpen = rightPanelMode !== "closed";
  const canDockPanel = workspaceWidth === 0 || workspaceWidth >= EDITOR_DOCK_MIN_WIDTH;
  const panelDocked = rightPanelOpen && canDockPanel;
  const layoutKey = `${workspaceWidth}:${outlineOpen}:${panelDocked}`;

  const [adjustedWidths, setAdjustedWidths] = useState<{ key: string; outline: number; panel: number } | null>(null);
  useLayoutEffect(() => {
    setAdjustedWidths((widths) => (widths?.key === layoutKey ? widths : null));
  }, [layoutKey]);
  const adjustment = adjustedWidths?.key === layoutKey ? adjustedWidths : null;
  const layout = getEditorPaneLayout(
    workspaceWidth,
    outlineOpen,
    panelDocked,
    adjustment?.outline ?? outlinePreference.preferred ?? OUTLINE_PANE.initial,
    adjustment?.panel ?? panelPreference.preferred ?? EDITOR_PANEL.initial
  );
  const outlineWidth = clampPaneWidth(outlinePreference.preview ?? layout.outlineWidth, layout.outlineMin, layout.outlineMax);
  const panelWidth = clampPaneWidth(panelPreference.preview ?? layout.panelWidth, EDITOR_PANEL.min, layout.panelMax);
  const lastPanelWidthRef = useRef(EDITOR_PANEL.initial);
  if (panelDocked && panelWidth > 0) {
    lastPanelWidthRef.current = panelWidth;
  }
  const expandedPanelWidth = panelDocked && panelWidth > 0 ? panelWidth : lastPanelWidthRef.current;

  function saveOutlineWidth(width: number | null) {
    setAdjustedWidths({
      key: layoutKey,
      outline: clampPaneWidth(width ?? OUTLINE_PANE.initial, layout.outlineMin, layout.outlineMax),
      panel: layout.panelWidth
    });
    outlinePreference.save(width);
  }

  function savePanelWidth(width: number | null) {
    setAdjustedWidths({
      key: layoutKey,
      outline: layout.outlineWidth,
      panel: clampPaneWidth(width ?? EDITOR_PANEL.initial, EDITOR_PANEL.min, layout.panelMax)
    });
    panelPreference.save(width);
  }

  useEffect(() => {
    const panel = panelRef.current;
    if (panel && getComputedStyle(panel).position === "absolute") {
      panel.focus({ preventScroll: true });
    }
  }, [rightPanelMode]);

  const closeRightPanel = () => {
    if (panelRef.current?.contains(document.activeElement)) {
      sourcesButtonRef.current?.focus({ preventScroll: true });
    }
    onChangeRightPanelMode("closed");
  };

  const handleChangeCanvasMode = (next: EditorCanvasMode) => {
    setCanvasMode(next);
    if (next === "preview" && rightPanelMode !== "closed") {
      onChangeRightPanelMode("closed");
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      <div
        ref={workspaceRef}
        className="relative flex min-h-0 flex-1 overflow-hidden"
        style={{ "--studio-editor-panel-width": `${panelWidth}px` } as CSSProperties}
      >
        <OutlineSidebar
          open={outlineOpen}
          width={outlineWidth}
          divider={layout.outlineMax > layout.outlineMin ? {
            min: layout.outlineMin,
            max: layout.outlineMax,
            onPreview: outlinePreference.setPreview,
            onSave: saveOutlineWidth
          } : undefined}
          onToggle={onToggleOutline}
          project={project}
          activePageId={activePageId}
          sourceCount={sourcesList.length}
          canExport={canExport}
          onOpenExportModal={onOpenExportModal}
          onSelectPage={onSelectPage}
          onAddSection={onAddSection}
          onRenameSection={onRenameSection}
          onToggleSectionCollapsed={onToggleSectionCollapsed}
          onReorderSection={onReorderSection}
          onDeleteSection={onDeleteSection}
          onAddPage={onAddPage}
          onRenamePage={onRenamePage}
          onTogglePageDraft={(pageSlug, nextDraft) => {
            const pair = findWorkspacePage(project, pageSlug);
            if (!pair) return;
            const nextMdx = updateMdxFrontmatter(pair.page.rawMdx, {
              draft: nextDraft,
              updatedAt: new Date().toISOString()
            });
            onUpdatePageMdx(pair.page.slug, nextMdx);
          }}
          onDeletePage={onDeletePage}
          onMovePage={onMovePage}
          onOpenQuickInit={() => onOpenQuickInit()}
        />

        <PageCanvas
          project={project}
          activePage={activePair?.page || null}
          activeSection={activePair?.section || null}
          mode={canvasMode}
          sourceCount={sourcesList.length}
          toolbar={
            <EditorToolbar
              canvasMode={canvasMode}
              rightPanelMode={rightPanelMode}
              rightPanelId={panelId}
              sourcesButtonRef={sourcesButtonRef}
              saveState={saveState}
              lastSavedAt={lastSavedAt}
              onChangeCanvasMode={handleChangeCanvasMode}
              onChangeRightPanelMode={onChangeRightPanelMode}
            />
          }
          onUpdatePageMdx={onUpdatePageMdx}
          onRenamePage={onRenamePage}
          onAddFirstSection={onAddFirstSection}
          onOpenQuickInit={() => onOpenQuickInit()}
          onTriggerImport={onTriggerImport}
        />

        {canDockPanel ? (
          <div
            data-side="right"
            data-open={rightPanelOpen ? "true" : "false"}
            style={{ width: rightPanelOpen ? expandedPanelWidth : 0 }}
            className="studio-dock-pane"
          >
            <div className="studio-dock-pane-clip">
              <div
                id={panelId}
                ref={panelRef}
                tabIndex={-1}
                role="region"
                aria-label="插入素材"
                aria-hidden={!rightPanelOpen || undefined}
                inert={!rightPanelOpen}
                data-docked=""
                style={{ width: `${expandedPanelWidth}px` }}
                className="studio-dock-pane-inner studio-editor-panel min-h-0 min-w-0 border-s border-(--studio-chrome-border) bg-background outline-none"
                onKeyDown={(event) => {
                  if (event.key !== "Escape" || event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
                  event.preventDefault();
                  closeRightPanel();
                }}
              >
                <SourceInsertDrawer
                  sources={sourcesList}
                  activePageId={activePageId}
                  onClose={closeRightPanel}
                  onOpenFullLibrary={(sourceId) => onOpenSourceInLibrary(sourceId)}
                  onAddMessageToCurrentPage={onAddMessageToCurrentPage}
                  onAddMessageAsNewPage={onAddMessageAsNewPage}
                />
              </div>
            </div>
            {rightPanelOpen && layout.panelMax > EDITOR_PANEL.min && (
              <StudioPaneDivider
                paneId={panelId}
                label="调整编辑器右侧面板宽度"
                edge="start"
                width={expandedPanelWidth}
                min={EDITOR_PANEL.min}
                max={layout.panelMax}
                onPreview={panelPreference.setPreview}
                onSave={savePanelWidth}
              />
            )}
          </div>
        ) : (
          <Sheet
            open={rightPanelOpen}
            onOpenChange={(next) => {
              if (!next) closeRightPanel();
            }}
          >
            <SheetContent
              id={panelId}
              side="right"
              showCloseButton={false}
              className="w-[min(22rem,100vw)] max-w-none gap-0 border-s border-(--studio-chrome-border) bg-background p-0"
            >
              <SheetTitle className="sr-only">插入素材</SheetTitle>
              <SourceInsertDrawer
                sources={sourcesList}
                activePageId={activePageId}
                onClose={closeRightPanel}
                onOpenFullLibrary={(sourceId) => onOpenSourceInLibrary(sourceId)}
                onAddMessageToCurrentPage={onAddMessageToCurrentPage}
                onAddMessageAsNewPage={onAddMessageAsNewPage}
              />
            </SheetContent>
          </Sheet>
        )}
      </div>
    </div>
  );
}
