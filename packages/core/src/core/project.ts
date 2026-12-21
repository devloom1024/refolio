import type {
  Block,
  BlockOrigin,
  ContentBlock,
  ConversationDocument,
  ExportAsset,
  Message,
  MessageExclusions,
  PageBlock,
  PageCalloutBlock,
  PageCodeBlock,
  PageInitStrategy,
  PageMarkdownBlock,
  ProjectLogo,
  ProjectPage,
  ProjectSection,
  SourceConversation,
  SourceSortOrder,
  StudioProject
} from "./contracts";
import { extractMessageTitle } from "./bundle";
import { stripMathDelimiters } from "./math";
import {
  decomposeDilToAtomicBlocks,
  flattenDilWidgetToStaticBlocks,
  type AtomicBlockPayload
} from "./mdx-splitter";
import { expandMessageBlocks, splitMarkdownIntoBlocks } from "./segments";
import { mergeAssets } from "./workspace";

function shortId(prefix: string, seed: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${prefix}-${(hash >>> 0).toString(36)}`;
}

function uniqueId(base: string, used: Set<string>): string {
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) suffix += 1;
  const candidate = `${base}-${suffix}`;
  used.add(candidate);
  return candidate;
}

export function collectUsedProjectIds(project: StudioProject): {
  sectionIds: Set<string>;
  pageIds: Set<string>;
  blockIds: Set<string>;
} {
  const sectionIds = new Set<string>();
  const pageIds = new Set<string>();
  const blockIds = new Set<string>();
  for (const sec of project.sections) {
    sectionIds.add(sec.id);
    for (const page of sec.pages) {
      pageIds.add(page.id);
      for (const block of page.blocks) {
        blockIds.add(block.id);
      }
    }
  }
  return { sectionIds, pageIds, blockIds };
}

export function createEmptyProject(title = "未命名项目"): StudioProject {
  const now = new Date().toISOString();
  return {
    schemaVersion: 3,
    id: shortId("proj", `${title}|${now}|${Math.random()}`),
    title,
    createdAt: now,
    updatedAt: now,
    sections: []
  };
}

export function createSourceConversation(
  document: ConversationDocument,
  options: {
    selectedMessageIds?: string[];
    initialExclusions?: MessageExclusions;
    importedAt?: string;
  } = {}
): SourceConversation {
  const id = document.id || shortId("conv", `${document.sourceUrl}|${document.title}|${Date.now()}`);
  const normalizedDoc: ConversationDocument = {
    ...document,
    id
  };
  return {
    id,
    document: normalizedDoc,
    importedAt: options.importedAt || new Date().toISOString(),
    ...(options.selectedMessageIds?.length ? { selectedMessageIds: [...options.selectedMessageIds] } : {}),
    ...(options.initialExclusions && Object.keys(options.initialExclusions).length > 0
      ? { initialExclusions: options.initialExclusions }
      : {})
  };
}

export function mergeSourceIntoRecord(
  sources: Record<string, SourceConversation>,
  incoming: SourceConversation
): { sources: Record<string, SourceConversation>; resolvedId: string } {
  const existing = sources[incoming.id];
  if (!existing) {
    return {
      sources: { ...sources, [incoming.id]: incoming },
      resolvedId: incoming.id
    };
  }

  const sameSource = (existing.document.sourceUrl && incoming.document.sourceUrl
    && existing.document.sourceUrl === incoming.document.sourceUrl)
    || existing.id === incoming.id;

  if (sameSource) {
    const msgMap = new Map(existing.document.messages.map((m) => [m.id, m]));
    for (const msg of incoming.document.messages) {
      msgMap.set(msg.id, msg);
    }
    const mergedMessages = Array.from(msgMap.values()).sort((a, b) => a.order - b.order);
    const mergedSelected = incoming.selectedMessageIds?.length
      ? Array.from(new Set([...(existing.selectedMessageIds || []), ...incoming.selectedMessageIds]))
      : existing.selectedMessageIds;

    const merged: SourceConversation = {
      ...existing,
      ...incoming,
      id: existing.id,
      document: {
        ...existing.document,
        ...incoming.document,
        id: existing.id,
        messages: mergedMessages,
        assets: mergeAssets(existing.document.assets || [], incoming.document.assets || []),
        metadata: {
          ...existing.document.metadata,
          ...incoming.document.metadata,
          messageCount: mergedMessages.length
        }
      },
      ...(mergedSelected?.length ? { selectedMessageIds: mergedSelected } : {}),
      ...(existing.initialExclusions || incoming.initialExclusions
        ? { initialExclusions: { ...(existing.initialExclusions || {}), ...(incoming.initialExclusions || {}) } }
        : {})
    };
    return {
      sources: { ...sources, [existing.id]: merged },
      resolvedId: existing.id
    };
  }

  const used = new Set(Object.keys(sources));
  const nextId = uniqueId(incoming.id, used);
  const renamed: SourceConversation = {
    ...incoming,
    id: nextId,
    document: { ...incoming.document, id: nextId }
  };
  return {
    sources: { ...sources, [nextId]: renamed },
    resolvedId: nextId
  };
}

export function sortSources(
  sources: SourceConversation[],
  order: SourceSortOrder
): SourceConversation[] {
  const list = [...sources];
  if (order === "selection") return list;
  if (order === "natural-title") {
    return list.sort((a, b) =>
      (a.document.title || a.id).localeCompare(b.document.title || b.id, "zh-CN", {
        numeric: true,
        sensitivity: "base"
      })
    );
  }
  return list.sort((a, b) => {
    const timeA = a.document.metadata?.conversationCreatedAt || a.document.metadata?.capturedAt || a.importedAt;
    const timeB = b.document.metadata?.conversationCreatedAt || b.document.metadata?.capturedAt || b.importedAt;
    return timeA.localeCompare(timeB);
  });
}

// ---------- Atomic Block Decomposition (Source Message -> Editable PageBlocks) ----------

function buildAssetHashLookup(assets: ExportAsset[] | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!assets?.length) return map;
  for (const asset of assets) {
    if (!asset.assetHash) continue;
    if (asset.localPath) {
      const norm = asset.localPath.replace(/^\.\.?\//, "");
      map.set(asset.localPath, asset.assetHash);
      map.set(norm, asset.assetHash);
      map.set(`./${norm}`, asset.assetHash);
    }
    if (asset.sourceUrl) {
      map.set(asset.sourceUrl, asset.assetHash);
    }
  }
  return map;
}

function parseGfmTableChunk(chunk: string): { headers: string[]; rows: string[][] } | null {
  const lines = chunk.trim().split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return null;
  if (!/^\s*\|?\s*:?-{3,}:?(?:\s*\|\s*:?-{3,}:?)*\s*\|?\s*$/.test(lines[1]!)) return null;

  const parseRow = (line: string): string[] => {
    let working = line.trim();
    if (working.startsWith("|")) working = working.slice(1);
    if (working.endsWith("|") && !working.endsWith("\\|")) working = working.slice(0, -1);
    const cells: string[] = [];
    let current = "";
    for (let i = 0; i < working.length; i += 1) {
      const ch = working[i]!;
      if (ch === "\\" && working[i + 1] === "|") {
        current += "|";
        i += 1;
      } else if (ch === "|") {
        cells.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  };

  const headers = parseRow(lines[0]!);
  if (!headers.length) return null;
  const rows = lines.slice(2).map((line) => {
    const parsed = parseRow(line);
    return Array.from({ length: headers.length }, (_, i) => parsed[i] || "");
  });
  return { headers, rows };
}

function classifyMarkdownChunk(
  chunk: string,
  assetHashByPath: Map<string, string>
): AtomicBlockPayload {
  const trimmed = chunk.trim();

  // 1. Fenced code block (or ```svg)
  const fenceMatch = /^(`{3,}|~{3,})([^\n]*)\n([\s\S]*?)\n\1\s*$/.exec(trimmed);
  if (fenceMatch) {
    const lang = fenceMatch[2]!.trim();
    const body = fenceMatch[3]!;
    if (lang.toLowerCase() === "svg" && /<svg[\s>]/i.test(body)) {
      return { kind: "svg", markup: body.trim() };
    }
    return { kind: "code", code: body, ...(lang ? { language: lang } : {}) };
  }

  // 2. Display math block
  if (
    (/^\$\$[\s\S]+\$\$$/.test(trimmed) && trimmed.length >= 4)
    || (/^\\\[[\s\S]+\\\]$/.test(trimmed) && trimmed.length >= 4)
  ) {
    const { latex } = stripMathDelimiters(trimmed);
    if (latex) {
      return { kind: "formula", latex, display: "block" };
    }
  }

  // 3. GFM table
  const table = parseGfmTableChunk(trimmed);
  if (table) {
    return { kind: "table", headers: table.headers, rows: table.rows };
  }

  // 4. Standalone image
  const imgMatch = /^!\[([^\]]*)\]\(([^)\s]+)\)\s*$/.exec(trimmed);
  if (imgMatch) {
    const alt = imgMatch[1] || "";
    const rawSrc = imgMatch[2] || "";
    const normSrc = rawSrc.replace(/^\.\.?\//, "");
    const assetHash = assetHashByPath.get(rawSrc) || assetHashByPath.get(normSrc);
    return {
      kind: "image",
      src: normSrc.startsWith("assets/") ? normSrc : rawSrc,
      ...(assetHash ? { assetHash } : {}),
      alt
    };
  }

  // 5. Obsidian callout blockquote (> [!note|tip|info|warning] Optional title)
  const calloutMatch = /^>\s*\[!(note|tip|info|warning)\][ \t]*([^\n]*)(?:\n([\s\S]*))?$/i.exec(trimmed);
  if (calloutMatch) {
    const variant = calloutMatch[1]!.toLowerCase() as PageCalloutBlock["variant"];
    const title = calloutMatch[2]?.trim() || undefined;
    const body = (calloutMatch[3] || "")
      .split("\n")
      .map((line) => line.replace(/^>\s?/, ""))
      .join("\n")
      .trim();
    return {
      kind: "callout",
      variant,
      ...(title ? { title } : {}),
      markdown: body
    };
  }

  return { kind: "markdown", markdown: chunk };
}

function attachMetaToPayload(
  payload: AtomicBlockPayload,
  id: string,
  included: boolean,
  origin?: BlockOrigin
): PageBlock {
  return {
    ...payload,
    id,
    included,
    ...(origin ? { origin } : {})
  } as PageBlock;
}

export function decomposeMessageToPageBlocks(
  source: SourceConversation,
  message: Message,
  usedBlockIds: Set<string>
): PageBlock[] {
  const assetHashByPath = buildAssetHashLookup(source.document.assets);
  const excludedSet = new Set(source.initialExclusions?.[message.id] || []);
  const baseOrigin = (segmentIndex: number): BlockOrigin => ({
    conversationId: source.id,
    messageId: message.id,
    ...(source.document.title ? { sourceTitle: source.document.title } : {}),
    sourceRole: message.role,
    segmentIndex
  });

  // 1. DIL interactive message -> split top-level VNodes into editable static blocks + isolated dil-widgets
  if (message.interactive?.kind === "dil" && message.interactive.code) {
    const segments = decomposeDilToAtomicBlocks(message.interactive, {
      assetHashByPath,
      fallbackTitle: extractMessageTitle(message)
    });
    if (segments && segments.length > 0) {
      return segments.map((seg) => {
        const id = uniqueId(shortId("blk", `${source.id}::${message.id}::${seg.segmentIndex}`), usedBlockIds);
        return attachMetaToPayload(
          seg.payload,
          id,
          !excludedSet.has(seg.segmentIndex),
          baseOrigin(seg.segmentIndex)
        );
      });
    }
    const id = uniqueId(shortId("blk", `${source.id}::${message.id}::0`), usedBlockIds);
    return [{
      kind: "dil-widget",
      id,
      title: extractMessageTitle(message) || "交互组件",
      interactive: message.interactive,
      included: !excludedSet.has(0),
      origin: baseOrigin(0)
    }];
  }

  // 2. Standard message -> expand into semantic chunks & classify each block
  const expanded = expandMessageBlocks(message);
  const out: PageBlock[] = [];

  expanded.forEach((blk, segIdx) => {
    const id = uniqueId(shortId("blk", `${source.id}::${message.id}::${segIdx}`), usedBlockIds);
    const included = !excludedSet.has(segIdx);
    const origin = baseOrigin(segIdx);

    switch (blk.type) {
      case "markdown": {
        const payload = classifyMarkdownChunk(blk.value, assetHashByPath);
        out.push(attachMetaToPayload(payload, id, included, origin));
        break;
      }
      case "text": {
        if (blk.value.trim()) {
          out.push({ kind: "markdown", id, markdown: blk.value, included, origin });
        }
        break;
      }
      case "table": {
        out.push({ kind: "table", id, headers: [...blk.headers], rows: blk.rows.map((r) => [...r]), included, origin });
        break;
      }
      case "formula": {
        const { latex } = stripMathDelimiters(blk.value);
        out.push({ kind: "formula", id, latex: latex || blk.value, display: "block", included, origin });
        break;
      }
      case "svg": {
        out.push({ kind: "svg", id, markup: blk.markup, included, origin });
        break;
      }
      case "image": {
        const normSrc = blk.src.replace(/^\.\.?\//, "");
        const assetHash = assetHashByPath.get(blk.src) || assetHashByPath.get(normSrc);
        out.push({
          kind: "image",
          id,
          src: normSrc.startsWith("assets/") ? normSrc : blk.src,
          ...(assetHash ? { assetHash } : {}),
          alt: blk.alt,
          included,
          origin
        });
        break;
      }
      case "image-gallery": {
        const images = blk.images.map((img) => {
          const normSrc = img.src.replace(/^\.\.?\//, "");
          const assetHash = img.assetHash || assetHashByPath.get(img.src) || assetHashByPath.get(normSrc);
          return {
            ...img,
            src: normSrc.startsWith("assets/") ? normSrc : img.src,
            ...(assetHash ? { assetHash } : {})
          };
        });
        out.push({
          kind: "image-gallery",
          id,
          layout: blk.layout,
          images,
          included,
          origin
        });
        break;
      }
      case "link": {
        const label = blk.label || blk.href;
        out.push({ kind: "markdown", id, markdown: `[${label}](${blk.href})`, included, origin });
        break;
      }
      case "mathml": {
        out.push({ kind: "mathml", id, markup: blk.markup, display: blk.display, included, origin });
        break;
      }
      case "unknown": {
        out.push({ kind: "unknown", id, component: blk.component, fallback: blk.fallback, included, origin });
        break;
      }
    }
  });

  return out;
}

export function restoreBlockFromSource(
  block: PageBlock,
  sources: Record<string, SourceConversation>
): PageBlock | null {
  const origin = block.origin;
  if (!origin) return null;
  const source = sources[origin.conversationId];
  const msg = source?.document.messages.find((m) => m.id === origin.messageId);
  if (!source || !msg) return null;

  const decomposed = decomposeMessageToPageBlocks(source, msg, new Set<string>());
  const match = origin.segmentIndex !== undefined
    ? decomposed.find((b) => b.origin?.segmentIndex === origin.segmentIndex)
    : decomposed[0];
  if (!match) return null;

  return {
    ...match,
    id: block.id,
    included: block.included !== false,
    origin: {
      ...origin,
      isModified: false
    }
  };
}

export function convertBlockToEditable(
  block: PageBlock,
  usedBlockIds: Set<string>
): PageBlock[] {
  const nextOrigin: BlockOrigin | undefined = block.origin
    ? { ...block.origin, isModified: true }
    : undefined;

  if (block.kind === "dil-widget") {
    const staticPayloads = flattenDilWidgetToStaticBlocks(block.interactive, { title: block.title });
    return staticPayloads.map((payload, idx) => {
      const id = idx === 0
        ? block.id
        : uniqueId(shortId("blk", `${block.id}::flat::${idx}`), usedBlockIds);
      return attachMetaToPayload(payload, id, block.included !== false, nextOrigin);
    });
  }

  if (block.kind === "mathml") {
    return [{
      kind: "formula",
      id: block.id,
      latex: "",
      display: "block",
      included: block.included !== false,
      ...(nextOrigin ? { origin: nextOrigin } : {})
    }];
  }

  if (block.kind === "unknown") {
    return [{
      kind: "markdown",
      id: block.id,
      markdown: block.fallback || "",
      included: block.included !== false,
      ...(nextOrigin ? { origin: nextOrigin } : {})
    }];
  }

  return [block];
}

// ---------- Section & Page Builders ----------

export function buildSectionsFromSources(
  sources: SourceConversation[],
  options: {
    strategy?: PageInitStrategy;
    sortOrder?: SourceSortOrder;
    useSelectedOnly?: boolean;
    usedSectionIds?: Set<string>;
    usedPageIds?: Set<string>;
    usedBlockIds?: Set<string>;
  } = {}
): ProjectSection[] {
  const strategy = options.strategy || "assistant-per-page";
  const sortOrder = options.sortOrder || "selection";
  const useSelectedOnly = options.useSelectedOnly !== false;
  const usedSectionIds = options.usedSectionIds ? new Set(options.usedSectionIds) : new Set<string>();
  const usedPageIds = options.usedPageIds ? new Set(options.usedPageIds) : new Set<string>();
  const usedBlockIds = options.usedBlockIds ? new Set(options.usedBlockIds) : new Set<string>();

  const orderedSources = sortSources(sources, sortOrder);
  const sections: ProjectSection[] = [];

  for (const source of orderedSources) {
    const conv = source.document;
    const allOrdered = conv.messages.toSorted((a, b) => a.order - b.order);
    const selectedSet = useSelectedOnly && source.selectedMessageIds?.length
      ? new Set(source.selectedMessageIds)
      : undefined;
    const picked = selectedSet
      ? allOrdered.filter((m) => selectedSet.has(m.id))
      : allOrdered;
    if (picked.length === 0) continue;

    const pages: ProjectPage[] = [];

    if (strategy === "whole-session-one-page") {
      const blocks = picked.flatMap((msg) => decomposeMessageToPageBlocks(source, msg, usedBlockIds));
      if (blocks.length > 0) {
        pages.push({
          id: uniqueId(shortId("page", `${source.id}|whole`), usedPageIds),
          title: conv.title || "未命名页面",
          included: true,
          blocks
        });
      }
    } else if (strategy === "qa-pair-per-page") {
      let idx = 0;
      while (idx < picked.length) {
        const cur = picked[idx]!;
        const group: Message[] = [cur];
        if (cur.role === "user") {
          while (idx + 1 < picked.length && picked[idx + 1]!.role !== "user") {
            idx += 1;
            group.push(picked[idx]!);
          }
        }
        idx += 1;
        const primaryMsg = group.find((m) => m.role === "assistant") || group[0]!;
        const blocks = group.flatMap((msg) => decomposeMessageToPageBlocks(source, msg, usedBlockIds));
        if (blocks.length > 0) {
          pages.push({
            id: uniqueId(shortId("page", `${source.id}|${primaryMsg.id}`), usedPageIds),
            title: extractMessageTitle(primaryMsg) || conv.title || `页面 ${pages.length + 1}`,
            included: true,
            blocks
          });
        }
      }
    } else {
      const assistantMsgs = picked.filter((m) => m.role === "assistant");
      const targetMsgs = assistantMsgs.length > 0 ? assistantMsgs : picked;
      for (const msg of targetMsgs) {
        const blocks = decomposeMessageToPageBlocks(source, msg, usedBlockIds);
        if (blocks.length === 0) continue;
        pages.push({
          id: uniqueId(shortId("page", `${source.id}|${msg.id}`), usedPageIds),
          title: extractMessageTitle(msg) || conv.title || `页面 ${pages.length + 1}`,
          included: true,
          blocks
        });
      }
    }

    if (pages.length > 0) {
      sections.push({
        id: uniqueId(shortId("sec", `${source.id}|${conv.title}`), usedSectionIds),
        title: conv.title || `分组 ${sections.length + 1}`,
        pages
      });
    }
  }

  return sections;
}

// ---------- Immutable Project Mutations ----------

export function appendSectionsToProject(
  project: StudioProject,
  sources: SourceConversation[],
  options: {
    strategy?: PageInitStrategy;
    sortOrder?: SourceSortOrder;
    useSelectedOnly?: boolean;
  } = {}
): { project: StudioProject; addedSections: ProjectSection[] } {
  const { sectionIds, pageIds, blockIds } = collectUsedProjectIds(project);
  const addedSections = buildSectionsFromSources(sources, {
    ...options,
    usedSectionIds: sectionIds,
    usedPageIds: pageIds,
    usedBlockIds: blockIds
  });
  const assets = [...(project.assets ?? [])];
  const sourcesById = new Map(sources.map((source) => [source.id, source]));
  for (const section of addedSections) {
    for (const page of section.pages) {
      const origin = page.blocks[0]?.origin?.conversationId;
      const source = origin ? sourcesById.get(origin) : undefined;
      if (source) page.blocks = adoptSourceAssets(page.blocks, source, assets);
    }
  }
  return {
    addedSections,
    project: {
      ...project,
      assets,
      updatedAt: new Date().toISOString(),
      sections: [...project.sections, ...addedSections]
    }
  };
}

export function addSectionToProject(
  project: StudioProject,
  title: string
): { project: StudioProject; section: ProjectSection } {
  const { sectionIds } = collectUsedProjectIds(project);
  const section: ProjectSection = {
    id: uniqueId(shortId("sec", `${title}|${Date.now()}`), sectionIds),
    title: title.trim() || `分组 ${project.sections.length + 1}`,
    pages: []
  };
  return {
    section,
    project: {
      ...project,
      updatedAt: new Date().toISOString(),
      sections: [...project.sections, section]
    }
  };
}

export function renameSectionInProject(project: StudioProject, sectionId: string, title: string): StudioProject {
  const clean = title.trim();
  if (!clean) return project;
  return {
    ...project,
    updatedAt: new Date().toISOString(),
    sections: project.sections.map((sec) => (sec.id === sectionId ? { ...sec, title: clean } : sec))
  };
}

export function toggleSectionCollapsedInProject(project: StudioProject, sectionId: string): StudioProject {
  return {
    ...project,
    sections: project.sections.map((sec) => (sec.id === sectionId ? { ...sec, collapsed: !sec.collapsed } : sec))
  };
}

export function reorderSectionsInProject(project: StudioProject, fromIndex: number, toIndex: number): StudioProject {
  if (
    fromIndex < 0
    || toIndex < 0
    || fromIndex >= project.sections.length
    || toIndex >= project.sections.length
    || fromIndex === toIndex
  ) {
    return project;
  }
  const next = [...project.sections];
  const [moved] = next.splice(fromIndex, 1);
  if (!moved) return project;
  next.splice(toIndex, 0, moved);
  return { ...project, updatedAt: new Date().toISOString(), sections: next };
}

export function deleteSectionFromProject(
  project: StudioProject,
  sectionId: string,
  options: { preservePages?: boolean } = {}
): StudioProject {
  const target = project.sections.find((sec) => sec.id === sectionId);
  if (!target) return project;
  const remaining = project.sections.filter((sec) => sec.id !== sectionId);
  if (options.preservePages && target.pages.length > 0 && remaining.length > 0) {
    remaining[0] = {
      ...remaining[0]!,
      pages: [...remaining[0]!.pages, ...target.pages]
    };
  }
  return { ...project, updatedAt: new Date().toISOString(), sections: remaining };
}

export function addPageToSection(
  project: StudioProject,
  sectionId: string | undefined,
  title: string,
  initialBlocks: PageBlock[] = [],
  afterPageId?: string
): { project: StudioProject; sectionId: string; page: ProjectPage } {
  const { sectionIds, pageIds } = collectUsedProjectIds(project);
  let sections = project.sections;
  let targetSectionId = sectionId;
  if (!targetSectionId || !sections.some((s) => s.id === targetSectionId)) {
    if (sections.length === 0) {
      const sec: ProjectSection = {
        id: uniqueId(shortId("sec", `default|${Date.now()}`), sectionIds),
        title: "分组 1",
        pages: []
      };
      sections = [sec];
      targetSectionId = sec.id;
    } else {
      targetSectionId = sections[sections.length - 1]!.id;
    }
  }

  const page: ProjectPage = {
    id: uniqueId(shortId("page", `${title}|${Date.now()}`), pageIds),
    title: title.trim() || "未命名页面",
    included: true,
    blocks: initialBlocks
  };

  return {
    sectionId: targetSectionId,
    page,
    project: {
      ...project,
      updatedAt: new Date().toISOString(),
      sections: sections.map((sec) => {
        if (sec.id !== targetSectionId) return sec;
        const afterIndex = sec.pages.findIndex((existing) => existing.id === afterPageId);
        const insertIndex = afterIndex === -1 ? sec.pages.length : afterIndex + 1;
        return { ...sec, pages: [...sec.pages.slice(0, insertIndex), page, ...sec.pages.slice(insertIndex)] };
      })
    }
  };
}

export function renamePageInProject(project: StudioProject, pageId: string, title: string): StudioProject {
  const clean = title.trim();
  if (!clean) return project;
  return {
    ...project,
    updatedAt: new Date().toISOString(),
    sections: project.sections.map((sec) => ({
      ...sec,
      pages: sec.pages.map((p) => (p.id === pageId ? { ...p, title: clean } : p))
    }))
  };
}

export function togglePageIncludedInProject(project: StudioProject, pageId: string): StudioProject {
  return {
    ...project,
    updatedAt: new Date().toISOString(),
    sections: project.sections.map((sec) => ({
      ...sec,
      pages: sec.pages.map((p) => (p.id === pageId ? { ...p, included: p.included === false ? true : false } : p))
    }))
  };
}

export function deletePageFromProject(project: StudioProject, pageId: string): StudioProject {
  return {
    ...project,
    updatedAt: new Date().toISOString(),
    sections: project.sections.map((sec) => ({
      ...sec,
      pages: sec.pages.filter((p) => p.id !== pageId)
    }))
  };
}

export function movePageInProject(
  project: StudioProject,
  pageId: string,
  targetSectionId: string,
  targetIndex?: number
): StudioProject {
  let moving: ProjectPage | undefined;
  let sourceSectionId = "";
  let sourceIndex = -1;

  for (const sec of project.sections) {
    const idx = sec.pages.findIndex((p) => p.id === pageId);
    if (idx !== -1) {
      moving = sec.pages[idx];
      sourceSectionId = sec.id;
      sourceIndex = idx;
      break;
    }
  }
  if (!moving || !project.sections.some((s) => s.id === targetSectionId)) return project;

  const without = project.sections.map((sec) =>
    sec.id === sourceSectionId
      ? { ...sec, pages: sec.pages.filter((p) => p.id !== pageId) }
      : sec
  );

  const nextSections = without.map((sec) => {
    if (sec.id !== targetSectionId) return sec;
    const nextPages = [...sec.pages];
    let insertAt = targetIndex ?? nextPages.length;
    if (sourceSectionId === targetSectionId && targetIndex !== undefined && sourceIndex < targetIndex) {
      insertAt = Math.max(0, insertAt - 1);
    }
    insertAt = Math.max(0, Math.min(insertAt, nextPages.length));
    nextPages.splice(insertAt, 0, moving!);
    return { ...sec, pages: nextPages };
  });

  return { ...project, updatedAt: new Date().toISOString(), sections: nextSections };
}

export function mergePageIntoPrevious(
  project: StudioProject,
  pageId: string
): { project: StudioProject; targetPageId?: string } {
  for (const sec of project.sections) {
    const idx = sec.pages.findIndex((p) => p.id === pageId);
    if (idx > 0) {
      const prevPage = sec.pages[idx - 1]!;
      const curPage = sec.pages[idx]!;
      const nextProject: StudioProject = {
        ...project,
        updatedAt: new Date().toISOString(),
        sections: project.sections.map((s) => {
          if (s.id !== sec.id) return s;
          return {
            ...s,
            pages: s.pages
              .map((p) => (p.id === prevPage.id ? { ...p, blocks: [...p.blocks, ...curPage.blocks] } : p))
              .filter((p) => p.id !== curPage.id)
          };
        })
      };
      return { project: nextProject, targetPageId: prevPage.id };
    }
  }
  return { project };
}

export function addMessageBlocksToPage(
  project: StudioProject,
  pageId: string,
  source: SourceConversation,
  messageId: string,
  insertIndex?: number
): { project: StudioProject; blocks: PageBlock[] } {
  const msg = source.document.messages.find((m) => m.id === messageId);
  if (!msg || !findPageInProject(project, pageId)) return { project, blocks: [] };
  const { blockIds } = collectUsedProjectIds(project);
  const decomposed = decomposeMessageToPageBlocks(source, msg, blockIds);
  if (!decomposed.length) return { project, blocks: [] };
  const assets = [...(project.assets ?? [])];
  const blocks = adoptSourceAssets(decomposed, source, assets);

  return {
    blocks,
    project: {
      ...project,
      assets,
      updatedAt: new Date().toISOString(),
      sections: project.sections.map((sec) => ({
        ...sec,
        pages: sec.pages.map((p) => {
          if (p.id !== pageId) return p;
          const nextBlocks = [...p.blocks];
          const at = insertIndex !== undefined
            ? Math.max(0, Math.min(insertIndex, nextBlocks.length))
            : nextBlocks.length;
          nextBlocks.splice(at, 0, ...blocks);
          return { ...p, blocks: nextBlocks };
        })
      }))
    }
  };
}

export type NewPageBlockDraft =
  | { kind: "markdown"; title?: string; markdown: string }
  | { kind: "code"; language?: string; code: string; filename?: string }
  | { kind: "formula"; latex: string }
  | { kind: "table"; headers: string[]; rows: string[][] }
  | { kind: "callout"; variant?: PageCalloutBlock["variant"]; title?: string; markdown: string };

export function addBlockToPage(
  project: StudioProject,
  pageId: string,
  draft: NewPageBlockDraft,
  insertIndex?: number
): { project: StudioProject; block: PageBlock } {
  const { blockIds } = collectUsedProjectIds(project);
  const id = uniqueId(shortId("blk", `${draft.kind}|${Date.now()}|${Math.random()}`), blockIds);
  const block: PageBlock = draft.kind === "formula"
    ? { kind: "formula", id, latex: draft.latex, display: "block", included: true }
    : { ...draft, id, included: true } as PageBlock;

  return {
    block,
    project: {
      ...project,
      updatedAt: new Date().toISOString(),
      sections: project.sections.map((sec) => ({
        ...sec,
        pages: sec.pages.map((p) => {
          if (p.id !== pageId) return p;
          const nextBlocks = [...p.blocks];
          const at = insertIndex !== undefined
            ? Math.max(0, Math.min(insertIndex, nextBlocks.length))
            : nextBlocks.length;
          nextBlocks.splice(at, 0, block);
          return { ...p, blocks: nextBlocks };
        })
      }))
    }
  };
}

export function addMarkdownBlockToPage(
  project: StudioProject,
  pageId: string,
  markdown: string,
  title?: string,
  insertIndex?: number
): { project: StudioProject; block: PageMarkdownBlock } {
  const res = addBlockToPage(
    project,
    pageId,
    { kind: "markdown", markdown, ...(title?.trim() ? { title: title.trim() } : {}) },
    insertIndex
  );
  return { project: res.project, block: res.block as PageMarkdownBlock };
}

export function updatePageBlockInProject(
  project: StudioProject,
  pageId: string,
  blockId: string,
  updater: (block: PageBlock) => PageBlock
): StudioProject {
  return {
    ...project,
    updatedAt: new Date().toISOString(),
    sections: project.sections.map((sec) => ({
      ...sec,
      pages: sec.pages.map((p) =>
        p.id === pageId
          ? { ...p, blocks: p.blocks.map((b) => (b.id === blockId ? updater(b) : b)) }
          : p
      )
    }))
  };
}

export function replacePageBlockWithBlocks(
  project: StudioProject,
  pageId: string,
  blockId: string,
  replacements: PageBlock[]
): StudioProject {
  return {
    ...project,
    updatedAt: new Date().toISOString(),
    sections: project.sections.map((sec) => ({
      ...sec,
      pages: sec.pages.map((p) => {
        if (p.id !== pageId) return p;
        const idx = p.blocks.findIndex((b) => b.id === blockId);
        if (idx === -1) return p;
        const nextBlocks = [...p.blocks];
        nextBlocks.splice(idx, 1, ...replacements);
        return { ...p, blocks: nextBlocks };
      })
    }))
  };
}

export function toggleBlockIncludedInProject(
  project: StudioProject,
  pageId: string,
  blockId: string
): StudioProject {
  return updatePageBlockInProject(project, pageId, blockId, (block) => ({
    ...block,
    included: block.included === false ? true : false
  }));
}

export function removeBlockFromPage(
  project: StudioProject,
  pageId: string,
  blockId: string
): StudioProject {
  return {
    ...project,
    updatedAt: new Date().toISOString(),
    sections: project.sections.map((sec) => ({
      ...sec,
      pages: sec.pages.map((p) =>
        p.id === pageId
          ? { ...p, blocks: p.blocks.filter((b) => b.id !== blockId) }
          : p
      )
    }))
  };
}

export function reorderBlockInPage(
  project: StudioProject,
  pageId: string,
  fromIndex: number,
  toIndex: number
): StudioProject {
  return {
    ...project,
    updatedAt: new Date().toISOString(),
    sections: project.sections.map((sec) => ({
      ...sec,
      pages: sec.pages.map((p) => {
        if (p.id !== pageId) return p;
        if (fromIndex < 0 || toIndex < 0 || fromIndex >= p.blocks.length || toIndex >= p.blocks.length || fromIndex === toIndex) {
          return p;
        }
        const nextBlocks = [...p.blocks];
        const [moved] = nextBlocks.splice(fromIndex, 1);
        if (!moved) return p;
        nextBlocks.splice(toIndex, 0, moved);
        return { ...p, blocks: nextBlocks };
      })
    }))
  };
}

export function splitMarkdownBlockInPage(
  project: StudioProject,
  pageId: string,
  blockId: string
): { project: StudioProject; blocks: PageBlock[] } {
  const found = findPageInProject(project, pageId);
  const target = found?.page.blocks.find((b) => b.id === blockId);
  if (!target || target.kind !== "markdown") return { project, blocks: [] };
  const chunks = splitMarkdownIntoBlocks(target.markdown);
  if (chunks.length <= 1) return { project, blocks: [target] };

  const { blockIds } = collectUsedProjectIds(project);
  const nextOrigin: BlockOrigin | undefined = target.origin
    ? { ...target.origin, isModified: true }
    : undefined;

  const splitBlocks: PageMarkdownBlock[] = chunks.map((chunk, idx) => ({
    kind: "markdown",
    id: idx === 0 ? target.id : uniqueId(shortId("blk", `${target.id}::split::${idx}`), blockIds),
    ...(idx === 0 && target.title ? { title: target.title } : {}),
    markdown: chunk,
    included: target.included !== false,
    ...(nextOrigin ? { origin: nextOrigin } : {})
  }));

  return {
    blocks: splitBlocks,
    project: replacePageBlockWithBlocks(project, pageId, blockId, splitBlocks)
  };
}

export function splitGalleryBlockToImagesInPage(
  project: StudioProject,
  pageId: string,
  blockId: string
): { project: StudioProject; blocks: PageBlock[] } {
  const found = findPageInProject(project, pageId);
  const target = found?.page.blocks.find((b) => b.id === blockId);
  if (!target || target.kind !== "image-gallery" || target.images.length === 0) {
    return { project, blocks: [] };
  }
  const { blockIds } = collectUsedProjectIds(project);
  const nextOrigin: BlockOrigin | undefined = target.origin
    ? { ...target.origin, isModified: true }
    : undefined;

  const imageBlocks: PageBlock[] = target.images.map((img, idx) => ({
    kind: "image",
    id: idx === 0 ? target.id : uniqueId(shortId("blk", `${target.id}::img::${idx}`), blockIds),
    src: img.src,
    ...(img.assetHash ? { assetHash: img.assetHash } : {}),
    alt: img.alt,
    ...(img.caption ? { caption: img.caption } : {}),
    included: target.included !== false,
    ...(nextOrigin ? { origin: nextOrigin } : {})
  }));

  return {
    blocks: imageBlocks,
    project: replacePageBlockWithBlocks(project, pageId, blockId, imageBlocks)
  };
}

export function mergeBlockWithPreviousInPage(
  project: StudioProject,
  pageId: string,
  blockId: string
): { project: StudioProject; targetBlockId?: string } {
  const found = findPageInProject(project, pageId);
  if (!found) return { project };
  const idx = found.page.blocks.findIndex((b) => b.id === blockId);
  if (idx <= 0) return { project };
  const prev = found.page.blocks[idx - 1]!;
  const cur = found.page.blocks[idx]!;
  if (prev.kind !== "markdown" || cur.kind !== "markdown") return { project };

  const merged: PageMarkdownBlock = {
    ...prev,
    markdown: `${prev.markdown.trimEnd()}\n\n${cur.markdown.trimStart()}`,
    ...(prev.origin ? { origin: { ...prev.origin, isModified: true } } : {})
  };

  return {
    targetBlockId: merged.id,
    project: {
      ...project,
      updatedAt: new Date().toISOString(),
      sections: project.sections.map((sec) => ({
        ...sec,
        pages: sec.pages.map((p) => {
          if (p.id !== pageId) return p;
          const next = [...p.blocks];
          next.splice(idx - 1, 2, merged);
          return { ...p, blocks: next };
        })
      }))
    }
  };
}

// ---------- Query & Materialization Helpers ----------

export function findPageInProject(
  project: StudioProject,
  pageId: string | null
): { section: ProjectSection; page: ProjectPage } | undefined {
  if (!pageId) return undefined;
  for (const section of project.sections) {
    const page = section.pages.find((p) => p.id === pageId);
    if (page) return { section, page };
  }
  return undefined;
}

export function getReferencedSourceIds(project: StudioProject): Set<string> {
  const ids = new Set<string>();
  for (const sec of project.sections) {
    for (const page of sec.pages) {
      for (const block of page.blocks) {
        if (block.origin?.conversationId) ids.add(block.origin.conversationId);
      }
    }
  }
  return ids;
}

export function countProjectStats(project: StudioProject): {
  sections: number;
  pages: number;
  includedPages: number;
  blocks: number;
  hiddenBlocks: number;
  referencedSources: number;
} {
  let pages = 0;
  let includedPages = 0;
  let blocks = 0;
  let hiddenBlocks = 0;
  const sourceIds = new Set<string>();

  for (const sec of project.sections) {
    for (const page of sec.pages) {
      pages += 1;
      if (page.included !== false) includedPages += 1;
      for (const block of page.blocks) {
        blocks += 1;
        if (block.included === false) hiddenBlocks += 1;
        if (block.origin?.conversationId) sourceIds.add(block.origin.conversationId);
      }
    }
  }

  return {
    sections: project.sections.length,
    pages,
    includedPages,
    blocks,
    hiddenBlocks,
    referencedSources: sourceIds.size
  };
}

export function collectAssetsForSources(
  sources: Record<string, SourceConversation>,
  sourceIds?: Iterable<string>
): ExportAsset[] {
  let merged: ExportAsset[] = [];
  const ids = sourceIds ? Array.from(sourceIds) : Object.keys(sources);
  for (const id of ids) {
    const src = sources[id];
    if (src?.document.assets?.length) {
      merged = mergeAssets(merged, src.document.assets);
    }
  }
  return merged;
}

function assetsUsedByBlocks(blocks: PageBlock[], assets: ExportAsset[]): ExportAsset[] {
  const references = JSON.stringify(blocks);
  return assets.filter((asset) => {
    const path = asset.localPath?.replace(/^\.\//, "");
    return Boolean(path && references.includes(path) || asset.assetHash && references.includes(asset.assetHash)
      || asset.sourceUrl && references.includes(asset.sourceUrl));
  });
}

function adoptSourceAssets(blocks: PageBlock[], source: SourceConversation, assets: ExportAsset[]): PageBlock[] {
  const pathChanges = new Map<string, string>();
  for (const asset of assetsUsedByBlocks(blocks, source.document.assets)) {
    const path = asset.localPath?.replace(/^\.\//, "");
    if (!path) continue;
    const matchesAsset = (existing: ExportAsset) =>
      asset.assetHash ? existing.assetHash === asset.assetHash : existing.sourceUrl === asset.sourceUrl && existing.id === asset.id;
    const occupied = assets.find((item) => item.localPath === path);
    const ownedPath = occupied && !matchesAsset(occupied)
      ? `assets/${shortId("source", source.id + (asset.assetHash ?? asset.id))}/${path.replace(/^assets\//, "")}`
      : path;
    if (path !== ownedPath) pathChanges.set(path, ownedPath);
    if ((asset.assetHash || asset.content) && asset.sourceUrl) pathChanges.set(asset.sourceUrl, ownedPath);
    if (!assets.some((item) => item.localPath === ownedPath && matchesAsset(item))) {
      assets.push({ ...asset, localPath: ownedPath });
    }
  }
  if (!pathChanges.size) return blocks;
  const paths = [...pathChanges.keys()]
    .sort((a, b) => b.length - a.length)
    .map((path) => path.replace(/[.*+?^$${}()|[\]\\]/g, "\\$&"));
  const pattern = new RegExp(`(^|[\\s"'(<=>,]|\\.\\.?/)(${paths.join("|")})(?=$|[\\s"'?#<>)\\]])`, "g");
  return blocks.map((block) => JSON.parse(JSON.stringify(block, (key, value) =>
    typeof value === "string" && key !== "sourceTitle"
      ? value.replace(pattern, (_match: string, prefix: string, path: string) => prefix + (pathChanges.get(path) ?? path))
      : value
  )) as PageBlock);
}

function mimeFromPath(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".avif")) return "image/avif";
  return "application/octet-stream";
}

