import { describe, expect, it } from "vitest";
import { unzipSync } from "fflate";
import { createHtmlBundle, createMarkdownBundle, createMdxBundle } from "../src/core/bundle";
import type { ConversationDocument } from "../src/core/contracts";
import { buildExportFilename } from "../src/core/export";
import {
  createSourceBundle,
  packWorkspaceToSourceZipBytes,
  parseJsonToWorkspace,
  parseSourceZipFiles
} from "../src/core/source-bundle";
import {
  addChapterToWorkspace,
  addCustomNoteToChapter,
  addMessageFromSourceToChapter,
  createCustomMarkdownItem,
  createEmptyWorkspace,
  createWorkspaceFromConversation,
  deleteChapterFromWorkspace,
  getWorkspaceExclusions,
  materializeWorkspaceDocument,
  mergeWorkspaceDocuments,
  moveItemInWorkspace,
  removeItemFromWorkspace,
  renameChapterInWorkspace,
  reorderChaptersInWorkspace,
  toggleItemIncludedInWorkspace,
  updateWorkspaceItem
} from "../src/core/workspace";

const makeConversation = (id: string, title: string, url: string, imgPath?: string): ConversationDocument => ({
  id,
  title,
  sourceUrl: url,
  source: "api-json",
  messages: [
    {
      id: "msg-1",
      role: "user",
      label: "你",
      order: 0,
      blocks: [{ type: "text", value: `${title} 提问` }]
    },
    {
      id: "msg-2",
      role: "assistant",
      label: "ChatGPT",
      order: 1,
      blocks: [
        { type: "markdown", value: `# ${title} 核心内容\n\n第一段说明\n\n第二段冗余` },
        ...(imgPath ? [{ type: "image" as const, src: imgPath, alt: "配图" }] : [])
      ]
    }
  ],
  assets: imgPath
    ? [{
      id: "img-shared",
      kind: "image",
      mime: "image/png",
      localPath: imgPath,
      content: new Uint8Array([137, 80, 78, 71, 13, 10]),
      status: "downloaded"
    }]
    : [],
  metadata: { capturedAt: "2026-12-05T00:00:00.000Z", messageCount: 2 }
});

