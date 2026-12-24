import type {
  InteractiveData,
  PageInitStrategy,
  ProjectLogo,
  ProjectPublishStatus,
  SourceConversation,
  SourceSortOrder
} from "@core/contracts";
import { extractMessageTitle } from "@core/bundle";
import { parseMdxPage, serializeMdxFrontmatter, updateMdxFrontmatter } from "@core/mdx-document";
import { sortSources } from "@core/project";
import {
  sourceConversationToMdxPage,
  sourceMessageToMdx,
  type GeneratedAssetFile,
  type GeneratedWidgetFile
} from "@core/source-to-mdx";
import {
  canonicalAssetPath,
  normalizeWorkspaceSlug,
  pageRelativeAssetPath,
  type WorkspaceProjectConfig
} from "@core/workspace-schema";
import type { WorkspaceLoadedProject } from "@site/workspace-builder";

export type StudioMdxPage = {
  /** Page slug (filename without `.mdx`) */
  id: string;
  slug: string;
  title: string;
  summary?: string;
  draft?: boolean;
  tags?: string[];
  sources?: string[];
  rawMdx: string;
  updatedAt?: string;
};

export type StudioMdxSection = {
  id: string;
  title: string;
  collapsed?: boolean;
  pages: StudioMdxPage[];
};

export type StudioMdxProject = {
  /** Project slug (directory name under `projects/`) */
  id: string;
  slug: string;
  title: string;
  description?: string;
  logo?: ProjectLogo;
  logoPath?: string;
  publishStatus: ProjectPublishStatus;
  siteEntryPageId?: string;
  tags?: string[];
  createdAt: string;
  updatedAt: string;
  sections: StudioMdxSection[];
  /** Map of canonical widget path (`widgets/<id>.dil.json`) -> InteractiveData */
  widgets: Record<string, InteractiveData>;
};

export function allocateUniqueSlug(raw: string, used: Set<string>, fallbackPrefix = "item"): string {
  const base = normalizeWorkspaceSlug(raw, fallbackPrefix);
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let n = 2;
  while (used.has(`${base}-${n}`)) n += 1;
  const candidate = `${base}-${n}`;
  used.add(candidate);
  return candidate;
}

export function createStarterMdx(title: string, extra?: { summary?: string; sources?: string[]; body?: string }): string {
  const now = new Date().toISOString();
  const fm = serializeMdxFrontmatter({
    title: title.trim() || "未命名页面",
    ...(extra?.summary?.trim() ? { summary: extra.summary.trim() } : {}),
    draft: false,
    ...(extra?.sources?.length ? { sources: extra.sources } : {}),
    createdAt: now,
    updatedAt: now
  });
  const body = extra?.body?.trim() || "";
  return body ? `${fm}\n${body}\n` : `${fm}\n`;
}

export function hydrateMdxPage(slug: string, rawMdx: string, fallbackUpdatedAt?: string): StudioMdxPage {
  const parsed = parseMdxPage(rawMdx, { fileSlug: slug });
  return {
    id: slug,
    slug,
    title: parsed.title,
    summary: parsed.frontmatter.summary,
    draft: parsed.frontmatter.draft ?? false,
    tags: parsed.frontmatter.tags,
    sources: parsed.frontmatter.sources,
    rawMdx,
    updatedAt: parsed.frontmatter.updatedAt || fallbackUpdatedAt
  };
}

export function widgetIdFromPath(widgetPath: string): string {
  const widgetId = /^widgets\/([a-zA-Z0-9][a-zA-Z0-9._-]{0,127})\.dil\.json$/.exec(widgetPath)?.[1];
  if (!widgetId || widgetId.includes("..")) throw new Error("无效的交互组件路径");
  return widgetId;
}

export function hydrateWorkspaceProject(
  slug: string,
  config: WorkspaceProjectConfig,
  pageMap: ReadonlyMap<string, StudioMdxPage>,
  widgets: StudioMdxProject["widgets"]
): StudioMdxProject {
  const sections: StudioMdxSection[] = (config.sections || []).map((sec) => ({
    id: sec.id,
    title: sec.title,
    ...(sec.collapsed ? { collapsed: true } : {}),
    pages: sec.pages
      .map((pageSlug) => pageMap.get(pageSlug))
      .filter((p): p is StudioMdxPage => Boolean(p))
  }));

  const now = new Date().toISOString();
  return {
    id: slug,
    slug,
    title: config.title || slug,
    description: config.description,
    logoPath: config.logo,
    publishStatus: config.publishStatus === "published" ? "published" : "draft",
    siteEntryPageId: config.entryPage,
    tags: config.tags,
    createdAt: config.createdAt || now,
    updatedAt: config.updatedAt || now,
    sections,
    widgets
  };
}

