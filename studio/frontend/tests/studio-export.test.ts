import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { DEFAULT_EXPORT_SETTINGS, type ConversationDocument } from "@core/contracts";
import {
  appendSectionsToProject,
  createEmptyProject,
  createSourceConversation
} from "@core/project";
import { createSourcesOnlyBundle, packBundleBytes } from "@core/project-export";
import { exportProject, exportSourcesPack } from "../src/loaders/exporter";
import { importStudioFile } from "../src/loaders/importer";
import {
  clearMemoryStudioState,
  deleteProjectFromDb,
  deleteSourceFromDb,
  loadStudioSnapshot,
  saveSourcesToDb,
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

describe("Studio 全局素材库 + 通用项目 v3 导入导出与持久化", () => {
  it("导入纯素材源包存入全局素材库，快速生成页面后支持按页/按分组/单文件与无损项目包导出", async () => {
    const src1 = createSourceConversation(sampleConversation("c1", "第 01 篇：概念", "assets/images/c1.png"));
    const src2 = createSourceConversation(sampleConversation("c2", "第 02 篇：实战", "assets/images/c2.png"));

    const file1 = new File([packBundleBytes(createSourcesOnlyBundle([src1])) as BlobPart], "c1-source.zip", { type: "application/zip" });
    const file2 = new File([packBundleBytes(createSourcesOnlyBundle([src2])) as BlobPart], "c2-source.zip", { type: "application/zip" });

    const imported1 = await importStudioFile(file1);
    const imported2 = await importStudioFile(file2);
    expect(imported1.kind).toBe("sources");
    expect(imported2.kind).toBe("sources");

    const sourcesRecord = {
      [imported1.sources[0]!.id]: imported1.sources[0]!,
      [imported2.sources[0]!.id]: imported2.sources[0]!
    };

    let project = createEmptyProject("完整技术项目");
    project = appendSectionsToProject(project, Object.values(sourcesRecord), {
      strategy: "assistant-per-page",
      sortOrder: "natural-title"
    }).project;

    expect(project.sections).toHaveLength(2);
    expect(project.sections[0]?.pages).toHaveLength(1);

    // 1. per-page HTML export
    const htmlOut = exportProject(project, sourcesRecord, "html-package", {
      ...DEFAULT_EXPORT_SETTINGS,
      splitMode: "per-page"
    });
    expect(htmlOut.filename).toBe("完整技术项目-html.zip");
    const htmlZip = unzipSync(new Uint8Array(await htmlOut.blob.arrayBuffer()));
    expect(htmlZip["index.html"]).toBeDefined();
    expect(htmlZip["assets/images/c1.png"]).toBeDefined();
    expect(htmlZip["assets/images/c2.png"]).toBeDefined();

    // 2. per-section Obsidian Markdown package
    const mdPkgOut = exportProject(project, sourcesRecord, "markdown-package", {
      ...DEFAULT_EXPORT_SETTINGS,
      splitMode: "per-section"
    });
    const mdZip = unzipSync(new Uint8Array(await mdPkgOut.blob.arrayBuffer()));
    const secFiles = Object.keys(mdZip).filter((p) => p.startsWith("sections/") && p.endsWith(".md"));
    expect(secFiles).toHaveLength(2);
    expect(strFromU8(mdZip[secFiles[0]!]!)).toContain("第 01 篇：概念");

    // 3. MDX package export
    const mdxOut = exportProject(project, sourcesRecord, "mdx-package", {
      ...DEFAULT_EXPORT_SETTINGS,
      splitMode: "per-page"
    });
    const mdxZip = unzipSync(new Uint8Array(await mdxOut.blob.arrayBuffer()));
    expect(mdxZip["runtime/components.js"]).toBeDefined();
    expect(Object.keys(mdxZip).some((p) => p.endsWith(".mdx"))).toBe(true);

    // 4. Project lossless source package & pure sources backup
    const projSourceOut = exportProject(project, sourcesRecord, "source-package", DEFAULT_EXPORT_SETTINGS);
    const reimportedProj = await importStudioFile(new File([projSourceOut.blob], projSourceOut.filename, { type: "application/zip" }));
    expect(reimportedProj.kind).toBe("project");

    const pureBackup = exportSourcesPack(Object.values(sourcesRecord), "素材备份");
    const reimportedSources = await importStudioFile(new File([pureBackup.blob], pureBackup.filename, { type: "application/zip" }));
    expect(reimportedSources.kind).toBe("sources");
    expect(reimportedSources.sources).toHaveLength(2);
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
