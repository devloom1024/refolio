import { strFromU8, unzipSync } from "fflate";
import type { InteractiveData, SourceConversation } from "@core/contracts";
import { createSourceConversation } from "@core/project";
import { parseSourcesBundle } from "@core/project-export";
import { isConversationDocument } from "@core/source-bundle";
import type { GeneratedAssetFile } from "@core/source-to-mdx";
import { canonicalAssetPath, isValidWorkspaceSlug, parseProjectConfigYaml, sha256Hex } from "@core/workspace-schema";
import { hydrateMdxPage, hydrateWorkspaceProject, widgetIdFromPath, type StudioMdxPage, type StudioMdxProject } from "../lib/workspace-project";

export type StudioImportResult =
  | { kind: "sources"; sources: SourceConversation[] }
  | { kind: "project"; project: StudioMdxProject; assets: GeneratedAssetFile[] };

export type ImportWorkerReply = { result: StudioImportResult } | { error: string };

const assetTypes: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif", avif: "image/avif",
  svg: "image/svg+xml", woff: "font/woff", woff2: "font/woff2", json: "application/json", bin: "application/octet-stream"
};

function parseProjectBundle(files: Record<string, Uint8Array>): StudioImportResult {
  const configs = Object.keys(files).filter((path) => /^projects\/[^/]+\/project\.yaml$/.test(path));
  if (configs.length !== 1) throw new Error("请导入单个 Studio 项目包或插件素材包");
  const path = configs[0]!;
  const slug = path.split("/")[1]!;
  if (!isValidWorkspaceSlug(slug) || slug.length > 96) throw new Error("项目目录名无效");
  const config = parseProjectConfigYaml(strFromU8(files[path]!), slug);
  const prefix = `projects/${slug}/`;
  const widgets: Record<string, InteractiveData> = {};
  const assets: GeneratedAssetFile[] = [];
  for (const [name, bytes] of Object.entries(files)) {
    if (name.endsWith("/")) continue;
    if (name.startsWith(prefix + "widgets/")) {
      const relative = name.slice(prefix.length);
      widgetIdFromPath(relative);
      const data = JSON.parse(strFromU8(bytes)) as InteractiveData;
      if (data?.kind !== "dil") throw new Error(`交互组件无效 ${relative}`);
      widgets[relative] = data;
    } else if (name.startsWith("assets/")) {
      const mime = assetTypes[name.split(".").pop()!];
      const assetHash = sha256Hex(bytes);
      if (!mime || canonicalAssetPath(assetHash, mime) !== name) throw new Error(`项目资源无效 ${name}`);
      assets.push({ path: name, assetHash, mime, content: bytes });
    }
  }
  const pages = new Map<string, StudioMdxPage>();
  for (const section of config.sections) {
    for (const id of section.pages) {
      if (!isValidWorkspaceSlug(id) || id.length > 96 || pages.has(id)) throw new Error(`页面名称无效或重复 ${id}`);
      const bytes = files[`${prefix}${id}.mdx`];
      if (!bytes) throw new Error(`项目包缺少页面 ${id}.mdx`);
      pages.set(id, hydrateMdxPage(id, strFromU8(bytes)));
    }
  }
  return { kind: "project", project: hydrateWorkspaceProject(slug, config, pages, widgets), assets };
}

export async function parseStudioFile(file: File): Promise<StudioImportResult> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".zip")) {
    const files = unzipSync(new Uint8Array(await file.arrayBuffer()));
    if (files["workspace.json"]) return { kind: "sources", sources: parseSourcesBundle(files) };
    return parseProjectBundle(files);
  }
  if (lower.endsWith(".json")) {
    const raw: unknown = JSON.parse(await file.text());
    if (!isConversationDocument(raw)) throw new Error("请导入会话 JSON 文件");
    const title = raw.title || file.name.replace(/\.json$/i, "");
    return { kind: "sources", sources: [createSourceConversation({ ...raw, title })] };
  }
  throw new Error("仅支持导入 .zip 或 .json 文件");
}