export function createEmptyWorkspaceProject(
  title = "未命名项目",
  existingSlugs: Iterable<string> = [],
  explicitSlug?: string
): StudioMdxProject {
  const used = new Set(existingSlugs);
  const slug = allocateUniqueSlug(explicitSlug || title, used, "project");
  const now = new Date().toISOString();
  const introSlug = "intro";
  const introMdx = createStarterMdx("开始写作");
  return {
    id: slug,
    slug,
    title: title.trim() || "未命名项目",
    publishStatus: "draft",
    createdAt: now,
    updatedAt: now,
    sections: [
      {
        id: "overview",
        title: "章节一",
        pages: [hydrateMdxPage(introSlug, introMdx, now)]
      }
    ],
    widgets: {}
  };
}

export function findWorkspacePage(
  project: StudioMdxProject | null | undefined,
  pageSlug: string | null | undefined
): { section: StudioMdxSection; page: StudioMdxPage } | null {
  if (!project || !pageSlug) return null;
  for (const section of project.sections) {
    const page = section.pages.find((p) => p.id === pageSlug || p.slug === pageSlug);
    if (page) return { section, page };
  }
  return null;
}

export function firstWorkspacePageSlug(project?: StudioMdxProject | null): string | null {
  if (!project) return null;
  for (const section of project.sections) {
    if (section.pages.length > 0) return section.pages[0]!.slug;
  }
  return null;
}

export function countWorkspaceProjectPages(project: StudioMdxProject): { totalPages: number; publishedPages: number } {
  let totalPages = 0;
  let publishedPages = 0;
  for (const sec of project.sections) {
    for (const page of sec.pages) {
      totalPages += 1;
      if (!page.draft) publishedPages += 1;
    }
  }
  return { totalPages, publishedPages };
}

export function collectProjectPageSlugs(project: StudioMdxProject): Set<string> {
  const used = new Set<string>();
  for (const sec of project.sections) {
    for (const page of sec.pages) used.add(page.slug);
  }
  return used;
}

export function toWorkspaceProjectConfig(project: StudioMdxProject): WorkspaceProjectConfig {
  const logoPath = project.logoPath
    || (project.logo?.assetHash ? pageRelativeAssetPath(canonicalAssetPath(project.logo.assetHash, project.logo.mime)) : undefined);
  return {
    title: project.title,
    ...(project.description?.trim() ? { description: project.description.trim() } : {}),
    publishStatus: project.publishStatus === "published" ? "published" : "draft",
    ...(logoPath ? { logo: logoPath } : {}),
    ...(project.tags?.length ? { tags: project.tags } : {}),
    ...(project.siteEntryPageId ? { entryPage: project.siteEntryPageId } : {}),
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    sections: project.sections.map((sec) => ({
      id: sec.id,
      title: sec.title,
      ...(sec.collapsed ? { collapsed: true } : {}),
      pages: sec.pages.map((p) => p.slug)
    }))
  };
}

export function toWorkspaceLoadedProject(project: StudioMdxProject): WorkspaceLoadedProject {
  const pages: Record<string, string> = {};
  for (const sec of project.sections) {
    for (const page of sec.pages) {
      pages[page.slug] = page.rawMdx;
    }
  }
  return {
    slug: project.slug,
    config: toWorkspaceProjectConfig(project),
    pages,
    widgets: { ...project.widgets }
  };
}

export function addSectionToWorkspaceProject(project: StudioMdxProject, title: string): StudioMdxProject {
  const usedSecIds = new Set(project.sections.map((s) => s.id));
  const id = allocateUniqueSlug(title || "section", usedSecIds, "section");
  return {
    ...project,
    updatedAt: new Date().toISOString(),
    sections: [...project.sections, { id, title: title.trim() || "新章节", pages: [] }]
  };
}

export function renameSectionInWorkspaceProject(
  project: StudioMdxProject,
  sectionId: string,
  title: string
): StudioMdxProject {
  return {
    ...project,
    updatedAt: new Date().toISOString(),
    sections: project.sections.map((s) => (s.id === sectionId ? { ...s, title: title.trim() || s.title } : s))
  };
}

