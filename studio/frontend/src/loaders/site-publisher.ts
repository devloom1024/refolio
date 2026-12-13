import { strToU8, zipSync } from "fflate";
import type { SiteConfig, SiteThemePack, SourceConversation } from "@core/contracts";
import type { WorkspaceSiteConfig } from "@core/workspace-schema";
import { buildWorkspaceSite, slugify, type SiteBuildResult } from "@site/index";
import { toWorkspaceLoadedProject, type StudioMdxProject } from "../lib/workspace-project";
import {
  getStudioApiBaseUrl,
  getStudioBackendMode,
  getStudioHealth,
  packZipOnBackend,
  publishSiteToBackend,
  type BackendPublishRequest,
  type SitePublishStatus
} from "../storage/studio-db";
import type { StudioExportOutput } from "./exporter";

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

export function toBackendPublishRequest(result: SiteBuildResult): BackendPublishRequest {
  const files: BackendPublishRequest["files"] = result.files.map((f) => {
    const norm = f.path.replace(/^\.\.?\//, "");
    if (typeof f.content === "string") {
      return { path: norm, content: f.content, encoding: "utf8" };
    }
    return { path: norm, content: bytesToBase64(f.content), encoding: "base64" };
  });

  const assetRefs = result.diskAssetRefs.map((ref) => ({
    path: ref.path.replace(/^\.\.?\//, ""),
    assetHash: ref.assetHash
  }));

  return { files, assetRefs };
}

function toWorkspaceSiteConfig(config: SiteConfig, projectOrder: string[]): WorkspaceSiteConfig {
  return {
    schemaVersion: 1,
    title: config.title,
    description: config.description,
    basePath: config.basePath || "/",
    ...(config.siteUrl ? { siteUrl: config.siteUrl } : {}),
    theme: config.themeId || config.theme || "minimal",
    ...(config.accentColor ? { accentColor: config.accentColor } : {}),
    footerText: config.footerText,
    showSourceAttribution: Boolean(config.showSourceAttribution),
    projectOrder,
    navLinks: config.navLinks || []
  };
}

export function compileStaticSite(
  config: SiteConfig,
  projects: StudioMdxProject[],
  sources: Record<string, SourceConversation>
): SiteBuildResult {
  if (projects.length === 0) {
    throw new Error("请至少勾选 1 个包含页面的教程项目进行发布");
  }
  const themes: Record<string, SiteThemePack> = {};
  for (const t of config.customThemes || []) {
    themes[t.id] = t;
  }

  const loadedProjects = projects.map((project) => ({
    ...toWorkspaceLoadedProject(project),
    config: {
      ...toWorkspaceLoadedProject(project).config,
      publishStatus: "published" as const
    }
  }));

  const result = buildWorkspaceSite({
    siteConfig: toWorkspaceSiteConfig(config, projects.map((p) => p.slug)),
    projects: loadedProjects,
    assets: {},
    sources,
    themes,
    allowDiskAssets: true
  });

  if (result.stats.pageCount === 0) {
    throw new Error("所选项目暂无可发布的页面内容");
  }
  return result;
}

export async function publishStaticSiteAsync(
  config: SiteConfig,
  projects: StudioMdxProject[],
  sources: Record<string, SourceConversation>
): Promise<{ result: SiteBuildResult; status: SitePublishStatus }> {
  const result = compileStaticSite(config, projects, sources);
  const req = toBackendPublishRequest(result);
  const status = await publishSiteToBackend(req);
  return { result, status };
}

export async function exportStaticSiteZipAsync(
  config: SiteConfig,
  projects: StudioMdxProject[],
  sources: Record<string, SourceConversation>
): Promise<{ result: SiteBuildResult; output: StudioExportOutput }> {
  const result = compileStaticSite(config, projects, sources);
  const baseSlug = slugify(config.title || "refolio-site", "refolio-site");
  const filename = `${baseSlug}-site-dist.zip`;

  if (getStudioBackendMode() !== "memory" && result.diskAssetRefs.length > 0) {
    const req = toBackendPublishRequest(result);
    const blob = await packZipOnBackend({ filename, ...req });
    return {
      result,
      output: { filename, mime: "application/zip", blob }
    };
  }

  const zipBytes = zipSync(
    Object.fromEntries(
      result.files.map((file) => [
        file.path,
        typeof file.content === "string" ? strToU8(file.content) : file.content
      ])
    )
  );
  return {
    result,
    output: {
      filename,
      mime: "application/zip",
      blob: new Blob([zipBytes as unknown as BlobPart], { type: "application/zip" })
    }
  };
}

export function resolveSitePreviewUrl(status: SitePublishStatus | null): string {
  const previewPath = status?.previewPath || "/site/";
  const apiBase = getStudioApiBaseUrl();
  if (apiBase) {
    return `${apiBase}${previewPath}`;
  }
  const health = getStudioHealth();
  if (health?.mode === "desktop" && health.port) {
    return `http://127.0.0.1:${health.port}${previewPath}`;
  }
  return previewPath;
}
