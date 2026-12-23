import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_SITE_CONFIG,
  type ExportFormat,
  type ExportSettings,
  type ProjectLogo,
  type SiteConfig,
  type SourceConversation
} from "@core/contracts";
import { extractMessageTitle } from "@core/bundle";
import { mergeSourceIntoRecord } from "@core/project";
import type { StudioImportResult } from "@core/project-export";
import { pageBlocksToWorkspaceMdx } from "@core/source-to-mdx";
import { yieldToMain } from "@core/yield";
import {
  addPageToWorkspaceSection,
  addSectionToWorkspaceProject,
  allocateUniqueSlug,
  buildWorkspaceSectionsFromSources,
  collectProjectPageSlugs,
  createEmptyWorkspaceProject,
  createMdxPageFromSourceMessage,
  createStarterMdx,
  deletePageFromWorkspaceProject,
  deleteSectionFromWorkspaceProject,
  findWorkspacePage,
  firstWorkspacePageSlug,
  hydrateMdxPage,
  insertSourceMessageIntoMdxPage,
  movePageInWorkspaceProject,
  renamePageInWorkspaceProject,
  renameSectionInWorkspaceProject,
  reorderSectionsInWorkspaceProject,
  toggleSectionCollapsedInWorkspaceProject,
  updatePageMdxInWorkspaceProject,
  type StudioMdxProject
} from "../lib/workspace-project";
import { exportSourcesPackAsync, exportWorkspaceProjectAsync, triggerStudioDownload } from "../loaders/exporter";
import { importStudioFile } from "../loaders/importer";
import { exportStaticSiteZipAsync, publishStaticSiteAsync, resolveSitePreviewUrl } from "../loaders/site-publisher";
import {
  approvePairRequest,
  commitGitChanges,
  deleteProjectFromDb,
  deleteSourceFromDb,
  deleteWorkspacePage,
  getGitStatus,
  getSitePublishStatus,
  getStudioAuthToken,
  getStudioBackendMode,
  getStudioHealth,
  initGitRepo,
  listPendingPairRequests,
  loadSiteConfig,
  loadStudioSnapshot,
  openExternalUrl,
  pushGitChanges,
  rejectPairRequest,
  saveSiteConfig,
  saveSourcesToDb,
  saveWorkspacePage,
  saveWorkspaceProjectConfig,
  saveWorkspaceWidget,
  setGitRemote,
  setLastActiveProjectId,
  setStudioAuthToken,
  StudioUnauthorizedError,
  subscribeWorkspaceEvents,
  switchWorkspace,
  uploadGeneratedAssets,
  type GitStatus,
  type PendingPairRequest,
  type SitePublishStatus,
  type SwitchWorkspaceRequest
} from "../storage/studio-db";
import type { StudioRoute } from "../router";
import type { ProjectSourceOptions } from "../components/ProjectSourcePicker";

export type QuickInitTarget = { projectId: string; initialSourceIds?: string[] };

export type ProjectDetails = {
  title: string;
  description?: string;
  logo?: ProjectLogo;
  logoPath?: string;
};

export type StatusBanner = {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
};

export type ImportProgress =
  | { phase: "parsing"; fileName: string; parsed: number; total: number }
  | { phase: "saving" };

type ImportFailure = { file: File; message: string };

export type ImportReport = {
  succeeded: number;
  sourceIds: string[];
  failures: ImportFailure[];
};

export type StudioSnapshotStatus = "loading" | "ready" | "error";

export function formatImportFailureSummary(succeeded: number, failedCount: number): string {
  return succeeded === 0
    ? `${failedCount} 个文件导入失败`
    : `已导入 ${succeeded} 个文件，${failedCount} 个失败`;
}

export function isMacDesktop(): boolean {
  if (typeof navigator === "undefined") return false;
  return getStudioBackendMode() === "desktop" && /Mac|Darwin/i.test(navigator.platform || navigator.userAgent || "");
}

