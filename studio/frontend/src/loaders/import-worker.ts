import { parseStudioFile, type ImportWorkerReply } from "./import-parser";

self.addEventListener("message", async ({ data }: MessageEvent<File>) => {
  let reply: ImportWorkerReply;
  try {
    reply = { result: await parseStudioFile(data) };
  } catch (error) {
    const message = error instanceof SyntaxError
      ? "JSON 格式不正确"
      : error instanceof Error ? error.message : "无法解析文件";
    reply = { error: message };
  }
  self.postMessage(reply);
});
