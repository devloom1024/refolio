import { useEffect, useMemo, useRef, useState } from "react";
import { FolderGit2, Sparkles, Upload, X } from "lucide-react";
import { DEFAULT_EXPORT_SETTINGS } from "@core/contracts";
import { CONTENT_BLOCK_CSS } from "@refolio/core/content";
import { DIL_CONTENT_CSS } from "@refolio/core/dil/styles";
import { SITE_PROSE_CSS } from "@site/styles";
import { Button } from "@refolio/ui/components/button";
import { Input } from "@refolio/ui/components/input";
import { TooltipProvider } from "@refolio/ui/components/tooltip";
import { AppShellNav } from "./components/AppShellNav";
import { ExportModal } from "./components/ExportModal";
import { GitSyncPopover } from "./components/GitSyncPopover";
import { IMPORT_PHASE_LABEL } from "./components/ImportStatusCard";
import { ProjectsTabBar } from "./components/ProjectsTabBar";
import { QuickInitModal } from "./components/QuickInitModal";
import { WorkspaceSwitcherModal } from "./components/WorkspaceSwitcherModal";
import { countWorkspaceProjectPages } from "./lib/workspace-project";
import { getRouteDocumentTitle, useStudioRoute, type StudioRoute } from "./router";
import { isMacDesktop, useStudioStore } from "./state/useStudioStore";
import { isDesktopRuntime, openExternalUrl } from "./storage/studio-db";
import { EditorView } from "./views/EditorView";
import { ProjectsView } from "./views/ProjectsView";
import { ProjectDetailsView } from "./views/ProjectDetailsView";
import { SettingsView } from "./views/SettingsView";
import { SiteView } from "./views/SiteView";
import { SourcesView } from "./views/SourcesView";