export function useStudioStore(
  route: StudioRoute,
  navigate: (next: StudioRoute, options?: { replace?: boolean }) => void
) {
  const [sourcesMap, setSourcesMap] = useState<Record<string, SourceConversation>>({});
  const [projects, setProjects] = useState<StudioMdxProject[]>([]);
  const [workspaceDir, setWorkspaceDir] = useState<string>("");
  const [recentWorkspaces, setRecentWorkspaces] = useState<string[]>([]);
  const [gitStatus, setGitStatus] = useState<GitStatus | null>(null);
  const [lastActiveProjectId, setLastActiveProjectIdState] = useState<string | null>(null);
  const [openProjectIds, setOpenProjectIds] = useState<string[]>([]);
  const [lastProjectsTab, setLastProjectsTab] = useState<"all" | string>("all");
  const [snapshotStatus, setSnapshotStatus] = useState<StudioSnapshotStatus>("loading");
  const dbReady = snapshotStatus === "ready";
  const initialSnapshotRequested = useRef(false);

  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);

  const [activePageIdByProject, setActivePageIdByProject] = useState<Record<string, string | null>>({});
  const [rightPanelMode, setRightPanelMode] = useState<"closed" | "insert-sources">("closed");
  const [outlineOpen, setOutlineOpen] = useState(true);

  const [quickInitTarget, setQuickInitTarget] = useState<QuickInitTarget | null>(null);
  const [exportTargetProjectId, setExportTargetProjectId] = useState<string | null>(null);

  const [siteConfig, setSiteConfig] = useState<SiteConfig>({ ...DEFAULT_SITE_CONFIG });
  const [sitePublishStatus, setSitePublishStatus] = useState<SitePublishStatus | null>(null);
  const [siteLoadStatus, setSiteLoadStatus] = useState<StudioSnapshotStatus>("loading");

  const [error, setError] = useState("");
  const [statusBanner, setStatusBanner] = useState<StatusBanner | null>(null);
  const [importProgress, setImportProgress] = useState<ImportProgress | null>(null);
  const [importReport, setImportReport] = useState<ImportReport | null>(null);
  const [pendingPairs, setPendingPairs] = useState<PendingPairRequest[]>([]);
  const [needsRemoteToken, setNeedsRemoteToken] = useState(false);

  const importRunning = useRef(false);
  const currentRoute = useRef(route);
  const sourcesRef = useRef(sourcesMap);
  const projectsRef = useRef<StudioMdxProject[]>([]);
  const openProjectIdsRef = useRef<string[]>([]);
  const pageSaves = useRef(new Map<string, {
    timer: ReturnType<typeof setTimeout>;
    inFlight?: Promise<boolean>;
    running?: Promise<boolean>;
    flush: () => Promise<boolean>;
  }>());
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useLayoutEffect(() => {
    currentRoute.current = route;
  }, [route]);

  useEffect(() => {
    projectsRef.current = projects;
  }, [projects]);

  useEffect(() => {
    openProjectIdsRef.current = openProjectIds;
  }, [openProjectIds]);

  const replaceSources = useCallback((next: Record<string, SourceConversation>) => {
    sourcesRef.current = next;
    setSourcesMap(next);
  }, []);

  const flashBanner = useCallback((message: string, actionLabel?: string, onAction?: () => void) => {
    setStatusBanner({ message, actionLabel, onAction });
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = setTimeout(() => setStatusBanner(null), actionLabel ? 10000 : 5000);
  }, []);

  useEffect(() => () => {
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    for (const save of pageSaves.current.values()) clearTimeout(save.timer);
  }, []);

  const sourcesList = useMemo(
    () => Object.values(sourcesMap).sort((a, b) => b.importedAt.localeCompare(a.importedAt)),
    [sourcesMap]
  );

  const currentProjectId = route.view === "editor"
    ? route.projectId
    : (lastProjectsTab !== "all" ? lastProjectsTab : lastActiveProjectId);

  const activeProject = useMemo(
    () => (currentProjectId ? projects.find((p) => p.id === currentProjectId) || null : null),
    [projects, currentProjectId]
  );

  const openProjects = useMemo(() => {
    const byId = new Map(projects.map((p) => [p.id, p]));
    return openProjectIds.map((id) => byId.get(id)).filter((p): p is StudioMdxProject => Boolean(p));
  }, [projects, openProjectIds]);

  const activePageId = useMemo(() => {
    if (!activeProject) return null;
    const saved = activePageIdByProject[activeProject.id];
    if (saved && findWorkspacePage(activeProject, saved)) return saved;
    return firstWorkspacePageSlug(activeProject);
  }, [activeProject, activePageIdByProject]);

  // ---------- Load Snapshot & SSE Live Hot Sync ----------

  const refreshSnapshot = useCallback(async (options?: { silent?: boolean }) => {
    if (!options?.silent) setSnapshotStatus("loading");
    try {
      const snap = await loadStudioSnapshot();
      setNeedsRemoteToken(false);
      setWorkspaceDir(snap.workspaceDir);
      setRecentWorkspaces(snap.recentWorkspaces || []);
      setSiteConfig(snap.siteConfig);

      const nextSources: Record<string, SourceConversation> = {};
      for (const s of snap.sources) nextSources[s.id] = s;
      replaceSources(nextSources);

      // Preserve any locally dirty (unsaved) MDX page buffers during live fsnotify refreshes
      setProjects((prev) => {
        if (pageSaves.current.size === 0) return snap.projects;
        const prevById = new Map(prev.map((p) => [p.id, p]));
        return snap.projects.map((incoming) => {
          const local = prevById.get(incoming.id);
          if (!local) return incoming;
          return {
            ...incoming,
            sections: incoming.sections.map((sec) => ({
              ...sec,
              pages: sec.pages.map((p) => {
                if (!pageSaves.current.has(`${incoming.id}/${p.slug}`)) return p;
                return findWorkspacePage(local, p.slug)?.page || p;
              })
            }))
          };
        });
      });

      setLastActiveProjectIdState(snap.lastActiveProjectId);
      setSnapshotStatus("ready");
      setError("");
    } catch (err) {
      if (err instanceof StudioUnauthorizedError) {
        setNeedsRemoteToken(true);
        setSnapshotStatus("error");
      } else if (!options?.silent) {
        setSnapshotStatus("error");
        setError(err instanceof Error ? err.message : "加载工作区失败");
      }
    }
  }, [replaceSources]);

  const refreshSiteState = useCallback(async () => {
    setSiteLoadStatus("loading");
    try {
      const [cfg, status] = await Promise.all([loadSiteConfig(), getSitePublishStatus()]);
      setSiteConfig(cfg);
      setSitePublishStatus(status);
      setSiteLoadStatus("ready");
    } catch {
      setSiteLoadStatus("error");
    }
  }, []);

  const refreshGitStatus = useCallback(async () => {
    try {
      const status = await getGitStatus();
      setGitStatus(status);
    } catch {
      // Ignore transient errors when polling git status
    }
  }, []);

  useEffect(() => {
    if (initialSnapshotRequested.current) return;
    initialSnapshotRequested.current = true;
    void refreshSnapshot();
    void refreshSiteState();
    void refreshGitStatus();
  }, [refreshGitStatus, refreshSiteState, refreshSnapshot]);

  // Subscribe to Go fsnotify SSE stream for live external edit hot-sync
  useEffect(() => {
    if (!dbReady) return;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    const unsub = subscribeWorkspaceEvents(() => {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        void refreshSnapshot({ silent: true });
        void refreshGitStatus();
      }, 150);
    });
    return () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      unsub();
    };
  }, [dbReady, refreshGitStatus, refreshSnapshot]);

  // Poll pending Chrome extension pair requests in local/desktop mode
  useEffect(() => {
    if (!dbReady) return;
    const mode = getStudioBackendMode();
    if (mode !== "local" && mode !== "desktop") return;
    let stopped = false;
    const poll = async () => {
      try {
        const list = await listPendingPairRequests();
        if (!stopped) setPendingPairs(list);
      } catch {
        // ignore transient errors
      }
    };
    void poll();
    const id = setInterval(poll, 4000);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, [dbReady]);

  // Keep open tabs synced when navigating directly to `#/projects/:slug`
  useEffect(() => {
    if (route.view !== "editor") return;
    const exists = projects.some((p) => p.id === route.projectId);
    if (!exists) return;
    setLastProjectsTab(route.projectId);
    setLastActiveProjectIdState(route.projectId);
    setOpenProjectIds((prev) => (prev.includes(route.projectId) ? prev : [...prev, route.projectId]));
    void setLastActiveProjectId(route.projectId);
  }, [route, projects]);

  // ---------- Persistence Helpers ----------

  const persistProjectConfig = useCallback(async (project: StudioMdxProject) => {
    setSaveState("saving");
    try {
      await saveWorkspaceProjectConfig(project);
      setSaveState("saved");
      setLastSavedAt(new Date());
    } catch (err) {
      setSaveState("error");
      setError(err instanceof Error ? err.message : "保存项目配置失败");
    }
  }, []);

  const schedulePageSave = useCallback((projectSlug: string, pageSlug: string, rawMdx: string) => {
    const key = `${projectSlug}/${pageSlug}`;
    const previous = pageSaves.current.get(key);
    if (previous) clearTimeout(previous.timer);
    const inFlight = previous?.running ?? previous?.inFlight;
    setSaveState("saving");

    const write = async () => {
      await inFlight;
      if (pageSaves.current.get(key) !== save) return true;
      try {
        await saveWorkspacePage(projectSlug, pageSlug, rawMdx);
        if (pageSaves.current.get(key) === save) {
          pageSaves.current.delete(key);
          setSaveState("saved");
          setLastSavedAt(new Date());
        }
        return true;
      } catch (err) {
        setSaveState("error");
        setError(err instanceof Error ? err.message : "保存 MDX 页面失败");
        save.running = undefined;
        return false;
      }
    };
    const save = {
      timer: setTimeout(() => void save.flush(), 350),
      inFlight,
      running: undefined as Promise<boolean> | undefined,
      flush(): Promise<boolean> {
        clearTimeout(save.timer);
        return save.running ??= write();
      }
    };
    pageSaves.current.set(key, save);
  }, []);

  // Persist surviving references before deletion. A queued save for a removed
  // page must never recreate it after DELETE, even if a PUT is already running.
  const prepareForDeletion = useCallback(async (projectSlug?: string, pages?: string[]) => {
    if (!pageSaves.current.size) return true;
    const removing = (key: string) => projectSlug && key.startsWith(`${projectSlug}/`) &&
      (!pages || pages.includes(key.slice(projectSlug.length + 1)));
    const surviving = [...pageSaves.current].filter(([key]) => !removing(key));
    const saved = await Promise.all(surviving.map(([, save]) => save.flush()));
    if (saved.includes(false)) return false;

    const writes = [];
    for (const [key, save] of pageSaves.current) {
      if (!removing(key)) continue;
      clearTimeout(save.timer);
      pageSaves.current.delete(key);
      writes.push(save.running ?? save.inFlight);
    }
    await Promise.all(writes);
    if (!pageSaves.current.size) setSaveState("saved");
    return true;
  }, []);

  const updateProjectInState = useCallback((
    projectSlug: string,
    updater: (prev: StudioMdxProject) => StudioMdxProject,
    options?: { saveConfig?: boolean }
  ): StudioMdxProject | null => {
    let result: StudioMdxProject | null = null;
    setProjects((prev) => prev.map((p) => {
      if (p.id !== projectSlug) return p;
      result = updater(p);
      return result;
    }));
    if (result && options?.saveConfig !== false) {
      void persistProjectConfig(result);
    }
    return result;
  }, [persistProjectConfig]);

  // ---------- Navigation & Tab Actions ----------

  const openProjectInEditor = useCallback((projectId: string) => {
    setOpenProjectIds((prev) => (prev.includes(projectId) ? prev : [...prev, projectId]));
    setLastProjectsTab(projectId);
    setLastActiveProjectIdState(projectId);
    void setLastActiveProjectId(projectId);
    navigate({ view: "editor", projectId });
  }, [navigate]);

  const activateAllProjectsTab = useCallback(() => {
    setLastProjectsTab("all");
    navigate({ view: "projects" });
  }, [navigate]);

  const activateProjectsDomain = useCallback(() => {
    if (lastProjectsTab !== "all" && projectsRef.current.some((p) => p.id === lastProjectsTab)) {
      navigate({ view: "editor", projectId: lastProjectsTab });
    } else {
      navigate({ view: "projects" });
    }
  }, [lastProjectsTab, navigate]);

  const closeProjectTab = useCallback((projectId: string) => {
    const nextOpen = openProjectIdsRef.current.filter((id) => id !== projectId);
    setOpenProjectIds(nextOpen);
    if (currentRoute.current.view === "editor" && currentRoute.current.projectId === projectId) {
      if (nextOpen.length > 0) {
        const nextId = nextOpen[nextOpen.length - 1]!;
        setLastProjectsTab(nextId);
        navigate({ view: "editor", projectId: nextId });
      } else {
        setLastProjectsTab("all");
        navigate({ view: "projects" });
      }
    }
  }, [navigate]);

  // ---------- Project CRUD ----------

  const handleCreateProject = useCallback(async (
    details: ProjectDetails,
    generation?: { sources: SourceConversation[]; options: ProjectSourceOptions }
  ) => {
    const existingSlugs = projectsRef.current.map((p) => p.slug);
    let project = createEmptyWorkspaceProject(details.title, existingSlugs);
    project = {
      ...project,
      description: details.description,
      logo: details.logo,
      logoPath: details.logoPath
    };

    const widgetsToSave: Array<{ path: string; data: StudioMdxProject["widgets"][string] }> = [];
    const assetsToUpload: Parameters<typeof uploadGeneratedAssets>[0] = [];

    if (generation && generation.sources.length > 0) {
      project = { ...project, sections: [] };
      const generated = buildWorkspaceSectionsFromSources(
        generation.sources,
        project,
        generation.options.strategy,
        "selection"
      );
      const nextWidgets = { ...project.widgets };
      for (const w of generated.widgets) {
        nextWidgets[w.path] = w.data;
        widgetsToSave.push({ path: w.path, data: w.data });
      }
      assetsToUpload.push(...generated.extractedAssets);
      project = {
        ...project,
        sections: generated.sections,
        widgets: nextWidgets
      };
    }

    setSaveState("saving");
    if (assetsToUpload.length > 0) await uploadGeneratedAssets(assetsToUpload);
    for (const w of widgetsToSave) {
      await saveWorkspaceWidget(project.slug, w.path, w.data);
    }
    for (const sec of project.sections) {
      for (const page of sec.pages) {
        await saveWorkspacePage(project.slug, page.slug, page.rawMdx);
      }
    }
    await saveWorkspaceProjectConfig(project);

    setProjects((prev) => [project, ...prev]);
    setSaveState("saved");
    setLastSavedAt(new Date());
    openProjectInEditor(project.id);
    flashBanner(`已创建项目《${project.title}》`);
  }, [flashBanner, openProjectInEditor]);

  const handleUpdateProjectDetails = useCallback(async (projectId: string, details: ProjectDetails) => {
    const target = projectsRef.current.find((p) => p.id === projectId);
    if (!target) return;
    const updated: StudioMdxProject = {
      ...target,
      title: details.title,
      description: details.description,
      logo: details.logo,
      logoPath: details.logoPath,
      updatedAt: new Date().toISOString()
    };
    setProjects((prev) => prev.map((p) => (p.id === projectId ? updated : p)));
    await persistProjectConfig(updated);
    openProjectInEditor(projectId);
  }, [openProjectInEditor, persistProjectConfig]);

  const handleRenameProject = useCallback((projectId: string, title: string) => {
    updateProjectInState(projectId, (p) => ({
      ...p,
      title: title.trim() || p.title,
      updatedAt: new Date().toISOString()
    }));
  }, [updateProjectInState]);

  const handleDeleteProject = useCallback(async (projectId: string) => {
    if (!await prepareForDeletion(projectId)) return;
    setProjects((prev) => prev.filter((p) => p.id !== projectId));
    closeProjectTab(projectId);
    try {
      await deleteProjectFromDb(projectId);
      flashBanner("已删除项目目录");
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除项目失败");
    }
  }, [closeProjectTab, flashBanner, prepareForDeletion]);

  // ---------- Editor Section / Page / MDX Actions ----------

  const handleSelectPage = useCallback((pageSlug: string) => {
    if (!activeProject) return;
    setActivePageIdByProject((prev) => ({ ...prev, [activeProject.id]: pageSlug }));
  }, [activeProject]);

  const handleAddSection = useCallback((title: string) => {
    if (!activeProject) return;
    updateProjectInState(activeProject.id, (p) => addSectionToWorkspaceProject(p, title));
  }, [activeProject, updateProjectInState]);

  const handleRenameSection = useCallback((secId: string, title: string) => {
    if (!activeProject) return;
    updateProjectInState(activeProject.id, (p) => renameSectionInWorkspaceProject(p, secId, title));
  }, [activeProject, updateProjectInState]);

  const handleToggleSectionCollapsed = useCallback((secId: string) => {
    if (!activeProject) return;
    updateProjectInState(activeProject.id, (p) => toggleSectionCollapsedInWorkspaceProject(p, secId));
  }, [activeProject, updateProjectInState]);

  const handleReorderSection = useCallback((from: number, to: number) => {
    if (!activeProject) return;
    updateProjectInState(activeProject.id, (p) => reorderSectionsInWorkspaceProject(p, from, to));
  }, [activeProject, updateProjectInState]);

  const handleDeleteSection = useCallback(async (secId: string) => {
    if (!activeProject) return;
    const { project: next, deletedPageSlugs } = deleteSectionFromWorkspaceProject(activeProject, secId);
    if (!await prepareForDeletion(activeProject.slug, deletedPageSlugs)) return;
    setProjects((prev) => prev.map((p) => (p.id === activeProject.id ? next : p)));
    void persistProjectConfig(next);
    for (const slug of deletedPageSlugs) {
      void deleteWorkspacePage(activeProject.slug, slug);
    }
  }, [activeProject, persistProjectConfig, prepareForDeletion]);

  const handleAddPage = useCallback((secId: string, afterPageSlug?: string) => {
    if (!activeProject) return;
    const { project: next, page } = addPageToWorkspaceSection(activeProject, secId, afterPageSlug);
    setProjects((prev) => prev.map((p) => (p.id === activeProject.id ? next : p)));
    setActivePageIdByProject((prev) => ({ ...prev, [activeProject.id]: page.slug }));
    void saveWorkspacePage(next.slug, page.slug, page.rawMdx).then(() => persistProjectConfig(next));
  }, [activeProject, persistProjectConfig]);

  const handleAddFirstSection = useCallback(() => {
    if (!activeProject) return;
    const withSec = activeProject.sections.length > 0
      ? activeProject
      : addSectionToWorkspaceProject(activeProject, "章节一");
    const firstSecId = withSec.sections[0]!.id;
    const { project: next, page } = addPageToWorkspaceSection(withSec, firstSecId);
    setProjects((prev) => prev.map((p) => (p.id === activeProject.id ? next : p)));
    setActivePageIdByProject((prev) => ({ ...prev, [activeProject.id]: page.slug }));
    void saveWorkspacePage(next.slug, page.slug, page.rawMdx).then(() => persistProjectConfig(next));
  }, [activeProject, persistProjectConfig]);

  const handleUpdatePageMdx = useCallback((pageSlug: string, rawMdx: string) => {
    if (!activeProject) return;
    updateProjectInState(
      activeProject.id,
      (p) => updatePageMdxInWorkspaceProject(p, pageSlug, rawMdx).project,
      { saveConfig: false }
    );
    schedulePageSave(activeProject.slug, pageSlug, rawMdx);
  }, [activeProject, schedulePageSave, updateProjectInState]);

  const handleRenamePage = useCallback((pageSlug: string, title: string) => {
    if (!activeProject) return;
    const { project: next, page } = renamePageInWorkspaceProject(activeProject, pageSlug, title);
    if (!page) return;
    setProjects((prev) => prev.map((p) => (p.id === activeProject.id ? next : p)));
    schedulePageSave(activeProject.slug, page.slug, page.rawMdx);
  }, [activeProject, schedulePageSave]);

  const handleDeletePage = useCallback(async (pageSlug: string) => {
    if (!activeProject || !await prepareForDeletion(activeProject.slug, [pageSlug])) return;
    const next = deletePageFromWorkspaceProject(activeProject, pageSlug);
    setProjects((prev) => prev.map((p) => (p.id === activeProject.id ? next : p)));
    void deleteWorkspacePage(activeProject.slug, pageSlug).then(() => persistProjectConfig(next));
  }, [activeProject, persistProjectConfig, prepareForDeletion]);

  const handleMovePage = useCallback((pageSlug: string, targetSecId: string, idx?: number) => {
    if (!activeProject) return;
    updateProjectInState(activeProject.id, (p) => movePageInWorkspaceProject(p, pageSlug, targetSecId, idx));
  }, [activeProject, updateProjectInState]);

  // ---------- Source Insertion into MDX ----------

  const handleAddMessageToCurrentPage = useCallback((source: SourceConversation, messageId: string) => {
    if (!activeProject || !activePageId) return;
    const res = insertSourceMessageIntoMdxPage(activeProject, activePageId, source, messageId);
    if (!res) {
      flashBanner("该消息无可插入内容");
      return;
    }
    setProjects((prev) => prev.map((p) => (p.id === activeProject.id ? res.project : p)));
    void (async () => {
      if (res.extractedAssets.length > 0) await uploadGeneratedAssets(res.extractedAssets);
      for (const w of res.widgets) await saveWorkspaceWidget(res.project.slug, w.path, w.data);
      await saveWorkspacePage(res.project.slug, res.page.slug, res.page.rawMdx);
      setSaveState("saved");
      setLastSavedAt(new Date());
    })();
    flashBanner("已转换为 MDX 并插入当前页面");
  }, [activePageId, activeProject, flashBanner]);

  const handleAddMessageAsNewPage = useCallback((source: SourceConversation, messageId: string) => {
    if (!activeProject) return;
    const targetSecId = findWorkspacePage(activeProject, activePageId)?.section.id
      || activeProject.sections[0]?.id
      || "materials";
    const res = createMdxPageFromSourceMessage(activeProject, targetSecId, source, messageId);
    if (!res) {
      flashBanner("该消息无可建页内容");
      return;
    }
    setProjects((prev) => prev.map((p) => (p.id === activeProject.id ? res.project : p)));
    setActivePageIdByProject((prev) => ({ ...prev, [activeProject.id]: res.page.slug }));
    void (async () => {
      if (res.extractedAssets.length > 0) await uploadGeneratedAssets(res.extractedAssets);
      for (const w of res.widgets) await saveWorkspaceWidget(res.project.slug, w.path, w.data);
      await saveWorkspacePage(res.project.slug, res.page.slug, res.page.rawMdx);
      await persistProjectConfig(res.project);
    })();
    flashBanner(`已新建 MDX 页面《${res.page.title}》`);
  }, [activePageId, activeProject, flashBanner, persistProjectConfig]);

  const handleQuickInitProject = useCallback(async (
    projectId: string,
    selectedSources: SourceConversation[],
    options: ProjectSourceOptions
  ) => {
    const target = projectsRef.current.find((p) => p.id === projectId);
    if (!target || selectedSources.length === 0) return;
    const generated = buildWorkspaceSectionsFromSources(selectedSources, target, options.strategy, "selection");
    const nextWidgets = { ...target.widgets };
    for (const w of generated.widgets) nextWidgets[w.path] = w.data;
    const next: StudioMdxProject = {
      ...target,
      updatedAt: new Date().toISOString(),
      sections: [...target.sections, ...generated.sections],
      widgets: nextWidgets
    };

    setProjects((prev) => prev.map((p) => (p.id === projectId ? next : p)));
    if (generated.newPages[0]) {
      setActivePageIdByProject((prev) => ({ ...prev, [projectId]: generated.newPages[0]!.slug }));
    }
    if (generated.extractedAssets.length > 0) await uploadGeneratedAssets(generated.extractedAssets);
    for (const w of generated.widgets) await saveWorkspaceWidget(next.slug, w.path, w.data);
    for (const page of generated.newPages) await saveWorkspacePage(next.slug, page.slug, page.rawMdx);
    await persistProjectConfig(next);
    flashBanner(`已从素材生成 ${generated.newPages.length} 个 MDX 页面`);
  }, [flashBanner, persistProjectConfig]);

  // ---------- Import & Sources ----------

  const handleFiles = useCallback(async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (!files.length || importRunning.current) return;
    importRunning.current = true;
    setImportReport(null);
    setError("");

    const parsedSources: SourceConversation[] = [];
    const importedProjects: StudioMdxProject[] = [];
    const extraAssets: Parameters<typeof uploadGeneratedAssets>[0] = [];
    const failures: ImportFailure[] = [];
    let succeeded = 0;

    try {
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i]!;
        setImportProgress({ phase: "parsing", fileName: file.name, parsed: i, total: files.length });
        await yieldToMain();
        try {
          const res: StudioImportResult = await importStudioFile(file);
          succeeded += 1;
          parsedSources.push(...res.sources);
          if (res.kind === "project") {
            // Convert legacy imported project blocks into clean Workspace MDX files!
            const legacy = res.project;
            const existingSlugs = [...projectsRef.current.map((p) => p.slug), ...importedProjects.map((p) => p.slug)];
            const slug = allocateUniqueSlug(legacy.slug || legacy.title, new Set(existingSlugs), "project");
            const usedPageSlugs = new Set<string>();
            const usedWidgetIds = new Set<string>();
            const widgets: Record<string, StudioMdxProject["widgets"][string]> = {};
            const sourceAssets = res.sources.flatMap((s) => s.document.assets || []);

            const sections = legacy.sections.map((sec) => ({
              id: sec.id,
              title: sec.title,
              ...(sec.collapsed ? { collapsed: true } : {}),
              pages: sec.pages.map((pg) => {
                const pageSlug = allocateUniqueSlug(pg.title || pg.id, usedPageSlugs, "page");
                const conv = pageBlocksToWorkspaceMdx(pg.blocks, {
                  assets: sourceAssets,
                  usedWidgetIds
                });
                for (const w of conv.widgets) widgets[w.path] = w.data;
                extraAssets.push(...conv.extractedAssets);
                const rawMdx = createStarterMdx(pg.title, {
                  summary: pg.summary,
                  body: conv.markdown
                });
                return hydrateMdxPage(pageSlug, rawMdx);
              })
            }));

            importedProjects.push({
              id: slug,
              slug,
              title: legacy.title,
              description: legacy.description,
              publishStatus: legacy.publishStatus || "draft",
              tags: legacy.tags,
              createdAt: legacy.createdAt,
              updatedAt: legacy.updatedAt,
              sections,
              widgets
            });
          }
        } catch (err) {
          failures.push({ file, message: err instanceof Error ? err.message : "解析失败" });
        }
      }

      if (parsedSources.length > 0 || importedProjects.length > 0) {
        setImportProgress({ phase: "saving" });
        if (parsedSources.length > 0) {
          await saveSourcesToDb(parsedSources);
          let nextSources = { ...sourcesRef.current };
          for (const s of parsedSources) nextSources = mergeSourceIntoRecord(nextSources, s).sources;
          replaceSources(nextSources);
        }
        if (extraAssets.length > 0) await uploadGeneratedAssets(extraAssets);
        for (const proj of importedProjects) {
          for (const [wPath, wData] of Object.entries(proj.widgets)) {
            await saveWorkspaceWidget(proj.slug, wPath, wData);
          }
          for (const sec of proj.sections) {
            for (const pg of sec.pages) await saveWorkspacePage(proj.slug, pg.slug, pg.rawMdx);
          }
          await saveWorkspaceProjectConfig(proj);
        }
        if (importedProjects.length > 0) {
          setProjects((prev) => [...importedProjects, ...prev]);
        }
      }

      const sourceIds = Array.from(new Set(parsedSources.map((s) => s.id)));
      if (failures.length > 0) {
        setImportReport({ succeeded, sourceIds, failures });
      } else {
        setImportReport(null);
        if (importedProjects.length > 0) {
          openProjectInEditor(importedProjects[0]!.id);
          flashBanner(`已导入并转换为 MDX 项目《${importedProjects[0]!.title}》`);
        } else if (sourceIds.length > 0) {
          flashBanner(`已导入 ${sourceIds.length} 份素材到 sources/`);
        }
      }
    } finally {
      setImportProgress(null);
      importRunning.current = false;
    }
  }, [flashBanner, openProjectInEditor, replaceSources]);

  const retryFailedImports = useCallback(async () => {
    const failedFiles = importReport?.failures.map((f) => f.file) || [];
    if (failedFiles.length) await handleFiles(failedFiles);
  }, [handleFiles, importReport]);

  const handleDeleteSource = useCallback(async (sourceId: string) => {
    if (!await prepareForDeletion()) return;
    const next = { ...sourcesRef.current };
    delete next[sourceId];
    replaceSources(next);
    try {
      await deleteSourceFromDb(sourceId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除素材失败");
    }
  }, [prepareForDeletion, replaceSources]);

  const handleExportSourcesPack = useCallback(async (targetIds?: string[]) => {
    const chosen = targetIds?.length
      ? targetIds.map((id) => sourcesRef.current[id]).filter((s): s is SourceConversation => Boolean(s))
      : Object.values(sourcesRef.current);
    if (!chosen.length) {
      flashBanner("暂无可导出的素材");
      return;
    }
    const output = await exportSourcesPackAsync(chosen);
    await triggerStudioDownload(output);
    flashBanner(`已导出 ${chosen.length} 份素材包`);
  }, [flashBanner]);

  const handleExportProject = useCallback(async (projectId: string, format: ExportFormat, settings: ExportSettings) => {
    const target = projectsRef.current.find((p) => p.id === projectId);
    if (!target) return;
    try {
      const output = await exportWorkspaceProjectAsync(target, sourcesRef.current, format, settings);
      await triggerStudioDownload(output);
      flashBanner(`已导出 ${output.filename}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "导出失败");
    }
  }, [flashBanner]);

  // ---------- Site Config & Publish ----------

  const persistUpdatedProjects = useCallback(async (updatedProjects: StudioMdxProject[]) => {
    const byId = new Map(updatedProjects.map((p) => [p.id, p]));
    setProjects((prev) => prev.map((p) => byId.get(p.id) || p));
    for (const p of updatedProjects) {
      await saveWorkspaceProjectConfig(p);
    }
  }, []);

  const handleSaveSiteConfig = useCallback(async (config: SiteConfig, updatedProjects: StudioMdxProject[]) => {
    await persistUpdatedProjects(updatedProjects);
    const saved = await saveSiteConfig(config, projectsRef.current.map((p) => p.slug));
    setSiteConfig(saved);
  }, [persistUpdatedProjects]);

  const handlePublishSite = useCallback(async (
    config: SiteConfig,
    updatedProjects: StudioMdxProject[],
    selectedProjects: StudioMdxProject[]
  ) => {
    await persistUpdatedProjects(updatedProjects);
    const saved = await saveSiteConfig(config, selectedProjects.map((p) => p.slug));
    setSiteConfig(saved);
    const { status } = await publishStaticSiteAsync(saved, selectedProjects, sourcesRef.current);
    setSitePublishStatus(status);
    const isRemote = getStudioBackendMode() === "remote";
    flashBanner(
      isRemote
        ? `公开静态站点已发布（${status.projectCount} 个项目 · ${status.pageCount} 页）`
        : `本地预览站点已构建（${status.projectCount} 个项目 · ${status.pageCount} 页）`,
      isRemote ? "打开站点" : "打开本地预览",
      () => { void openExternalUrl(resolveSitePreviewUrl(status)); }
    );
    return status;
  }, [flashBanner, persistUpdatedProjects]);

  const handleDownloadSiteZip = useCallback(async (
    config: SiteConfig,
    updatedProjects: StudioMdxProject[],
    selectedProjects: StudioMdxProject[]
  ) => {
    await persistUpdatedProjects(updatedProjects);
    const { output } = await exportStaticSiteZipAsync(config, selectedProjects, sourcesRef.current);
    await triggerStudioDownload(output);
    flashBanner(`已导出静态站部署包 ${output.filename}`);
  }, [flashBanner, persistUpdatedProjects]);

  // ---------- Workspace Switch & Git Quick Operations ----------

  const handleSwitchWorkspace = useCallback(async (req: SwitchWorkspaceRequest) => {
    for (const save of pageSaves.current.values()) clearTimeout(save.timer);
    pageSaves.current.clear();

    const switched = await switchWorkspace(req);
    setWorkspaceDir(switched.workspaceDir);
    setRecentWorkspaces(switched.recentWorkspaces);
    if (switched.git) setGitStatus(switched.git);
    setOpenProjectIds([]);
    setActivePageIdByProject({});
    setLastProjectsTab("all");
    setLastActiveProjectIdState(null);
    navigate({ view: "projects" });

    await Promise.all([
      refreshSnapshot(),
      refreshSiteState(),
      refreshGitStatus()
    ]);
    flashBanner(`已切换工作区：${switched.workspaceDir}`);
  }, [flashBanner, navigate, refreshGitStatus, refreshSiteState, refreshSnapshot]);

  const handleGitInit = useCallback(async (remoteUrl?: string) => {
    const next = await initGitRepo(remoteUrl);
    setGitStatus(next);
  }, []);

  const handleGitSetRemote = useCallback(async (remoteUrl: string) => {
    const next = await setGitRemote(remoteUrl);
    setGitStatus(next);
  }, []);

  const handleGitCommit = useCallback(async (message: string, push: boolean): Promise<string> => {
    const res = await commitGitChanges(message, push);
    setGitStatus(res.status);
    if (res.pushed) {
      const hash = res.commit?.shortHash ? ` (${res.commit.shortHash})` : "";
      const summary = `已提交并推送到远程${hash}`;
      flashBanner(summary);
      return summary;
    }
    if (res.committed) {
      const hash = res.commit?.shortHash ? ` (${res.commit.shortHash})` : "";
      const summary = `已创建本地提交${hash}`;
      flashBanner(summary);
      return summary;
    }
    return "工作区没有需要提交的新改动";
  }, [flashBanner]);

  const handleGitPush = useCallback(async (): Promise<string> => {
    const res = await pushGitChanges();
    setGitStatus(res.status);
    const summary = "已推送本地提交到远程仓库";
    flashBanner(summary);
    return summary;
  }, [flashBanner]);

  // ---------- Pairing & Remote Token ----------

  const handleApprovePair = useCallback(async (id: string) => {
    await approvePairRequest(id);
    setPendingPairs((prev) => prev.filter((p) => p.id !== id));
    flashBanner("已批准扩展配对请求");
  }, [flashBanner]);

  const handleRejectPair = useCallback(async (id: string) => {
    await rejectPairRequest(id);
    setPendingPairs((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const handleUpdateRemoteToken = useCallback(async (token: string | null) => {
    setStudioAuthToken(token);
    await refreshSnapshot();
    await refreshSiteState();
  }, [refreshSiteState, refreshSnapshot]);

  const activeMessageCount = useMemo(() => {
    if (!activeProject) return 0;
    return collectProjectPageSlugs(activeProject).size;
  }, [activeProject]);

  return {
    backendMode: getStudioBackendMode(),
    studioHealth: getStudioHealth(),
    workspaceDir,
    recentWorkspaces,
    gitStatus,
    sourcesMap,
    sourcesList,
    projects,
    openProjects,
    activeProject,
    activePageId,
    activeMessageCount,
    snapshotStatus,
    dbReady,
    saveState,
    lastSavedAt,
    rightPanelMode,
    setRightPanelMode,
    outlineOpen,
    setOutlineOpen,
    quickInitTarget,
    setQuickInitTarget,
    exportTargetProjectId,
    setExportTargetProjectId,
    siteConfig,
    sitePublishStatus,
    siteLoadStatus,
    error,
    setError,
    statusBanner,
    setStatusBanner,
    importProgress,
    importReport,
    setImportReport,
    pendingPairs,
    needsRemoteToken,
    savedRemoteToken: getStudioAuthToken(),
    refreshSnapshot,
    refreshSiteState,
    refreshGitStatus,
    handleSwitchWorkspace,
    handleGitInit,
    handleGitSetRemote,
    handleGitCommit,
    handleGitPush,
    openProjectInEditor,
    activateAllProjectsTab,
    activateProjectsDomain,
    closeProjectTab,
    handleCreateProject,
    handleUpdateProjectDetails,
    handleRenameProject,
    handleDeleteProject,
    handleSelectPage,
    handleAddSection,
    handleRenameSection,
    handleToggleSectionCollapsed,
    handleReorderSection,
    handleDeleteSection,
    handleAddPage,
    handleAddFirstSection,
    handleUpdatePageMdx,
    handleRenamePage,
    handleDeletePage,
    handleMovePage,
    handleAddMessageToCurrentPage,
    handleAddMessageAsNewPage,
    handleQuickInitProject,
    handleFiles,
    retryFailedImports,
    handleDeleteSource,
    handleExportSourcesPack,
    handleExportProject,
    handleSaveSiteConfig,
    handlePublishSite,
    handleDownloadSiteZip,
    handleApprovePair,
    handleRejectPair,
    handleUpdateRemoteToken,
    extractMessageTitle
  };
}
