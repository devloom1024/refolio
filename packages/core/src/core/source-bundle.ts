import { strFromU8, strToU8, zipSync } from "fflate";
import type {
  ConversationDocument,
  ExportAsset,
  ExportBundle,
  WorkspaceChapter,
  WorkspaceDocument
} from "./contracts";
import { createWorkspaceFromConversation, mergeAssets } from "./workspace";

type SerializedWorkspaceFile = Omit<WorkspaceDocument, "conversations" | "assets"> & {
  conversationFiles: Record<string, string>;
  assets: Array<Omit<ExportAsset, "content">>;
};

function safeFileId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) || "conversation";
}

function stripAssetContent(assets: ExportAsset[]): Array<Omit<ExportAsset, "content">> {
  return assets.map(({ content: _content, ...rest }) => rest);
}

function mimeForPath(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".avif")) return "image/avif";
  if (lower.endsWith(".json")) return "application/json;charset=utf-8";
  return "application/octet-stream";
}

function kindForPath(path: string): ExportAsset["kind"] {
  const lower = path.toLowerCase();
  if (lower.endsWith(".svg")) return "svg";
  if (/\.(png|jpe?g|webp|gif|avif)$/i.test(lower)) return "image";
  if (/\.(woff2?|ttf|otf)$/i.test(lower)) return "font";
  return "other";
}