export function toggleSectionCollapsedInWorkspaceProject(
  project: StudioMdxProject,
  sectionId: string
): StudioMdxProject {
  return {
    ...project,
    sections: project.sections.map((s) => (s.id === sectionId ? { ...s, collapsed: !s.collapsed } : s))
  };
}

export function reorderSectionsInWorkspaceProject(
  project: StudioMdxProject,
  fromIndex: number,
  toIndex: number
): StudioMdxProject {
  if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= project.sections.length || toIndex >= project.sections.length) {
    return project;
  }
  const next = [...project.sections];
  const [moved] = next.splice(fromIndex, 1);
  if (!moved) return project;
  next.splice(toIndex, 0, moved);
  return { ...project, updatedAt: new Date().toISOString(), sections: next };
}

export function deleteSectionFromWorkspaceProject(
  project: StudioMdxProject,
  sectionId: string
): { project: StudioMdxProject; deletedPageSlugs: string[] } {
  const target = project.sections.find((s) => s.id === sectionId);
  const deletedPageSlugs = target ? target.pages.map((p) => p.slug) : [];
  return {
    project: {
      ...project,
      updatedAt: new Date().toISOString(),
      sections: project.sections.filter((s) => s.id !== sectionId)
    },
    deletedPageSlugs
  };
}

export function addPageToWorkspaceSection(
  project: StudioMdxProject,
  sectionId: string,
  afterPageSlug?: string,
  initialTitle = "未命名页面",
  initialRawMdx?: string
): { project: StudioMdxProject; page: StudioMdxPage } {
  const used = collectProjectPageSlugs(project);
  const pageSlug = allocateUniqueSlug(initialTitle, used, "page");
  const now = new Date().toISOString();
  const rawMdx = initialRawMdx ?? createStarterMdx(initialTitle);
  const page = hydrateMdxPage(pageSlug, rawMdx, now);

  const sections = project.sections.map((sec) => {
    if (sec.id !== sectionId) return sec;
    if (!afterPageSlug) return { ...sec, collapsed: false, pages: [...sec.pages, page] };
    const idx = sec.pages.findIndex((p) => p.slug === afterPageSlug);
    if (idx < 0) return { ...sec, collapsed: false, pages: [...sec.pages, page] };
    const nextPages = [...sec.pages];
    nextPages.splice(idx + 1, 0, page);
    return { ...sec, collapsed: false, pages: nextPages };
  });

  return {
    project: { ...project, updatedAt: now, sections },
    page
  };
}

export function updatePageMdxInWorkspaceProject(
  project: StudioMdxProject,
  pageSlug: string,
  rawMdx: string
): { project: StudioMdxProject; page: StudioMdxPage | null } {
  const now = new Date().toISOString();
  let updatedPage: StudioMdxPage | null = null;
  const sections = project.sections.map((sec) => ({
    ...sec,
    pages: sec.pages.map((p) => {
      if (p.slug !== pageSlug) return p;
      updatedPage = hydrateMdxPage(pageSlug, rawMdx, now);
      return updatedPage;
    })
  }));
  return {
    project: { ...project, updatedAt: now, sections },
    page: updatedPage
  };
}

export function renamePageInWorkspaceProject(
  project: StudioMdxProject,
  pageSlug: string,
  nextTitle: string
): { project: StudioMdxProject; page: StudioMdxPage | null } {
  const found = findWorkspacePage(project, pageSlug);
  if (!found) return { project, page: null };
  const trimmed = nextTitle.trim();
  if (!trimmed) return { project, page: found.page };
  const nextRawMdx = updateMdxFrontmatter(found.page.rawMdx, {
    title: trimmed,
    updatedAt: new Date().toISOString()
  });
  return updatePageMdxInWorkspaceProject(project, pageSlug, nextRawMdx);
}

export function deletePageFromWorkspaceProject(
  project: StudioMdxProject,
  pageSlug: string
): StudioMdxProject {
  return {
    ...project,
    updatedAt: new Date().toISOString(),
    siteEntryPageId: project.siteEntryPageId === pageSlug ? undefined : project.siteEntryPageId,
    sections: project.sections.map((sec) => ({
      ...sec,
      pages: sec.pages.filter((p) => p.slug !== pageSlug)
    }))
  };
}

