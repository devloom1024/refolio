import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { ChevronDown, Download, ExternalLink, FileEdit } from "lucide-react";
import type { SiteConfig, SourceConversation } from "@core/contracts";
import { countWorkspaceProjectPages, type StudioMdxProject } from "../lib/workspace-project";
import { slugify } from "@site/slug";
import { Button, buttonVariants } from "@refolio/ui/components/button";
import { Checkbox } from "@refolio/ui/components/checkbox";
import { Input } from "@refolio/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@refolio/ui/components/native-select";
import { Skeleton } from "@refolio/ui/components/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@refolio/ui/components/tabs";
import { Textarea } from "@refolio/ui/components/textarea";
import { ProjectMark } from "../components/ProjectMark";
import { SiteDraftPreview } from "../components/SiteDraftPreview";
import { SiteThemeSettings } from "../components/SiteThemeSettings";
import { getSelectedSiteTheme, parseSiteThemePack } from "@site/theme";
import { cn } from "../lib/utils";
import { usePaneContainerWidth } from "../lib/pane-width";
import type { StudioSnapshotStatus } from "../state/useStudioStore";
import { openExternalUrl, type SitePublishStatus, type StudioBackendMode } from "../storage/studio-db";
import { resolveSitePreviewUrl } from "../loaders/site-publisher";

type ProjectDraft = { included: boolean; slug: string; tagsText: string; entryPageId: string };
type SitePanel = "catalog" | "settings" | "preview";
type SiteAction = "save" | "publish" | "zip";

type SiteViewProps = {
  macDesktop: boolean;
  loadStatus: StudioSnapshotStatus;
  onRetryLoad: () => Promise<void>;
  projects: StudioMdxProject[];
  sources: Record<string, SourceConversation>;
  initialConfig: SiteConfig;
  publishStatus: SitePublishStatus | null;
  backendMode: StudioBackendMode;
  onSaveConfig: (config: SiteConfig, updatedProjects: StudioMdxProject[]) => Promise<void>;
  onPublish: (config: SiteConfig, updatedProjects: StudioMdxProject[], selectedProjects: StudioMdxProject[]) => Promise<SitePublishStatus | void>;
  onDownloadZip: (config: SiteConfig, updatedProjects: StudioMdxProject[], selectedProjects: StudioMdxProject[]) => Promise<void>;
  onOpenProject: (projectId: string) => void;
};

function getProjectDraft(project: StudioMdxProject, autoSelect: boolean, hasPages: boolean): ProjectDraft {
  return {
    included: hasPages && (autoSelect || project.publishStatus === "published"),
    slug: project.slug || slugify(project.title, "tutorial"),
    tagsText: (project.tags || []).join(", "),
    entryPageId: project.siteEntryPageId || ""
  };
}

function applyProjectDraft(project: StudioMdxProject, draft: ProjectDraft): StudioMdxProject {
  const tags = draft.tagsText.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean);
  const slug = draft.slug.trim() ? slugify(draft.slug.trim(), "tutorial") : project.slug || slugify(project.title, "tutorial");
  const publishStatus = draft.included ? "published" : "draft";
  const siteEntryPageId = draft.entryPageId || undefined;
  if (project.slug === slug && project.publishStatus === publishStatus && project.siteEntryPageId === siteEntryPageId
    && JSON.stringify(project.tags || []) === JSON.stringify(tags)) return project;
  return { ...project, slug, tags, publishStatus, siteEntryPageId };
}

export function SiteView({ loadStatus, onRetryLoad, ...props }: SiteViewProps) {
  if (loadStatus === "ready") return <SiteEditor {...props} />;
  return (
    <div className="studio-site flex min-h-0 flex-1 flex-col bg-background">
      <header className={cn("studio-site-header px-5 py-3.5", props.macDesktop && "pt-8")}>
        <h1 className="text-xl font-semibold tracking-tight">站点与发布</h1>
      </header>
      {loadStatus === "loading" ? (
        <div className="studio-site-layout" aria-busy="true">
          <span role="status" className="sr-only">正在加载站点</span>
          <div className="flex flex-col gap-4 p-6" aria-hidden="true">
            <Skeleton className="h-6 w-36 motion-reduce:animate-none" />
            <Skeleton className="h-12 w-full motion-reduce:animate-none" />
            <Skeleton className="h-12 w-full motion-reduce:animate-none" />
          </div>
          <div className="hidden p-6 lg:block" aria-hidden="true">
            <Skeleton className="h-96 w-full motion-reduce:animate-none" />
          </div>
        </div>
      ) : (
        <section className="flex flex-col items-center gap-3 px-4 py-12">
          <h2 role="alert" className="font-semibold">站点加载失败</h2>
          <Button variant="outline" onClick={() => { void onRetryLoad(); }}>重试</Button>
        </section>
      )}
    </div>
  );
}