export function createSourceBundle(workspace: WorkspaceDocument): ExportBundle {
  const files: ExportBundle["files"] = [];
  const conversationFiles: Record<string, string> = {};

  // Gather and deduplicate all assets (workspace + conversations)
  let allAssets: ExportAsset[] = [...workspace.assets];
  for (const conv of Object.values(workspace.conversations)) {
    if (conv.assets?.length) {
      allAssets = mergeAssets(allAssets, conv.assets);
    }
  }

  const usedConvPaths = new Set<string>();
  for (const [convId, convDoc] of Object.entries(workspace.conversations)) {
    let base = safeFileId(convId);
    let relPath = `conversations/${base}.json`;
    let suffix = 2;
    while (usedConvPaths.has(relPath)) {
      relPath = `conversations/${base}-${suffix}.json`;
      suffix += 1;
    }
    usedConvPaths.add(relPath);
    conversationFiles[convId] = relPath;

    const serializableConv: ConversationDocument = {
      ...convDoc,
      id: convId,
      assets: stripAssetContent(convDoc.assets || [])
    };
    files.push({
      path: relPath,
      mime: "application/json;charset=utf-8",
      content: JSON.stringify(serializableConv, null, 2)
    });
  }

  const serializedWorkspace: SerializedWorkspaceFile = {
    schemaVersion: 1,
    id: workspace.id,
    title: workspace.title,
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt,
    conversationFiles,
    chapters: workspace.chapters,
    assets: stripAssetContent(allAssets),
    ...(workspace.exportSettings ? { exportSettings: workspace.exportSettings } : {})
  };

  files.unshift({
    path: "workspace.json",
    mime: "application/json;charset=utf-8",
    content: JSON.stringify(serializedWorkspace, null, 2)
  });

  files.push({
    path: "README.md",
    mime: "text/markdown;charset=utf-8",
    content: [
      `# ${workspace.title || "Refolio 原始数据包"}`,
      "",
      "本压缩包是 **Refolio** 导出的无损原始工程数据包（Source Package）：",
      "- `workspace.json`：工程元信息、章节结构、排序与非破坏性裁剪记录。",
      "- `conversations/*.json`：完整原始会话数据（含交互式 DIL 元数据）。",
      "- `assets/`：已离线本地化的原始高清图片与图形资源。",
      "",
      "## 如何使用",
      "打开 **Refolio**（本地桌面端或自托管 Web 工作台），直接将本 `.zip` 拖入窗口即可继续编辑、合并多个素材源包，并重新导出为离线 HTML、VS Code MDX 或 Obsidian Markdown 资源包。"
    ].join("\n") + "\n"
  });

  const writtenAssets = new Set<string>();
  for (const asset of allAssets) {
    if (!asset.localPath || asset.content == null) continue;
    const normalizedPath = asset.localPath.replace(/^\.\//, "");
    if (writtenAssets.has(normalizedPath)) continue;
    writtenAssets.add(normalizedPath);
    files.push({
      path: normalizedPath,
      mime: asset.mime || mimeForPath(normalizedPath),
      content: asset.content
    });
  }

  return { entry: "workspace.json", files };
}

export function packWorkspaceToSourceZipBytes(workspace: WorkspaceDocument): Uint8Array {
  const bundle = createSourceBundle(workspace);
  return zipSync(Object.fromEntries(bundle.files.map((file) => [
    file.path,
    typeof file.content === "string" ? strToU8(file.content) : file.content
  ])));
}

function attachAssetsFromZip(
  declaredAssets: ExportAsset[],
  files: Record<string, Uint8Array>
): ExportAsset[] {
  const byPath = new Map<string, ExportAsset>();
  for (const asset of declaredAssets) {
    const normalized = asset.localPath?.replace(/^\.\//, "");
    if (normalized) {
      const content = files[normalized];
      byPath.set(normalized, {
        ...asset,
        localPath: normalized,
        ...(content ? { content } : {})
      });
    } else if (asset.id) {
      byPath.set(asset.id, asset);
    }
  }

  for (const [path, bytes] of Object.entries(files)) {
    if (!path.startsWith("assets/") || path.endsWith("/")) continue;
    if (path.startsWith("assets/widgets/")) continue;
    if (byPath.has(path)) continue;
    const id = path.replace(/^assets\/(?:images|svg)\//, "").replace(/\.[^.]+$/, "") || path;
    byPath.set(path, {
      id,
      kind: kindForPath(path),
      mime: mimeForPath(path),
      localPath: path,
      content: bytes,
      status: "downloaded"
    });
  }

  return Array.from(byPath.values());
}

export function isWorkspaceDocument(value: unknown): value is WorkspaceDocument {
  if (!value || typeof value !== "object") return false;
  const rec = value as Record<string, unknown>;
  return rec.schemaVersion === 1 && Array.isArray(rec.chapters);
}

export function isConversationDocument(value: unknown): value is ConversationDocument {
  if (!value || typeof value !== "object") return false;
  const rec = value as Record<string, unknown>;
  return typeof rec.id === "string" && Array.isArray(rec.messages);
}

export function parseSourceZipFiles(files: Record<string, Uint8Array>): WorkspaceDocument {
  const workspaceEntry = files["workspace.json"];
  if (!workspaceEntry) {
    throw new Error("原始数据包缺少 workspace.json");
  }

  const raw = JSON.parse(strFromU8(workspaceEntry)) as SerializedWorkspaceFile;
  if (raw.schemaVersion !== 1 || !Array.isArray(raw.chapters) || !raw.conversationFiles) {
    throw new Error("workspace.json 格式不受支持");
  }

  const conversations: Record<string, ConversationDocument> = {};
  for (const [id, path] of Object.entries(raw.conversationFiles)) {
    const bytes = files[path];
    if (!bytes) throw new Error(`缺少会话文件 ${path}`);
    const doc: unknown = JSON.parse(strFromU8(bytes));
    if (!isConversationDocument(doc)) throw new Error(`会话文件无效 ${path}`);
    conversations[id] = { ...doc, id };
  }

  const assets = attachAssetsFromZip((raw.assets || []) as ExportAsset[], files);
  const now = new Date().toISOString();

  return {
    schemaVersion: 1,
    id: typeof raw.id === "string" && raw.id ? raw.id : `ws-${Date.now().toString(36)}`,
    title: typeof raw.title === "string" && raw.title.trim() ? raw.title : "Refolio 项目",
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : now,
    conversations,
    chapters: raw.chapters as WorkspaceChapter[],
    assets,
    ...(raw.exportSettings ? { exportSettings: raw.exportSettings } : {})
  };
}

export function parseJsonToWorkspace(
  rawJson: unknown,
  fallbackTitle?: string
): WorkspaceDocument {
  if (isWorkspaceDocument(rawJson)) {
    const now = new Date().toISOString();
    return {
      ...rawJson,
      title: rawJson.title || fallbackTitle || "导入的工程",
      createdAt: rawJson.createdAt || now,
      updatedAt: rawJson.updatedAt || now,
      conversations: rawJson.conversations || {},
      assets: rawJson.assets || []
    };
  }

  if (isConversationDocument(rawJson)) {
    return createWorkspaceFromConversation({
      ...rawJson,
      title: rawJson.title || fallbackTitle || "导入的会话"
    });
  }

  throw new Error("无法识别的 JSON 文件：需要 WorkspaceDocument 或 ConversationDocument");
}
