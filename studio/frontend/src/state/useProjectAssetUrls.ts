import { useMemo, useState } from "react";
import type { PageBlock, SourceConversation, StudioProject } from "@core/contracts";
import { collectAssetsForProject } from "@core/project";
import { buildAssetUrlMap } from "../loaders/importer";
import { getStudioApiBaseUrl, getStudioAuthToken, getStudioBackendMode } from "../storage/studio-db";

const EMPTY_URLS: Record<string, string> = {};

function sameUrls(previous: Record<string, string>, next: Record<string, string>) {
  const paths = Object.keys(next);
  return Object.keys(previous).length === paths.length && paths.every((path) => previous[path] === next[path]);
}

function samePageBlocks(previous: PageBlock[][] | undefined, next: PageBlock[][] | undefined) {
  return previous === next
    || (previous !== undefined && next !== undefined
      && previous.length === next.length && next.every((blocks, index) => previous[index] === blocks));
}

export function useProjectAssetUrls(project: StudioProject | null, sources: Record<string, SourceConversation>) {
  const sections = project?.sections;
  const pageBlocks = useMemo(() => sections?.flatMap((section) => section.pages.map((page) => page.blocks)), [sections]);
  const assets = project?.assets;
  const logo = project?.logo;
  const base = getStudioApiBaseUrl();
  const mode = getStudioBackendMode();
  const token = mode === "remote" ? getStudioAuthToken() : null;
  const [cached, setCached] = useState<{
    pageBlocks: PageBlock[][] | undefined;
    assets: StudioProject["assets"];
    logo: StudioProject["logo"];
    sources: Record<string, SourceConversation>;
    base: string;
    mode: typeof mode;
    token: string | null;
    urls: Record<string, string>;
  }>();

  if (!project) return EMPTY_URLS;
  // Title and section metadata edits preserve the block arrays, even when they recreate the project.
  if (cached && cached.assets === assets && cached.logo === logo
    && (assets || cached.sources === sources)
    && cached.base === base && cached.mode === mode && cached.token === token
    && samePageBlocks(cached.pageBlocks, pageBlocks)) {
    return cached.urls;
  }

  const resolved = buildAssetUrlMap(collectAssetsForProject(project, sources));
  // A text edit may trigger a resource check without changing any URL used by a preview.
  const previous = cached?.urls ?? EMPTY_URLS;
  const urls = sameUrls(previous, resolved) ? previous : resolved;
  setCached({ pageBlocks, assets, logo, sources, base, mode, token, urls });
  return urls;
}
