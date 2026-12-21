import { parseAnyZipToStudioImport, parseJsonToStudioImport, type StudioImportResult } from "@core/project-export";

export type ImportWorkerReply = { result: StudioImportResult } | { error: string };

export async function parseStudioFile(file: File): Promise<StudioImportResult> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".zip")) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return parseAnyZipToStudioImport(bytes, file.name.replace(/\.zip$/i, ""));
  }
  if (lower.endsWith(".json")) {
    const raw: unknown = JSON.parse(await file.text());
    return parseJsonToStudioImport(raw, file.name.replace(/\.json$/i, ""));
  }
  throw new Error("仅支持导入 .zip 或 .json 文件");
}
