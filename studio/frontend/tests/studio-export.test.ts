import { describe, expect, it } from "vitest";
import { strToU8, unzipSync, zipSync } from "fflate";
import type { ConversationDocument } from "@core/contracts";
import { createSourceConversation } from "@core/project";
import { exportWorkspaceProjectAsync, exportSourcesPackAsync } from "../src/loaders/exporter";
import { importStudioFile } from "../src/loaders/importer";
import {
  clearMemoryStudioState,
  deleteProjectFromDb,
  deleteSourceFromDb,
  loadStudioSnapshot,
  saveSourcesToDb,
  uploadAssetBytes,
  saveWorkspaceProjectConfig
} from "../src/storage/studio-db";
import { createEmptyWorkspaceProject } from "../src/lib/workspace-project";

function sampleConversation(id: string, title: string, imgPath: string): ConversationDocument {
  return {
    id,
    title,
    sourceUrl: `https://chatgpt.com/c/${id}`,
    source: "api-json",
    messages: [
      { id: "u1", role: "user", label: "你", order: 0, blocks: [{ type: "text", value: `讲一下 ${title}` }] },
      {
        id: "a1",
        role: "assistant",
        label: "ChatGPT",
        order: 1,
        blocks: [
          { type: "markdown", value: `# ${title}\n\n这是来自 **${title}** 的正文内容。` },
          { type: "image", src: imgPath, alt: `${title} 配图` }
        ]
      }
    ],
    assets: [
      {
        id: `img-${id}`,
        kind: "image",
        mime: "image/png",
        localPath: imgPath,
        content: new Uint8Array([137, 80, 78, 71]),
        status: "downloaded"
      }
    ],
    metadata: { capturedAt: "2026-12-05T00:00:00Z", messageCount: 2 }
  };
}

function zipFile(files: Record<string, string>): File {
  const zip = zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)])));
  return new File([zip as BlobPart], "test.zip");
}

describe("Studio 素材与工作区项目", () => {
  it("素材包保留原图和消息选择，会话 JSON 仍可独立导入", async () => {
    const doc = sampleConversation("c1", "概念", "assets/images/c1.png");
    const src = createSourceConversation(doc, { selectedMessageIds: ["a1"] });
    const pack = await exportSourcesPackAsync([src]);
    const result = await importStudioFile(new File([pack.blob], pack.filename));
    expect(result).toEqual({ kind: "sources", sources: [src] });
    const json = await importStudioFile(new File([JSON.stringify({ ...doc, assets: [] })], "c1.json"));
    expect(json).toMatchObject({ kind: "sources", sources: [{ id: "c1" }] });
  });

  it("当前项目源包往返保留 MDX 原文、组件、图片和项目设置", async () => {
    clearMemoryStudioState();
    const project = createEmptyWorkspaceProject("MDX demo");
    const image = new Uint8Array([137, 80, 78, 71]);
    const asset = await uploadAssetBytes(image, "image/png");
    project.logoPath = `../../${asset.path}`;
    project.tags = ["demo"];
    project.siteEntryPageId = "intro";
    project.sections[0]!.collapsed = true;
    project.widgets["widgets/demo.dil.json"] = { kind: "dil", code: "DIL.render(null)" };
    project.sections[0]!.pages[0]!.rawMdx += '\n![图](' + project.logoPath + ')\n<DilWidget src="./widgets/demo.dil.json" />\n';
    const pack = await exportWorkspaceProjectAsync(project, {}, "source-package");
    expect(pack.filename).toMatch(/-source\.zip$/);
    const result = await importStudioFile(new File([pack.blob], pack.filename));
    expect(result.kind).toBe("project");
    if (result.kind !== "project") throw new Error("Expected a workspace project");
    expect(result.project).toEqual(project);
    expect(result.assets).toEqual([{ path: asset.path, assetHash: asset.hash, mime: "image/png", content: image }]);
  });

  it("当前工作区项目仍可导出 HTML、Markdown 和 MDX", async () => {
    const project = createEmptyWorkspaceProject("Example");
    const html = await exportWorkspaceProjectAsync(project, {}, "html-package");
    expect(unzipSync(new Uint8Array(await html.blob.arrayBuffer()))["index.html"]).toBeDefined();
    for (const format of ["markdown-package", "mdx-package"] as const) {
      const out = await exportWorkspaceProjectAsync(project, {}, format);
      const files = unzipSync(new Uint8Array(await out.blob.arrayBuffer()));
      expect(files["projects/example/intro.mdx"]).toBeDefined();
    }
  });

  it("拒绝旧分块工程、阅读成品和不完整的项目包", async () => {
    const old = JSON.stringify({ schemaVersion: 3, packageKind: "project", project: {}, sections: [], sourceEntries: [] });
    await expect(importStudioFile(new File([old], "project.json"))).rejects.toThrow("会话 JSON");
    await expect(importStudioFile(zipFile({ "workspace.json": old }))).rejects.toThrow("素材包格式");
    const doc = JSON.stringify(sampleConversation("c", "标题", "pic.jpg"));
    await expect(importStudioFile(zipFile({ "data.js": "window.__REFOLIO_DATA__ = " + doc }))).rejects.toThrow("项目包");
    await expect(importStudioFile(zipFile({ "conversation-data.json": doc }))).rejects.toThrow("项目包");
    await expect(importStudioFile(zipFile({ "projects/a/project.yaml": "sections: [{ pages: [intro] }]" })))
      .rejects.toThrow("缺少页面");
  });

  it("Workspace 持久化 (sources + projects) 支持独立读写与删除", async () => {
    clearMemoryStudioState();
    const src = createSourceConversation(sampleConversation("c-db", "持久化素材", "assets/images/c-db.png"));
    const project = createEmptyWorkspaceProject("持久化项目");

    await saveSourcesToDb([src]);
    await saveWorkspaceProjectConfig(project);

    const snap = await loadStudioSnapshot();
    expect(snap.sources.some((s) => s.id === "c-db")).toBe(true);
    expect(snap.projects.some((p) => p.id === project.id)).toBe(true);

    await deleteProjectFromDb(project.id);
    await deleteSourceFromDb(src.id);
    const after = await loadStudioSnapshot();
    expect(after.projects.some((p) => p.id === project.id)).toBe(false);
    expect(after.sources.some((s) => s.id === "c-db")).toBe(false);
  });
});