export function App() {
  const { route, navigate } = useStudioRoute();
  const store = useStudioStore(route, navigate);

  const [dragging, setDragging] = useState(false);
  const [workspaceSwitcherOpen, setWorkspaceSwitcherOpen] = useState(false);
  const [quickTokenInput, setQuickTokenInput] = useState("");
  const [lastSourcesRoute, setLastSourcesRoute] = useState<Extract<StudioRoute, { view: "sources" }> | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const sourcesRoute = route.view === "sources" ? route : lastSourcesRoute;
  useEffect(() => {
    if (route.view === "sources") setLastSourcesRoute(route);
  }, [route]);

  const detailsProject = route.view === "project-details"
    ? store.projects.find((project) => project.id === route.projectId)
    : undefined;

  const macDesktop = isMacDesktop();

  // Keep document title synchronized per SPA view
  useEffect(() => {
    document.title = getRouteDocumentTitle(route, store.activeProject?.title);
  }, [route, store.activeProject?.title]);

  // Global keyboard shortcuts (Cmd/Ctrl + 1..4 for navigation, Cmd/Ctrl + \ for outline)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const target = e.target as HTMLElement | null;
      const isEditable = target && (
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable
      );
      if (isEditable) return;

      if (e.key === "1") {
        e.preventDefault();
        store.activateProjectsDomain();
      } else if (e.key === "2") {
        e.preventDefault();
        navigate({ view: "sources" });
      } else if (e.key === "3") {
        e.preventDefault();
        navigate({ view: "site" });
      } else if (e.key === "4") {
        e.preventDefault();
        navigate({ view: "settings" });
      } else if (e.key === "\\" && route.view === "editor") {
        e.preventDefault();
        store.setOutlineOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate, route.view, store]);

  // Intercept external links inside Wails desktop WebView
  useEffect(() => {
    const onDocumentClick = (event: MouseEvent) => {
      if (event.defaultPrevented || !isDesktopRuntime()) return;
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest<HTMLAnchorElement>('a[target="_blank"][href]');
      if (!anchor) return;
      const href = anchor.getAttribute("href")?.trim() || "";
      if (!/^https?:\/\//i.test(href)) return;
      event.preventDefault();
      void openExternalUrl(href);
    };
    document.addEventListener("click", onDocumentClick);
    return () => document.removeEventListener("click", onDocumentClick);
  }, []);

  const exportTargetProject = useMemo(
    () => (store.exportTargetProjectId ? store.projects.find((p) => p.id === store.exportTargetProjectId) || null : null),
    [store.exportTargetProjectId, store.projects]
  );

  const exportTargetStats = useMemo(() => {
    if (!exportTargetProject) return null;
    const counts = countWorkspaceProjectPages(exportTargetProject);
    return {
      sections: exportTargetProject.sections.length,
      includedPages: counts.totalPages
    };
  }, [exportTargetProject]);

  const isImporting = Boolean(store.importProgress);
  const triggerImport = () => {
    if (!isImporting) fileInputRef.current?.click();
  };
  const backgroundImport = route.view !== "sources" ? store.importProgress : null;
  const importMessage = backgroundImport && (
    backgroundImport.phase === "parsing" && backgroundImport.total > 1
      ? `${IMPORT_PHASE_LABEL.parsing} · 已解析 ${backgroundImport.parsed} / ${backgroundImport.total}`
      : IMPORT_PHASE_LABEL[backgroundImport.phase]
  );

  return (
    <TooltipProvider delay={350}>
      <style>{`@layer content-preview {\n${DIL_CONTENT_CSS}\n${CONTENT_BLOCK_CSS}\n${SITE_PROSE_CSS}\n}`}</style>
      <div
        className="studio-window relative flex h-screen w-full overflow-hidden bg-sidebar text-foreground"
        onDragOver={(e) => {
          const isFiles = Array.from(e.dataTransfer?.types || []).includes("Files");
          if (!isFiles) return;
          e.preventDefault();
          if (isImporting) {
            e.dataTransfer.dropEffect = "none";
            return;
          }
          if (!dragging) setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!dragging) return;
          const related = e.relatedTarget as Node | null;
          if (!related || !e.currentTarget.contains(related)) {
            setDragging(false);
          }
        }}
        onDrop={(e) => {
          setDragging(false);
          const isFiles = Array.from(e.dataTransfer?.types || []).includes("Files");
          if (!isFiles) return;
          e.preventDefault();
          if (e.dataTransfer.files?.length) void store.handleFiles(e.dataTransfer.files);
        }}
      >
        {macDesktop && <div aria-hidden="true" className="studio-window-drag-strip wails-drag-bar" />}
        {/* Global hidden file input */}
        <input
          ref={fileInputRef}
          type="file"
          className="sr-only"
          aria-label="导入会话源包或项目工程"
          multiple
          disabled={isImporting}
          accept=".zip,.json,application/zip,application/json"
          onChange={(e) => {
            if (e.target.files?.length) void store.handleFiles(e.target.files);
            e.target.value = "";
          }}
        />

        {/* Constant 56px Left Rail (never expands/collapses across any view) */}
        <AppShellNav
          route={route}
          macDesktop={macDesktop}
          backendMode={store.backendMode}
          projectCount={store.projects.length}
          sourceCount={store.sourcesList.length}
          pendingPairCount={store.pendingPairs.length}
          needsRemoteToken={store.needsRemoteToken}
          isImporting={isImporting}
          onActivateProjectsDomain={store.activateProjectsDomain}
          onNavigate={(next) => navigate(next)}
          onTriggerImport={triggerImport}
        />

        {/* Right Primary Column: Active Domain Content */}
        <main className="studio-workspace relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
          {/* Projects Domain Top Multi-Project Tab Bar (All Projects + Open Project Tabs) */}
          {(route.view === "projects" || route.view === "editor") && (
            <ProjectsTabBar
              macDesktop={macDesktop}
              activeTab={route.view === "editor" ? route.projectId : "all"}
              openProjects={store.openProjects}
              rightSlot={store.backendMode !== "remote" && store.backendMode !== "memory" ? (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label="切换或新建本地工作区"
                    title={store.workspaceDir || "切换工作区"}
                    onClick={() => setWorkspaceSwitcherOpen(true)}
                    className="h-7.5 max-w-44 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
                  >
                    <FolderGit2 className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      {store.workspaceDir ? (store.workspaceDir.replace(/[/\\]+$/, "").split(/[/\\]/).pop() || "工作区") : "工作区"}
                    </span>
                  </Button>
                  <GitSyncPopover
                    gitStatus={store.gitStatus}
                    onRefresh={store.refreshGitStatus}
                    onInit={store.handleGitInit}
                    onSetRemote={store.handleGitSetRemote}
                    onCommit={store.handleGitCommit}
                    onPush={store.handleGitPush}
                  />
                </>
              ) : undefined}
              onSelectAllProjects={store.activateAllProjectsTab}
              onSelectProjectTab={(projectId) => store.openProjectInEditor(projectId)}
              onCloseProjectTab={store.closeProjectTab}
              onRenameProject={store.handleRenameProject}
              onCreateNewProject={() => navigate({ view: "create-project" })}
            />
          )}
          {/* Remote Studio quick auth bar (when unauthenticated outside Settings) */}
          {store.needsRemoteToken && store.backendMode === "remote" && route.view !== "settings" && (
            <form
              className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-secondary px-4 py-2 text-xs"
              onSubmit={(e) => {
                e.preventDefault();
                if (!quickTokenInput.trim()) return;
                void store.handleUpdateRemoteToken(quickTokenInput).then(() => setQuickTokenInput(""));
              }}
            >
              <label htmlFor="remote-studio-token" className="font-medium text-foreground">
                远程 Studio 需要 API Token 认证：
              </label>
              <div className="flex items-center gap-2">
                <Input
                  id="remote-studio-token"
                  type="password"
                  autoComplete="current-password"
                  value={quickTokenInput}
                  onChange={(e) => setQuickTokenInput(e.target.value)}
                  placeholder="输入 Bearer Token (rfl_...)"
                  className="h-7 w-64 text-xs"
                />
                <Button type="submit" size="sm" variant="default" className="h-7 px-3 text-xs">
                  连接
                </Button>
              </div>
            </form>
          )}

          {/* Pending Chrome Extension pairing requests (global alert so user never misses pairing) */}
          {store.pendingPairs.map((pair) => (
            <div
              key={pair.id}
              role="status"
              className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-proofing/25 bg-proofing-soft px-4 py-2 text-xs text-foreground"
            >
              <span className="flex items-center gap-2">
                <strong>{pair.clientName}</strong> 请求连接到本地 Studio
                <span className="text-muted-foreground">确认码</span>
                <code className="rounded bg-background px-1.5 py-0.5 font-mono font-semibold ring-1 ring-border">{pair.code}</code>
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="default"
                  className="h-6.5 px-2.5 text-[11px]"
                  onClick={() => { void store.handleApprovePair(pair.id); }}
                >
                  允许配对
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6.5 px-2.5 text-[11px]"
                  onClick={() => { void store.handleRejectPair(pair.id); }}
                >
                  拒绝
                </Button>
              </div>
            </div>
          ))}

          {/* Routed Active View */}
          {route.view === "projects" && (
            <ProjectsView
              projects={store.projects}
              loadStatus={store.snapshotStatus}
              onRetryLoad={() => store.refreshSnapshot()}
              onOpenProject={store.openProjectInEditor}
              onCreateNewProject={() => navigate({ view: "create-project" })}
              onEditProjectDetails={(projectId) => navigate({ view: "project-details", projectId })}
              onDeleteProject={(projectId) => { void store.handleDeleteProject(projectId); }}
              onExportProject={store.setExportTargetProjectId}
            />
          )}

          {route.view === "create-project" && (
            <ProjectDetailsView
              key={JSON.stringify(route.sourceIds || [])}
              macDesktop={macDesktop}
              sources={store.sourcesList}
              sourceIds={route.sourceIds}
              onSave={store.handleCreateProject}
              onCancel={() => navigate(route.sourceIds?.length === 1
                ? { view: "sources", sourceId: route.sourceIds[0] }
                : { view: "projects" })}
            />
          )}

          {detailsProject && (
            <ProjectDetailsView
              key={detailsProject.id}
              macDesktop={macDesktop}
              project={detailsProject}
              sources={store.sourcesList}
              onSave={async (details) => {
                await store.handleUpdateProjectDetails(detailsProject.id, details);
                navigate({ view: "projects" });
              }}
              onCancel={() => navigate({ view: "projects" })}
            />
          )}

          {sourcesRoute && (
            <SourcesView
              macDesktop={macDesktop}
              visible={route.view === "sources"}
              sources={store.sourcesList}
              selectedSourceId={sourcesRoute.sourceId}
              snapshotStatus={store.snapshotStatus}
              importProgress={store.importProgress}
              importReport={store.importReport}
              onReloadSnapshot={() => store.refreshSnapshot()}
              onSelectSource={(sourceId) => navigate({ view: "sources", sourceId }, { replace: true })}
              onTriggerImport={triggerImport}
              onRetryImport={() => {
                const failedFiles = store.importReport?.failures.map((f) => f.file) || [];
                if (failedFiles.length) void store.handleFiles(failedFiles);
              }}
              onDismissImportReport={() => store.setImportReport(null)}
              onExportSourcesPack={() => { void store.handleExportSourcesPack(); }}
              onCreateProjectFromSource={(src) =>
                navigate({ view: "create-project", sourceIds: [src.id] })
              }
              onDeleteSource={(id) => { void store.handleDeleteSource(id); }}
            />
          )}

          {route.view === "editor" && store.activeProject && (
            <EditorView
              project={store.activeProject}
              sourcesList={store.sourcesList}
              activePageId={store.activePageId}
              rightPanelMode={store.rightPanelMode}
              saveState={store.saveState}
              lastSavedAt={store.lastSavedAt}
              outlineOpen={store.outlineOpen}
              onToggleOutline={() => store.setOutlineOpen((v) => !v)}
              onChangeRightPanelMode={store.setRightPanelMode}
              onOpenExportModal={() => store.setExportTargetProjectId(route.projectId)}
              onSelectPage={store.handleSelectPage}
              onAddSection={store.handleAddSection}
              onRenameSection={store.handleRenameSection}
              onToggleSectionCollapsed={store.handleToggleSectionCollapsed}
              onReorderSection={store.handleReorderSection}
              onDeleteSection={store.handleDeleteSection}
              onAddPage={store.handleAddPage}
              onRenamePage={store.handleRenamePage}
              onUpdatePageMdx={store.handleUpdatePageMdx}
              onDeletePage={store.handleDeletePage}
              onMovePage={store.handleMovePage}
              onAddFirstSection={store.handleAddFirstSection}
              onAddMessageToCurrentPage={store.handleAddMessageToCurrentPage}
              onAddMessageAsNewPage={store.handleAddMessageAsNewPage}
              onOpenQuickInit={(initialSourceIds) =>
                store.setQuickInitTarget({
                  projectId: store.activeProject!.id,
                  initialSourceIds
                })
              }
              onOpenSourceInLibrary={(sourceId) => navigate({ view: "sources", sourceId })}
              onTriggerImport={triggerImport}
            />
          )}

          {route.view === "site" && (
            <SiteView
              macDesktop={macDesktop}
              loadStatus={store.snapshotStatus === "ready" ? store.siteLoadStatus : store.snapshotStatus}
              onRetryLoad={store.snapshotStatus === "ready" ? store.refreshSiteState : () => store.refreshSnapshot()}
              projects={store.projects}
              sources={store.sourcesMap}
              initialConfig={store.siteConfig}
              publishStatus={store.sitePublishStatus}
              backendMode={store.backendMode}
              onSaveConfig={store.handleSaveSiteConfig}
              onPublish={store.handlePublishSite}
              onDownloadZip={store.handleDownloadSiteZip}
              onOpenProject={(projectId) => store.openProjectInEditor(projectId)}
            />
          )}

          {route.view === "settings" && (
            <SettingsView
              macDesktop={macDesktop}
              backendMode={store.backendMode}
              studioHealth={store.studioHealth}
              workspaceDir={store.workspaceDir}
              pendingPairs={store.pendingPairs}
              needsRemoteToken={store.needsRemoteToken}
              savedRemoteToken={store.savedRemoteToken}
              projectCount={store.projects.length}
              sourceCount={store.sourcesList.length}
              onApprovePair={(id) => { void store.handleApprovePair(id); }}
              onRejectPair={(id) => { void store.handleRejectPair(id); }}
              onUpdateRemoteToken={store.handleUpdateRemoteToken}
              onRefreshSnapshot={() => store.refreshSnapshot()}
              onOpenWorkspaceSwitcher={() => setWorkspaceSwitcherOpen(true)}
              onTriggerImport={triggerImport}
              onExportSourcesPack={() => { void store.handleExportSourcesPack(); }}
            />
          )}
        </main>

        {workspaceSwitcherOpen && (
          <WorkspaceSwitcherModal
            open={workspaceSwitcherOpen}
            currentDir={store.workspaceDir}
            recentWorkspaces={store.recentWorkspaces}
            onSwitch={store.handleSwitchWorkspace}
            onClose={() => setWorkspaceSwitcherOpen(false)}
          />
        )}

        {/* Global Modals */}
        {store.quickInitTarget && (
          <QuickInitModal
            sources={store.sourcesList}
            initialSelectedIds={store.quickInitTarget.initialSourceIds}
            onConfirm={(selected, options) => {
              const targetId = store.quickInitTarget?.projectId;
              store.setQuickInitTarget(null);
              if (targetId) void store.handleQuickInitProject(targetId, selected, options);
            }}
            onClose={() => store.setQuickInitTarget(null)}
          />
        )}

        {exportTargetProject && exportTargetStats && (
          <ExportModal
            projectTitle={exportTargetProject.title}
            sectionCount={exportTargetStats.sections}
            pageCount={exportTargetStats.includedPages}
            initialSettings={{ ...DEFAULT_EXPORT_SETTINGS, splitMode: "per-page" }}
            onExport={(format, settings) => { void store.handleExportProject(exportTargetProject.id, format, settings); }}
            onClose={() => store.setExportTargetProjectId(null)}
          />
        )}

        {/* Bottom-right notification toast (stays clear of editor canvas bottom controls) */}
        {importMessage && !store.error ? (
          <div role="status" className="fixed end-4 bottom-4 z-40 rounded-lg border border-border bg-popover/95 px-3.5 py-2 text-xs text-popover-foreground shadow-lg backdrop-blur-md">
            {importMessage}
          </div>
        ) : (store.error || store.statusBanner) && (
          <div
            role={store.error ? "alert" : "status"}
            className={`fixed bottom-4 right-4 z-40 flex max-w-md items-center gap-2.5 rounded-lg border px-3.5 py-2 text-xs shadow-lg backdrop-blur-md ${
              store.error
                ? "border-destructive/35 bg-popover/95 text-destructive"
                : "border-border bg-popover/95 text-popover-foreground"
            }`}
          >
            <span className="truncate">{store.error || store.statusBanner?.message}</span>
            {!store.error && store.statusBanner?.actionLabel && store.statusBanner.onAction && (
              <Button
                size="sm"
                variant="default"
                className="h-6 shrink-0 gap-1 px-2 text-[11px]"
                onClick={store.statusBanner.onAction}
              >
                <Sparkles className="size-3" aria-hidden="true" />
                <span>{store.statusBanner.actionLabel}</span>
              </Button>
            )}
            <button
              type="button"
              onClick={() => {
                store.setError("");
                store.setStatusBanner(null);
              }}
              aria-label="关闭提示"
              className="shrink-0 cursor-pointer rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Global Drag-and-drop overlay */}
        {dragging && (
          <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-xs">
            <div className="rounded-2xl border-2 border-dashed border-primary bg-card px-10 py-8 text-center shadow-xl">
              <Upload className="mx-auto size-8 text-primary" aria-hidden="true" />
              <p className="mt-3 text-sm font-semibold text-foreground">松开导入会话源包或项目工程</p>
              <p className="mt-1 text-xs text-muted-foreground">支持多个 -source.zip / -mdx.zip / -html.zip / .json 同时拖入</p>
            </div>
          </div>
        )}
      </div>
    </TooltipProvider>
  );
}