describe("WorkspaceDocument 与原始数据包 (source-package)", () => {
  it("从单会话无损创建 Workspace 并保留未选消息与非破坏性裁剪记录", () => {
    const conv = makeConversation("conv-a", "第一讲：基础", "https://chatgpt.com/c/aaa", "assets/images/img-a.png");
    const ws = createWorkspaceFromConversation(conv, {
      selectedIds: ["msg-2"],
      exclusions: { "msg-2": [2] }
    });

    expect(ws.schemaVersion).toBe(1);
    expect(ws.conversations["conv-a"]?.messages).toHaveLength(2);
    expect(ws.chapters).toHaveLength(1);
    expect(ws.chapters[0]?.items).toHaveLength(1);

    const item = ws.chapters[0]!.items[0]!;
    expect(item.kind).toBe("message");
    if (item.kind === "message") {
      expect(item.excludedSegments).toEqual([2]);
    }

    const exclusions = getWorkspaceExclusions(ws);
    expect(exclusions[item.id]).toEqual([2]);

    // Applying exclusions strips block index 2 ("第二段冗余")
    const materialized = materializeWorkspaceDocument(ws, { applyExclusions: true });
    expect(materialized.messages).toHaveLength(1);
    const renderedText = materialized.messages[0]!.blocks
      .map((b) => ("value" in b ? b.value : ""))
      .join("\n");
    expect(renderedText).toContain("第一段说明");
    expect(renderedText).not.toContain("第二段冗余");

    // Non-destructive preview keeps all blocks intact
    const fullPreview = materializeWorkspaceDocument(ws, { applyExclusions: false });
    const fullText = fullPreview.messages[0]!.blocks
      .map((b) => ("value" in b ? b.value : ""))
      .join("\n");
    expect(fullText).toContain("第二段冗余");
  });

  it("合并多个会话时自动消解同 msg-id 冲突并去重共享资源", () => {
    const convA = makeConversation("conv-a", "第一讲", "https://chatgpt.com/c/aaa", "assets/images/img-shared.png");
    const convB = makeConversation("conv-b", "第二讲", "https://chatgpt.com/c/bbb", "assets/images/img-shared.png");

    const wsA = createWorkspaceFromConversation(convA, { selectedIds: ["msg-2"] });
    const wsB = createWorkspaceFromConversation(convB, { selectedIds: ["msg-2"] });

    const merged = mergeWorkspaceDocuments(wsA, wsB);

    expect(Object.keys(merged.conversations)).toHaveLength(2);
    expect(merged.chapters).toHaveLength(2);
    expect(merged.assets).toHaveLength(1);

    const materialized = materializeWorkspaceDocument(merged);
    expect(materialized.messages).toHaveLength(2);
    expect(materialized.messages[0]!.id).not.toBe(materialized.messages[1]!.id);
    expect(materialized.messages[0]!.order).toBe(0);
    expect(materialized.messages[1]!.order).toBe(1);
  });

  it("支持自定义 Markdown 导语块与消息自定义标题", () => {
    const conv = makeConversation("conv-a", "第一讲", "https://chatgpt.com/c/aaa");
    const ws = createWorkspaceFromConversation(conv, { selectedIds: ["msg-2"] });
    const note = createCustomMarkdownItem("## 课程导读\n\n本教程汇总自两次对话。", "课程导读");
    ws.chapters[0]!.items.unshift(note);
    const msgItem = ws.chapters[0]!.items[1]!;
    if (msgItem.kind === "message") {
      msgItem.customTitle = "重命名后的标题";
    }

    const materialized = materializeWorkspaceDocument(ws);
    expect(materialized.messages).toHaveLength(2);
    expect(materialized.messages[0]!.isCustomNote).toBe(true);
    expect(materialized.messages[0]!.customTitle).toBe("课程导读");
    expect(materialized.messages[1]!.customTitle).toBe("重命名后的标题");
  });

  it("source-package ZIP 打包与解包往返完全无损（含二进制图片）", () => {
    const convA = makeConversation("conv-a", "会话 A", "https://chatgpt.com/c/aaa", "assets/images/img-a.png");
    const convB = makeConversation("conv-b", "会话 B", "https://chatgpt.com/c/bbb");
    const ws = mergeWorkspaceDocuments(
      createWorkspaceFromConversation(convA, { selectedIds: ["msg-1", "msg-2"], exclusions: { "msg-2": [1] } }),
      createWorkspaceFromConversation(convB, { selectedIds: ["msg-2"] })
    );

    const bundle = createSourceBundle(ws);
    expect(bundle.entry).toBe("workspace.json");
    expect(bundle.files.some((f) => f.path === "conversations/conv-a.json")).toBe(true);
    expect(bundle.files.some((f) => f.path === "conversations/conv-b.json")).toBe(true);
    expect(bundle.files.some((f) => f.path === "assets/images/img-a.png")).toBe(true);

    const zipBytes = packWorkspaceToSourceZipBytes(ws);
    const unzipped = unzipSync(zipBytes);
    const restored = parseSourceZipFiles(unzipped);

    expect(restored.title).toBe(ws.title);
    expect(Object.keys(restored.conversations)).toHaveLength(2);
    expect(restored.chapters).toHaveLength(2);
    expect(restored.assets).toHaveLength(1);
    expect(restored.assets[0]?.content).toBeInstanceOf(Uint8Array);
    expect(Array.from(restored.assets[0]?.content as Uint8Array)).toEqual([137, 80, 78, 71, 13, 10]);
  });

  it("将会话 JSON 导入空工程", () => {
    const conv = makeConversation("conv-json", "会话 JSON", "https://chatgpt.com/c/json");
    const fromJson = parseJsonToWorkspace(conv);
    expect(fromJson.conversations["conv-json"]?.messages).toHaveLength(2);

    const emptyMerged = mergeWorkspaceDocuments(createEmptyWorkspace(), fromJson);
    expect(emptyMerged.title).toBe("会话 JSON");
  });

  it("生成正确的 source-package 下载文件名", () => {
    expect(buildExportFilename({
      documentTitle: "半导体课程合集",
      format: "source-package"
    })).toBe("半导体课程合集-source.zip");
  });

  it("支持章节管理、跨章节拖拽排序、会话池补加与自定义正文覆写", () => {
    const convA = makeConversation("conv-a", "会话 A", "https://chatgpt.com/c/aaa");
    const convB = makeConversation("conv-b", "会话 B", "https://chatgpt.com/c/bbb");
    let ws = mergeWorkspaceDocuments(
      createWorkspaceFromConversation(convA, { selectedIds: ["msg-2"], chapterTitle: "第一章：概念" }),
      createWorkspaceFromConversation(convB, { selectedIds: ["msg-2"], chapterTitle: "第二章：实践" })
    );

    // Add a 3rd chapter and rename it
    const addedCh = addChapterToWorkspace(ws, "临时章");
    ws = renameChapterInWorkspace(addedCh.workspace, addedCh.chapter.id, "第三章：总结");
    expect(ws.chapters[2]?.title).toBe("第三章：总结");

    // Reorder chapters: move chapter 2 to index 0
    ws = reorderChaptersInWorkspace(ws, 2, 0);
    expect(ws.chapters[0]?.title).toBe("第三章：总结");

    // Add custom note to chapter 0
    const noteRes = addCustomNoteToChapter(ws, ws.chapters[0]!.id, "总结导读", "## 本章总结");
    ws = noteRes.workspace;
    expect(ws.chapters[0]?.items).toHaveLength(1);

    // Move item from chapter 1 into chapter 2 at index 0
    const itemFromCh1 = ws.chapters[1]!.items[0]!.id;
    ws = moveItemInWorkspace(ws, itemFromCh1, ws.chapters[2]!.id, 0);
    expect(ws.chapters[1]?.items).toHaveLength(0);
    expect(ws.chapters[2]?.items[0]?.id).toBe(itemFromCh1);

    // Add unselected msg-1 from conv-a back into chapter 1
    const restoredMsg = addMessageFromSourceToChapter(ws, "conv-a", "msg-1", ws.chapters[1]!.id);
    ws = restoredMsg.workspace;
    expect(ws.chapters[1]?.items).toHaveLength(1);

    // Toggle item off & back on
    ws = toggleItemIncludedInWorkspace(ws, restoredMsg.itemId!);
    expect(materializeWorkspaceDocument(ws).messages.some((m) => m.id === restoredMsg.itemId)).toBe(false);
    ws = toggleItemIncludedInWorkspace(ws, restoredMsg.itemId!);
    expect(materializeWorkspaceDocument(ws).messages.some((m) => m.id === restoredMsg.itemId)).toBe(true);

    // Override blocks on message item
    ws = updateWorkspaceItem(ws, itemFromCh1, (item) =>
      item.kind === "message" ? { ...item, editedBlocks: [{ type: "markdown", value: "# 改写后的正文" }] } : item
    );
    const mat = materializeWorkspaceDocument(ws);
    const edited = mat.messages.find((m) => m.id === itemFromCh1);
    expect(edited?.blocks[0]).toEqual({ type: "markdown", value: "# 改写后的正文" });

    // Remove item & delete chapter preserving items
    ws = removeItemFromWorkspace(ws, restoredMsg.itemId!);
    ws = deleteChapterFromWorkspace(ws, ws.chapters[2]!.id, { preserveItems: true });
    expect(ws.chapters).toHaveLength(2);
    expect(ws.chapters[0]?.items.some((i) => i.id === itemFromCh1)).toBe(true);
  });

  it("多章节分文件导出时在 HTML/Markdown/MDX 目录页按章节分组", () => {
    const convA = makeConversation("conv-a", "会话 A", "https://chatgpt.com/c/aaa");
    const convB = makeConversation("conv-b", "会话 B", "https://chatgpt.com/c/bbb");
    const ws = mergeWorkspaceDocuments(
      createWorkspaceFromConversation(convA, { selectedIds: ["msg-2"], chapterTitle: "第一章：基础" }),
      createWorkspaceFromConversation(convB, { selectedIds: ["msg-2"], chapterTitle: "第二章：进阶" })
    );
    const doc = materializeWorkspaceDocument(ws);
    const ids = doc.messages.map((m) => m.id);

    const htmlBundle = createHtmlBundle(doc, ids, { splitMode: "per-message", includeIndex: true });
    const indexHtml = htmlBundle.files.find((f) => f.path === "index.html")?.content as string;
    expect(indexHtml).toContain("index-chapter-heading");
    expect(indexHtml).toContain("第一章：基础");
    expect(indexHtml).toContain("第二章：进阶");

    const mdBundle = createMarkdownBundle(doc, ids, undefined, { splitMode: "per-message", includeIndex: true });
    const indexMd = mdBundle.files.find((f) => f.path === "index.md")?.content as string;
    expect(indexMd).toContain("## 第一章：基础");
    expect(indexMd).toContain("## 第二章：进阶");

    const mdxBundle = createMdxBundle(doc, ids, undefined, { splitMode: "per-message", includeIndex: true });
    const readmeMd = mdxBundle.files.find((f) => f.path === "README.md")?.content as string;
    expect(readmeMd).toContain("### 第一章：基础");
    expect(readmeMd).toContain("### 第二章：进阶");
  });
});