export function movePageInWorkspaceProject(
  project: StudioMdxProject,
  pageSlug: string,
  targetSectionId: string,
  targetIndex?: number
): StudioMdxProject {
  let moving: StudioMdxPage | null = null;
  const stripped = project.sections.map((sec) => {
    const remaining: StudioMdxPage[] = [];
    for (const p of sec.pages) {
      if (p.slug === pageSlug) moving = p;
      else remaining.push(p);
    }
    return { ...sec, pages: remaining };
  });
  if (!moving) return project;
  const movedPage = moving;

  const sections = stripped.map((sec) => {
    if (sec.id !== targetSectionId) return sec;
    const nextPages = [...sec.pages];
    const insertAt = targetIndex === undefined
      ? nextPages.length
      : Math.max(0, Math.min(targetIndex, nextPages.length));
    nextPages.splice(insertAt, 0, movedPage);
    return { ...sec, collapsed: false, pages: nextPages };
  });

  return { ...project, updatedAt: new Date().toISOString(), sections };
}

export type SourceInsertMdxOutput = {
  project: StudioMdxProject;
  page: StudioMdxPage;
  widgets: GeneratedWidgetFile[];
  extractedAssets: GeneratedAssetFile[];
};

export function insertSourceMessageIntoMdxPage(
  project: StudioMdxProject,
  pageSlug: string,
  source: SourceConversation,
  messageId: string
): SourceInsertMdxOutput | null {
  const found = findWorkspacePage(project, pageSlug);
  const message = source.document.messages.find((m) => m.id === messageId);
  if (!found || !message) return null;

  const usedWidgetIds = new Set(
    Object.keys(project.widgets).map((p) => p.replace(/^widgets\//, "").replace(/\.dil\.json$/, ""))
  );
  const converted = sourceMessageToMdx(source, message, {
    usedWidgetIds,
    assets: source.document.assets
  });
  if (!converted.markdown) return null;

  const existingSources = found.page.sources || [];
  const nextSources = existingSources.includes(source.id) ? existingSources : [...existingSources, source.id];
  const withUpdatedFm = updateMdxFrontmatter(found.page.rawMdx, {
    sources: nextSources,
    updatedAt: new Date().toISOString()
  });
  const separator = withUpdatedFm.endsWith("\n\n") ? "" : (withUpdatedFm.endsWith("\n") ? "\n" : "\n\n");
  const nextRawMdx = `${withUpdatedFm}${separator}${converted.markdown}\n`;

  const nextWidgets = { ...project.widgets };
  for (const w of converted.widgets) {
    nextWidgets[w.path] = w.data;
  }

  const { project: updatedProj, page } = updatePageMdxInWorkspaceProject(
    { ...project, widgets: nextWidgets },
    pageSlug,
    nextRawMdx
  );
  if (!page) return null;

  return {
    project: updatedProj,
    page,
    widgets: converted.widgets,
    extractedAssets: converted.extractedAssets
  };
}

export function createMdxPageFromSourceMessage(
  project: StudioMdxProject,
  sectionId: string,
  source: SourceConversation,
  messageId: string
): SourceInsertMdxOutput | null {
  const message = source.document.messages.find((m) => m.id === messageId);
  if (!message) return null;

  const usedWidgetIds = new Set(
    Object.keys(project.widgets).map((p) => p.replace(/^widgets\//, "").replace(/\.dil\.json$/, ""))
  );
  const converted = sourceMessageToMdx(source, message, {
    usedWidgetIds,
    assets: source.document.assets
  });
  if (!converted.markdown) return null;

  const title = extractMessageTitle(message) || source.document.title || "素材页面";
  const rawMdx = createStarterMdx(title, {
    sources: [source.id],
    body: converted.markdown
  });

  const nextWidgets = { ...project.widgets };
  for (const w of converted.widgets) {
    nextWidgets[w.path] = w.data;
  }

  let targetProject = { ...project, widgets: nextWidgets };
  let targetSecId = sectionId;
  if (!targetProject.sections.some((s) => s.id === targetSecId)) {
    targetProject = addSectionToWorkspaceProject(targetProject, "素材整理");
    targetSecId = targetProject.sections[targetProject.sections.length - 1]!.id;
  }

  const { project: updatedProj, page } = addPageToWorkspaceSection(
    targetProject,
    targetSecId,
    undefined,
    title,
    rawMdx
  );
  return {
    project: updatedProj,
    page,
    widgets: converted.widgets,
    extractedAssets: converted.extractedAssets
  };
}

/**
 * Generates Workspace MDX sections/pages from selected SourceConversations using the chosen split strategy
 * (always using full conversation messages, never inheriting Chrome extension message checkboxes).
 */
export function buildWorkspaceSectionsFromSources(
  sources: SourceConversation[],
  existingProject: StudioMdxProject,
  strategy: PageInitStrategy,
  sortOrder: SourceSortOrder
): {
  sections: StudioMdxSection[];
  newPages: StudioMdxPage[];
  widgets: GeneratedWidgetFile[];
  extractedAssets: GeneratedAssetFile[];
} {
  const ordered = sortSources(sources, sortOrder);
  const usedSectionIds = new Set(existingProject.sections.map((s) => s.id));
  const usedPageSlugs = collectProjectPageSlugs(existingProject);
  const usedWidgetIds = new Set(
    Object.keys(existingProject.widgets).map((p) => p.replace(/^widgets\//, "").replace(/\.dil\.json$/, ""))
  );

  const sections: StudioMdxSection[] = [];
  const newPages: StudioMdxPage[] = [];
  const allWidgets: GeneratedWidgetFile[] = [];
  const allAssetsMap = new Map<string, GeneratedAssetFile>();

  const recordAssets = (assets: GeneratedAssetFile[]) => {
    for (const a of assets) allAssetsMap.set(a.path, a);
  };

  for (const src of ordered) {
    const secId = allocateUniqueSlug(src.document.title || src.id, usedSectionIds, "section");
    const secPages: StudioMdxPage[] = [];
    const now = new Date().toISOString();

    if (strategy === "whole-session-one-page") {
      const generated = sourceConversationToMdxPage(src, {
        includeUserPrompts: true,
        title: src.document.title || "未命名会话"
      });
      if (generated.mdx.trim()) {
        const slug = allocateUniqueSlug(src.document.title || src.id, usedPageSlugs, "page");
        const page = hydrateMdxPage(slug, generated.mdx, now);
        secPages.push(page);
        newPages.push(page);
        allWidgets.push(...generated.widgets);
        recordAssets(generated.extractedAssets);
      }
    } else if (strategy === "qa-pair-per-page") {
      const msgs = src.document.messages;
      let i = 0;
      while (i < msgs.length) {
        const pair: typeof msgs = [];
        if (msgs[i]!.role === "user") {
          pair.push(msgs[i]!);
          i += 1;
          while (i < msgs.length && msgs[i]!.role !== "user") {
            pair.push(msgs[i]!);
            i += 1;
          }
        } else {
          pair.push(msgs[i]!);
          i += 1;
        }
        const generated = sourceConversationToMdxPage(src, {
          messageIds: pair.map((m) => m.id),
          includeUserPrompts: true,
          title: extractMessageTitle(pair[0]!) || src.document.title
        });
        if (generated.mdx.trim()) {
          const slug = allocateUniqueSlug(generated.frontmatter.title || src.id, usedPageSlugs, "page");
          const page = hydrateMdxPage(slug, generated.mdx, now);
          secPages.push(page);
          newPages.push(page);
          allWidgets.push(...generated.widgets);
          recordAssets(generated.extractedAssets);
        }
      }
    } else {
      // assistant-per-page
      const assistantMsgs = src.document.messages.filter((m) => m.role !== "user");
      const targets = assistantMsgs.length > 0 ? assistantMsgs : src.document.messages;
      for (const msg of targets) {
        const converted = sourceMessageToMdx(src, msg, { usedWidgetIds, assets: src.document.assets });
        if (!converted.markdown) continue;
        const title = extractMessageTitle(msg) || src.document.title || "未命名页面";
        const slug = allocateUniqueSlug(title, usedPageSlugs, "page");
        const rawMdx = createStarterMdx(title, { sources: [src.id], body: converted.markdown });
        const page = hydrateMdxPage(slug, rawMdx, now);
        secPages.push(page);
        newPages.push(page);
        allWidgets.push(...converted.widgets);
        recordAssets(converted.extractedAssets);
      }
    }

    if (secPages.length > 0) {
      sections.push({
        id: secId,
        title: src.document.title || "未命名章节",
        pages: secPages
      });
    }
  }

  return {
    sections,
    newPages,
    widgets: allWidgets,
    extractedAssets: Array.from(allAssetsMap.values())
  };
}