export function collectAssetsForBlocks(
  blocks: PageBlock[],
  sources: Record<string, SourceConversation>,
  ownedAssets?: ExportAsset[]
): ExportAsset[] {
  const sourceIds = new Set<string>();
  const synthetic: ExportAsset[] = [];

  for (const block of blocks) {
    if (block.origin?.conversationId) sourceIds.add(block.origin.conversationId);
    if ((block.kind === "image" || block.kind === "svg") && block.assetHash) {
      const localPath = block.kind === "image"
        ? block.src.replace(/^\.\.?\//, "")
        : `assets/svg/${block.id}.svg`;
      synthetic.push({
        id: block.assetHash,
        kind: block.kind === "svg" ? "svg" : "image",
        mime: block.kind === "svg" ? "image/svg+xml" : mimeFromPath(localPath),
        localPath,
        assetHash: block.assetHash,
        status: "downloaded"
      });
    }
    if (block.kind === "image-gallery") {
      for (const img of block.images) {
        if (!img.assetHash) continue;
        const localPath = img.src.replace(/^\.\.?\//, "");
        synthetic.push({
          id: img.assetHash,
          kind: "image",
          mime: mimeFromPath(localPath),
          localPath,
          assetHash: img.assetHash,
          status: "downloaded"
        });
      }
    }
  }

  const available = ownedAssets ? assetsUsedByBlocks(blocks, ownedAssets) : collectAssetsForSources(sources, sourceIds);
  const paths = new Set(available.map((asset) => asset.localPath));
  const assets = [...available];
  for (const asset of synthetic) {
    if (paths.has(asset.localPath)) continue;
    paths.add(asset.localPath);
    assets.push(asset);
  }
  return assets;
}

export function collectAssetsForProject(
  project: StudioProject,
  sources: Record<string, SourceConversation>
): ExportAsset[] {
  const allBlocks: PageBlock[] = [];
  for (const sec of project.sections) {
    for (const page of sec.pages) {
      allBlocks.push(...page.blocks);
    }
  }
  const assets = collectAssetsForBlocks(allBlocks, sources, project.assets);
  const logoAsset = getProjectLogoAsset(project.logo);
  return logoAsset ? mergeAssets(assets, [logoAsset]) : assets;
}

export function getProjectLogoAsset(logo: ProjectLogo | undefined): ExportAsset | undefined {
  if (!logo || typeof logo.assetHash !== "string" || !/^[a-f0-9]{64}$/.test(logo.assetHash)) return;
  const extension = logo.mime === "image/png" ? "png"
    : logo.mime === "image/webp" ? "webp"
    : logo.mime === "image/jpeg" ? "jpg"
    : undefined;
  if (!extension) return;

  let content: Uint8Array | undefined;
  if (logo.dataUrl !== undefined) {
    const prefix = `data:${logo.mime};base64,`;
    if (typeof logo.dataUrl !== "string" || !logo.dataUrl.startsWith(prefix)) return;
    try {
      content = Uint8Array.from(atob(logo.dataUrl.slice(prefix.length)), (byte) => byte.charCodeAt(0));
    } catch {
      return;
    }
  }

  return {
    id: `project-logo:${logo.assetHash}`,
    kind: "image",
    mime: logo.mime,
    localPath: `assets/images/project-logo-${logo.assetHash}.${extension}`,
    assetHash: logo.assetHash,
    content,
    status: content ? "embedded" : "downloaded"
  };
}

function formatCodeBlockMarkdown(block: PageCodeBlock): string {
  const longestFence = Math.max(0, ...(block.code.match(/`+/g) || []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longestFence + 1));
  const lang = (block.language || "").trim();
  const header = block.filename?.trim() ? `**${block.filename.trim()}**\n\n` : "";
  return `${header}${fence}${lang}\n${block.code}\n${fence}`;
}

function formatCalloutMarkdown(block: PageCalloutBlock): string {
  const variant = block.variant || "note";
  const header = `> [!${variant}]${block.title?.trim() ? ` ${block.title.trim()}` : ""}`;
  const bodyLines = (block.markdown || "")
    .split("\n")
    .map((line) => (line.trim() ? `> ${line}` : ">"));
  return [header, ...(bodyLines.length ? [">", ...bodyLines] : [])].join("\n");
}

export function pageBlockToRenderBlocks(block: PageBlock): Block[] {
  switch (block.kind) {
    case "markdown": {
      const value = block.title?.trim()
        ? `### ${block.title.trim()}\n\n${block.markdown}`
        : block.markdown;
      return value.trim() ? [{ type: "markdown", value }] : [];
    }
    case "code":
      return [{ type: "markdown", value: formatCodeBlockMarkdown(block) }];
    case "formula": {
      const latex = block.latex.trim();
      if (!latex) return [];
      return [{ type: "formula", value: `$$\n${latex}\n$$`, display: "block" }];
    }
    case "table":
      return [{ type: "table", headers: block.headers, rows: block.rows }];
    case "callout":
      return [{ type: "markdown", value: formatCalloutMarkdown(block) }];
    case "image": {
      const out: Block[] = [{ type: "image", src: block.src, alt: block.alt }];
      if (block.caption?.trim()) {
        out.push({ type: "markdown", value: `*${block.caption.trim()}*` });
      }
      return out;
    }
    case "image-gallery": {
      if (!block.images.length) return [];
      const out: Block[] = [{ type: "image-gallery", layout: block.layout, images: block.images }];
      if (block.caption?.trim()) {
        out.push({ type: "markdown", value: `*${block.caption.trim()}*` });
      }
      return out;
    }
    case "svg": {
      const out: Block[] = [];
      if (block.title?.trim()) {
        out.push({ type: "markdown", value: `### ${block.title.trim()}` });
      }
      out.push({ type: "svg", markup: block.markup });
      if (block.caption?.trim()) {
        out.push({ type: "markdown", value: `*${block.caption.trim()}*` });
      }
      return out;
    }
    case "mathml":
      return [{ type: "mathml", markup: block.markup, display: block.display }];
    case "unknown":
      return [{ type: "unknown", component: block.component, fallback: block.fallback }];
    case "dil-widget":
      return [];
  }
}

export function pageBlockToContentBlocks(block: PageBlock): ContentBlock[] {
  if (block.kind !== "dil-widget") return pageBlockToRenderBlocks(block);
  if (block.interactive.code || block.interactive.fallbackMarkdown) {
    return [{ type: "dil", interactive: block.interactive }];
  }
  return [{ type: "text", value: block.title || "交互组件" }];
}

export function pageBlockToPreviewMessage(
  block: PageBlock,
  order = 0,
  section?: ProjectSection
): Message | null {
  if (block.kind === "dil-widget") {
    return {
      id: block.id,
      role: "assistant",
      label: block.title || "交互组件",
      blocks: [{ type: "text", value: block.title || "交互组件" }],
      order,
      interactive: block.interactive,
      ...(block.title ? { customTitle: block.title } : {}),
      ...(section ? { chapterId: section.id, chapterTitle: section.title } : {}),
      ...(block.origin?.conversationId ? { sourceConversationId: block.origin.conversationId } : {}),
      ...(block.origin?.sourceTitle ? { sourceConversationTitle: block.origin.sourceTitle } : {})
    };
  }

  const renderBlocks = pageBlockToRenderBlocks(block);
  if (!renderBlocks.length) return null;
  return {
    id: block.id,
    role: block.origin?.sourceRole === "user" ? "user" : "assistant",
    label: block.kind === "markdown" && block.title ? block.title : "内容块",
    blocks: renderBlocks,
    order,
    isCustomNote: !block.origin,
    ...(section ? { chapterId: section.id, chapterTitle: section.title } : {}),
    ...(block.origin?.conversationId ? { sourceConversationId: block.origin.conversationId } : {}),
    ...(block.origin?.sourceTitle ? { sourceConversationTitle: block.origin.sourceTitle } : {})
  };
}

export function materializePageDocument(
  page: ProjectPage,
  section: ProjectSection | undefined,
  sources: Record<string, SourceConversation>,
  options: { includeHidden?: boolean; assets?: ExportAsset[] } = {}
): ConversationDocument {
  const activeBlocks = options.includeHidden
    ? page.blocks
    : page.blocks.filter((b) => b.included !== false);

  const messages: Message[] = [];
  let staticBuffer: Block[] = [];
  let bufferStartId = "";

  const flushStatic = () => {
    if (!staticBuffer.length) return;
    messages.push({
      id: bufferStartId || `${page.id}__static_${messages.length}`,
      role: "assistant",
      label: page.title,
      blocks: staticBuffer,
      order: messages.length,
      isCustomNote: true,
      ...(section ? { chapterId: section.id, chapterTitle: section.title } : {})
    });
    staticBuffer = [];
    bufferStartId = "";
  };

  for (const block of activeBlocks) {
    if (block.kind === "dil-widget") {
      flushStatic();
      const widgetMsg = pageBlockToPreviewMessage(block, messages.length, section);
      if (widgetMsg) messages.push(widgetMsg);
      if (block.caption?.trim()) {
        staticBuffer.push({ type: "markdown", value: `*${block.caption.trim()}*` });
        bufferStartId = `${block.id}__caption`;
      }
      continue;
    }

    const rendered = pageBlockToRenderBlocks(block);
    if (!rendered.length) continue;
    if (!bufferStartId) bufferStartId = block.id;
    staticBuffer.push(...rendered);
  }
  flushStatic();

  return {
    id: page.id,
    title: page.title || "未命名页面",
    sourceUrl: "",
    source: "api-json",
    messages,
    assets: collectAssetsForBlocks(activeBlocks, sources, options.assets),
    metadata: {
      capturedAt: new Date().toISOString(),
      messageCount: messages.length
    }
  };
}

export function materializeSectionDocument(
  section: ProjectSection,
  sources: Record<string, SourceConversation>,
  options: { includeHidden?: boolean; includePageHeadings?: boolean; assets?: ExportAsset[] } = {}
): ConversationDocument {
  const includePageHeadings = options.includePageHeadings !== false;
  const includedPages = section.pages.filter((p) => p.included !== false);
  const messages: Message[] = [];
  const usedBlocks: PageBlock[] = [];

  for (const page of includedPages) {
    const pageDoc = materializePageDocument(page, section, sources, options);
    if (pageDoc.messages.length === 0) continue;
    usedBlocks.push(...(options.includeHidden ? page.blocks : page.blocks.filter((b) => b.included !== false)));

    if (includePageHeadings && includedPages.length >= 2) {
      const firstMsg = pageDoc.messages[0]!;
      const alreadyHasTitle = firstMsg.blocks.some(
        (b) => (b.type === "markdown" || b.type === "text") && b.value.trim().startsWith("#")
      );
      if (!alreadyHasTitle && !firstMsg.interactive?.code) {
        messages.push({
          id: `${page.id}__heading`,
          role: "assistant",
          label: page.title,
          order: messages.length,
          isCustomNote: true,
          chapterId: section.id,
          chapterTitle: section.title,
          blocks: [{ type: "markdown", value: `## ${page.title}` }]
        });
      }
    }

    for (const m of pageDoc.messages) {
      messages.push({ ...m, order: messages.length });
    }
  }

  return {
    id: section.id,
    title: section.title || "未命名分组",
    sourceUrl: "",
    source: "api-json",
    messages,
    assets: collectAssetsForBlocks(usedBlocks, sources, options.assets),
    metadata: {
      capturedAt: new Date().toISOString(),
      messageCount: messages.length
    }
  };
}

export function materializeProjectDocument(
  project: StudioProject,
  sources: Record<string, SourceConversation>,
  options: { includeHidden?: boolean } = {}
): ConversationDocument {
  const messages: Message[] = [];
  for (const section of project.sections) {
    const secDoc = materializeSectionDocument(section, sources, {
      includeHidden: options.includeHidden,
      assets: project.assets,
      includePageHeadings: true
    });
    for (const msg of secDoc.messages) {
      messages.push({ ...msg, order: messages.length });
    }
  }

  return {
    id: project.id,
    title: project.title || "未命名项目",
    sourceUrl: "",
    source: "api-json",
    messages,
    assets: collectAssetsForProject(project, sources),
    metadata: {
      capturedAt: project.updatedAt || project.createdAt,
      messageCount: messages.length
    }
  };
}