function SiteEditor({
  macDesktop, projects, sources, initialConfig, publishStatus, backendMode,
  onSaveConfig, onPublish, onDownloadZip, onOpenProject
}: Omit<SiteViewProps, "loadStatus" | "onRetryLoad">) {
  const [config, setConfig] = useState(initialConfig);
  const [edits, setEdits] = useState<Record<string, Partial<ProjectDraft>>>({});
  const [openProjectId, setOpenProjectId] = useState<string | null>(null);
  const [panel, setPanel] = useState<SitePanel>("catalog");
  const [busy, setBusy] = useState<SiteAction | null>(null);
  const [feedback, setFeedback] = useState("");
  const [publishWarnings, setPublishWarnings] = useState<string[]>(() => publishStatus?.warnings || []);
  const [savedNotice, setSavedNotice] = useState(false);
  const { ref, width } = usePaneContainerWidth();
  const compact = width > 0 && width < 1000;

  useEffect(() => setConfig(initialConfig), [initialConfig]);

  const catalog = useMemo(() => {
    const autoSelect = !initialConfig.projectSelectionConfigured && !projects.some((project) => project.publishStatus === "published");
    return projects.map((project) => {
      const pages = countWorkspaceProjectPages(project).publishedPages;
      const defaults = getProjectDraft(project, autoSelect, pages > 0);
      const draft = { ...defaults, ...edits[project.id] };
      if (pages === 0) draft.included = false;
      if (draft.entryPageId && !project.sections.some((section) =>
        section.pages.some((page) => page.id === draft.entryPageId && !page.draft)
      )) draft.entryPageId = "";
      return { project, pages, defaults, draft };
    });
  }, [projects, edits, initialConfig.projectSelectionConfigured]);

  const selection = useMemo(() => catalog.flatMap(({ project, pages, draft }) =>
    pages > 0 && draft.included ? [{ project: applyProjectDraft(project, draft), pages }] : []
  ), [catalog]);
  const selectedProjects = useMemo(() => selection.map(({ project }) => project), [selection]);
  const pages = selection.reduce((total, item) => total + item.pages, 0);
  const dirty = JSON.stringify(config) !== JSON.stringify(initialConfig)
    || catalog.some(({ defaults, draft }) => JSON.stringify(defaults) !== JSON.stringify(draft));
  const canPublish = backendMode !== "memory";
  const isRemote = backendMode === "remote";

  function updateDraft(id: string, update: Partial<ProjectDraft>) {
    setEdits((previous) => ({ ...previous, [id]: { ...previous[id], ...update } }));
  }

  async function run(action: SiteAction) {
    const now = new Date().toISOString();
    const updated = catalog.map(({ project, draft }) => {
      const merged = applyProjectDraft(project, draft);
      return merged === project ? project : { ...merged, updatedAt: now };
    });
    const selected = updated.filter((project, index) => catalog[index]?.draft.included);
    setBusy(action);
    setFeedback("");
    setSavedNotice(false);
    try {
      const theme = getSelectedSiteTheme(config);
      if (theme) parseSiteThemePack(theme);
      const next = { ...config, projectSelectionConfigured: true };
      if (action === "save") await onSaveConfig(next, updated);
      if (action === "publish") {
        const resStatus = await onPublish(next, updated, selected);
        setPublishWarnings(resStatus?.warnings || []);
      }
      if (action === "zip") await onDownloadZip(next, updated, selected);
      // Keep the current selection when the user saves an explicitly empty directory.
      setEdits(Object.fromEntries(catalog.map(({ project, draft }) => [project.id, { included: draft.included }])));
      setSavedNotice(action === "save");
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "操作失败");
    } finally {
      setBusy(null);
    }
  }

  const preview = <SiteDraftPreview config={config} projects={selectedProjects} sources={sources} />;

  return (
    <div ref={ref} className="studio-site flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      <header className={cn("studio-site-header wails-drag-bar px-5 py-3.5", macDesktop && "pt-8")}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-xl font-semibold tracking-tight">站点与发布</h1>
          <span className="text-xs text-muted-foreground" role="status">
            {dirty
              ? "未保存的更改"
              : savedNotice
                ? "配置已保存"
                : publishStatus?.published
                  ? (isRemote ? "已发布" : `本地预览已构建（${publishStatus.projectCount} 个项目 · ${publishStatus.pageCount} 页）`)
                  : (isRemote ? "未发布" : "尚未本地构建")}
          </span>
        </div>
        <div role="group" aria-label="站点操作" className="flex flex-wrap items-center gap-1.5">
          {publishStatus?.published && (
            <a href={resolveSitePreviewUrl(publishStatus)} target="_blank" rel="noopener noreferrer"
              className={buttonVariants({ variant: "outline", size: "sm" })}
              onClick={backendMode === "desktop" ? (event) => { event.preventDefault(); void openExternalUrl(resolveSitePreviewUrl(publishStatus)); } : undefined}>
              {isRemote ? "查看已发布站点" : "打开本地站点"}<ExternalLink data-icon="inline-end" aria-hidden="true" />
            </a>
          )}
          <Button variant="ghost" size="sm" disabled={Boolean(busy)} onClick={() => { void run("save"); }}>
            {busy === "save" ? "保存中…" : "保存配置"}
          </Button>
          <Button variant={canPublish ? "outline" : "default"} size="sm" disabled={Boolean(busy) || !selection.length} onClick={() => { void run("zip"); }}>
            <Download data-icon="inline-start" aria-hidden="true" />{busy === "zip" ? "导出中…" : "导出 ZIP"}
          </Button>
          {canPublish && (
            <Button size="sm" disabled={Boolean(busy) || !selection.length} onClick={() => { void run("publish"); }}>
              {busy === "publish"
                ? (isRemote ? "发布中…" : "构建中…")
                : (isRemote ? "发布公开站点" : "构建本地预览")}
            </Button>
          )}
        </div>
      </header>
      {feedback && <p className="border-b border-destructive/30 px-5 py-2 text-sm text-destructive" role="alert">{feedback}</p>}
      {publishWarnings.length > 0 && (
        <div className="border-b border-amber-500/30 bg-amber-500/8 px-5 py-2 text-xs text-amber-800 dark:text-amber-300" role="status">
          已完成构建，但有 {publishWarnings.length} 项缺失资源被跳过：{publishWarnings.slice(0, 3).join("；")}
          {publishWarnings.length > 3 ? ` 等共 ${publishWarnings.length} 项` : ""}
        </div>
      )}

      <div className={cn("studio-site-layout min-h-0 flex-1", compact && "is-compact")}>
        <Tabs value={!compact && panel === "preview" ? "catalog" : panel} onValueChange={(value) => setPanel(value as SitePanel)} className="studio-site-editor min-h-0 min-w-0 overflow-hidden gap-0">
          <div className="shrink-0 border-b border-(--studio-chrome-border) px-3 pt-2 pb-1 sm:px-5">
            <TabsList variant="line" aria-label="站点工作区">
              <TabsTrigger value="catalog">发布目录</TabsTrigger>
              <TabsTrigger value="settings">站点设置</TabsTrigger>
              {compact && <TabsTrigger value="preview">草稿预览</TabsTrigger>}
            </TabsList>
          </div>

          <TabsContent value="catalog" className="studio-scroll-region min-h-0 overflow-y-auto px-3 pt-4 pb-6 sm:px-5">
            <p className="mb-3 text-xs text-muted-foreground tabular-nums">将发布 {selection.length} 个项目，共 {pages} 页</p>
            {catalog.length === 0 ? <p className="border-t border-(--studio-chrome-border) py-5 text-muted-foreground">在项目库创建项目并添加页面后，即可在这里发布。</p> : (
              <ul className="divide-y divide-(--studio-chrome-border) border-y border-(--studio-chrome-border)">
                {catalog.map(({ project, draft, pages: pageCount }) => {
                  const expanded = openProjectId === project.id;
                  const id = `site-project-${project.id}`;
                  return (
                    <li key={project.id} className="py-2">
                      <div className="flex items-center gap-1.5">
                        <Checkbox id={id} checked={draft.included} disabled={!pageCount || Boolean(busy)}
                          onCheckedChange={(included) => updateDraft(project.id, { included })} />
                        <label htmlFor={id} className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden py-1.5 font-medium">
                          <ProjectMark title={project.title} logo={project.logo} logoPath={project.logoPath} className="size-5 rounded-sm text-xs" />
                          <span className="truncate" title={project.title}>{project.title || "未命名项目"}</span>
                        </label>
                        <Button size="sm" variant="ghost" aria-label={`${expanded ? "收起" : "展开"}${project.title || "项目"}的发布设置`}
                          aria-expanded={expanded} aria-controls={`${id}-settings`} onClick={() => setOpenProjectId(expanded ? null : project.id)}>
                          设置<ChevronDown data-icon="inline-end" className={cn(expanded && "rotate-180")} aria-hidden="true" />
                        </Button>
                      </div>
                      {!pageCount && <p className="py-1 pl-6 text-xs text-muted-foreground">没有可发布的页面</p>}
                      <div id={`${id}-settings`} hidden={!expanded}>
                        {expanded && (
                          <div className="mt-1 flex flex-col gap-3 rounded-lg bg-muted/45 p-3">
                            <label className="flex min-w-0 flex-col gap-1.5 text-xs">
                              发布路径
                              <Input value={draft.slug} disabled={Boolean(busy)} spellCheck={false} autoCapitalize="none"
                                placeholder="my-tutorial" className="font-mono" onChange={(e) => updateDraft(project.id, { slug: e.target.value })} />
                            </label>
                            <label className="flex min-w-0 flex-col gap-1.5 text-xs">
                              分类标签（逗号分隔）
                              <Input value={draft.tagsText} disabled={Boolean(busy)} onChange={(e) => updateDraft(project.id, { tagsText: e.target.value })} />
                            </label>
                            <label className="flex min-w-0 flex-col gap-1.5 text-xs">
                              开始阅读入口
                              <NativeSelect className="w-full" disabled={!pageCount || Boolean(busy)} value={draft.entryPageId}
                                onChange={(event) => updateDraft(project.id, { entryPageId: event.target.value })}>
                                <NativeSelectOption value="">第一篇已选文章</NativeSelectOption>
                                {project.sections.flatMap((section) => section.pages.filter((page) => !page.draft).map((page) =>
                                  <NativeSelectOption key={page.id} value={page.id}>{page.title}</NativeSelectOption>
                                ))}
                              </NativeSelect>
                            </label>
                            <Button variant="ghost" size="sm" className="self-start" onClick={() => onOpenProject(project.id)}>
                              <FileEdit data-icon="inline-start" aria-hidden="true" />编辑项目
                            </Button>
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </TabsContent>

          <TabsContent value="settings" className="studio-scroll-region min-h-0 overflow-y-auto px-3 pt-4 pb-6 sm:px-5">
            <SiteSettingsFields config={config} onChange={setConfig} disabled={Boolean(busy)} />
          </TabsContent>
          {compact && <TabsContent value="preview" className="min-h-0 overflow-hidden">{preview}</TabsContent>}
        </Tabs>

        {!compact && preview}
      </div>
    </div>
  );
}

function SiteSettingsFields({ config, onChange, disabled }: {
  config: SiteConfig;
  onChange: Dispatch<SetStateAction<SiteConfig>>;
  disabled: boolean;
}) {
  return (
    <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-4">
      <label className="flex flex-col gap-1.5 text-xs">站点标题
        <Input value={config.title} onChange={(e) => onChange({ ...config, title: e.target.value })} />
      </label>
      <label className="flex flex-col gap-1.5 text-xs">站点简介
        <Textarea value={config.description} rows={3} onChange={(e) => onChange({ ...config, description: e.target.value })} />
      </label>
      <label className="flex flex-col gap-1.5 text-xs">部署路径前缀
        <Input value={config.basePath} placeholder="/" spellCheck={false} className="font-mono"
          onChange={(e) => onChange({ ...config, basePath: e.target.value })} />
      </label>
      <SiteThemeSettings config={config} onChange={onChange} disabled={disabled} />
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={Boolean(config.showSourceAttribution)} onCheckedChange={(checked) => onChange({ ...config, showSourceAttribution: checked })} />
        在页底显示原始对话来源
      </label>
    </fieldset>
  );
}
