import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { DEFAULT_EXPORT_SETTINGS, type ConversationDocument } from "../src/core/contracts";
import {
  addBlockToPage,
  addMessageBlocksToPage,
  addPageToSection,
  addSectionToProject,
  appendSectionsToProject,
  buildSectionsFromSources,
  collectAssetsForProject,
  convertBlockToEditable,
  countProjectStats,
  createEmptyProject,
  createSourceConversation,
  decomposeMessageToPageBlocks,
  deleteSectionFromProject,
  getReferencedSourceIds,
  materializePageDocument,
  mergeBlockWithPreviousInPage,
  mergePageIntoPrevious,
  movePageInProject,
  renamePageInProject,
  renameSectionInProject,
  reorderBlockInPage,
  restoreBlockFromSource,
  sortSources,
  splitGalleryBlockToImagesInPage,
  splitMarkdownBlockInPage,
  toggleBlockIncludedInProject,
  updatePageBlockInProject
} from "../src/core/project";
import {
  createProjectExportBundle,
  createProjectSourceBundle,
  createSourcesOnlyBundle,
  packBundleBytes,
  parseAnyZipToStudioImport
} from "../src/core/project-export";

function makeConv(id: string, title: string, capturedAt: string, imgPath?: string): ConversationDocument {
  return {
    id,
    title,
    sourceUrl: `https://chatgpt.com/c/${id}`,
    source: "api-json",
    messages: [
      { id: "u1", role: "user", label: "你", order: 0, blocks: [{ type: "text", value: `请讲 ${title} 第一部分` }] },
      {
        id: "a1",
        role: "assistant",
        label: "ChatGPT",
        order: 1,
        blocks: [
          {
            type: "markdown",
            value: [
              `# ${title} - 概念`,
              "",
              "核心段落",
              "",
              "```ts\nconst x = 1;\n```",
              "",
              "$$\nE = mc^2\n$$",
              "",
              "| 变量 | 含义 |\n| --- | --- |\n| E | 能量 |",
              "",
              "废话段落"
            ].join("\n")
          },
          ...(imgPath ? [{ type: "image" as const, src: imgPath, alt: "示意图" }] : [])
        ]
      },
      { id: "u2", role: "user", label: "你", order: 2, blocks: [{ type: "text", value: "再补充一个实验" }] },
      {
        id: "a2",
        role: "assistant",
        label: "ChatGPT",
        order: 3,
        blocks: [{ type: "markdown", value: `# ${title} - 实验\n\n动手步骤` }]
      }
    ],
    assets: imgPath
      ? [{
        id: `img-${id}`,
        kind: "image",
        mime: "image/png",
        localPath: imgPath,
        assetHash: "a".repeat(64),
        content: new Uint8Array([137, 80, 78, 71]),
        status: "downloaded"
      }]
      : [],
    metadata: { capturedAt, messageCount: 4 }
  };
}

function makeMixedDilConv(): ConversationDocument {
  const code = `
DIL.render(__dil.jsx(() => {
  const __dilConstants = DIL.useConstants();
  const [val, setVal] = DIL.useState(5);
  return __dil.jsxs(__dil.Fragment, null,
    __dil.jsx("title", { size: "xl" }, __dilConstants["t1"]),
    __dil.jsx("text", null, "这是一段普通讲解文字。"),
    __dil.jsx("math", { block: true, value: "F = ma" }),
    __dil.jsx("card", null,
      __dil.jsx("title", { size: "md" }, "交互滑块实验"),
      __dil.jsx("slider", { label: "参数", value: val, min: 0, max: 10, onChange: setVal })
    ),
    __dil.jsx("card", null,
      __dil.jsx("title", { size: "md" }, "纯静态总结卡片"),
      __dil.jsx("text", null, "这里只有静态总结文字。")
    )
  );
}));
`;
  return {
    id: "dil-conv",
    title: "混合交互会话",
    sourceUrl: "https://chatgpt.com/c/dil-conv",
    source: "api-json",
    messages: [
      {
        id: "dil-1",
        role: "assistant",
        label: "ChatGPT",
        order: 0,
        blocks: [{ type: "markdown", value: "# 力学基础" }],
        interactive: {
          kind: "dil",
          code,
          constants: { t1: "力学基础", unused: "不会被带入单卡片" }
        }
      }
    ],
    assets: [],
    metadata: { capturedAt: "2026-12-06T00:00:00Z", messageCount: 1 }
  };
}

describe("通用 Studio v3 模型 (Project -> Section -> Page -> Atomic PageBlock)", () => {
  it("支持按导入顺序、自然数标题顺序与创建时间排序素材", () => {
    const s10 = createSourceConversation(makeConv("c10", "第 10 篇：进阶", "2026-12-03T10:00:00Z"));
    const s2 = createSourceConversation(makeConv("c2", "第 2 篇：基础", "2026-12-01T10:00:00Z"));
    const s1 = createSourceConversation(makeConv("c1", "第 1 篇：导论", "2026-12-02T10:00:00Z"));

    expect(sortSources([s10, s2, s1], "selection").map((s) => s.id)).toEqual(["c10", "c2", "c1"]);
    expect(sortSources([s10, s2, s1], "natural-title").map((s) => s.id)).toEqual(["c1", "c2", "c10"]);
    expect(sortSources([s10, s2, s1], "created-time").map((s) => s.id)).toEqual(["c2", "c1", "c10"]);
  });

  it("普通消息入页自动拆解为独立原子块 (markdown / code / formula / table / image) 且继承 initialExclusions 与 assetHash", () => {
    const src = createSourceConversation(
      makeConv("c1", "电路基础", "2026-12-01T00:00:00Z", "assets/images/c1.png"),
      { initialExclusions: { a1: [5] } } // index 5 = "废话段落"
    );

    const blocks = decomposeMessageToPageBlocks(src, src.document.messages[1]!, new Set());
    expect(blocks.map((b) => b.kind)).toEqual(["markdown", "markdown", "code", "formula", "table", "markdown", "image"]);
    expect(blocks[2]?.kind === "code" && blocks[2].language).toBe("ts");
    expect(blocks[3]?.kind === "formula" && blocks[3].latex).toBe("E = mc^2");
    expect(blocks[4]?.kind === "table" && blocks[4].headers).toEqual(["变量", "含义"]);
    expect(blocks[5]?.included).toBe(false); // 预排除段自动软隐藏
    expect(blocks[6]?.kind === "image" && blocks[6].assetHash).toBe("a".repeat(64));
    expect(blocks[0]?.origin).toMatchObject({
      conversationId: "c1",
      messageId: "a1",
      segmentIndex: 0
    });
  });

  it("DIL 混合交互消息自动拆解：静态文字/公式/静卡片变可编辑块，交互卡片保持完整 dil-widget", () => {
    const src = createSourceConversation(makeMixedDilConv());
    const blocks = decomposeMessageToPageBlocks(src, src.document.messages[0]!, new Set());

    expect(blocks.map((b) => b.kind)).toEqual(["markdown", "markdown", "formula", "dil-widget", "callout"]);
    expect(blocks[0]?.kind === "markdown" && blocks[0].markdown).toBe("# 力学基础");
    expect(blocks[2]?.kind === "formula" && blocks[2].latex).toBe("F = ma");
    expect(blocks[3]?.kind === "dil-widget" && blocks[3].title).toBe("交互滑块实验");
    expect(blocks[4]?.kind === "callout" && blocks[4].title).toBe("纯静态总结卡片");

    // 交互组件可选择转换为静态可编辑块
    const flattened = convertBlockToEditable(blocks[3]!, new Set(blocks.map((b) => b.id)));
    expect(flattened[0]?.kind).toBe("callout");
  });

  it("DIL 顶层含初始为 null 的条件渲染块（如折叠参考解析）时不退化为整页单组件，且合并共享状态的交互对", () => {
    const lectureCode = `function __dilSafe(evaluate,failureValue){try{return evaluate()}catch{return failureValue}}

DIL.render(__dil.jsx(()=>{
  const __dilConstants = DIL.useConstants();
  const [ans1, setAns1] = DIL.useState(false, { key: "ans1" });
  return __dil.jsx(__dil.Fragment, null,
    __dil.jsx("title", { size: "xl" }, __dilConstants["0"]),
    __dil.jsx("row", { align: "center" },
      __dil.jsx("box", { flex: 1, gap: 1 },
        __dil.jsx("caption", null, __dilConstants["1"]),
        __dil.jsx("box", { height: 6, radius: "full", background: "surface-tertiary" },
          __dil.jsx("box", { width: "66.67%", height: 6, radius: "full", background: "#43876A" })
        )
      ),
      __dil.jsx("title", { size: "sm", color: "secondary" }, __dilConstants["2"])
    ),
    __dil.jsx("table", null,
      __dil.jsx("table-row", null, __dil.jsx("table-cell", { header: true }, "课程信息"), __dil.jsx("table-cell", { header: true }, "内容")),
      __dil.jsx("table-row", null, __dil.jsx("table-cell", null, "本讲"), __dil.jsx("table-cell", null, "基尔霍夫电压定律"))
    ),
    __dil.jsx("text", null, __dilConstants["3"]),
    __dil.jsx("math", { block: true, value: "\\\\sum U = 0" }),
    __dilSafe(() => (__dil.jsx("button", { size: "sm", variant: "outline", onClick: () => setAns1(!ans1) }, __dilSafe(() => (ans1 ? "收起参考解析" : "查看参考解析"), null))), null),
    (__dilSafe(() => (ans1), false)) ? __dil.jsx("box", { border: true, radius: "md", padding: 3 }, __dil.jsx("text", null, __dilConstants["4"])) : null
  );
}));`;

    const introCode = `DIL.render(__dil.jsx(()=>{const __dilConstants=DIL.useConstants();return __dil.jsx("text",null,__dilConstants["0"]);},{"key":"body:0"}));`;

    const conv: ConversationDocument = {
      id: "kvl-conv",
      title: "KVL 讲义",
      sourceUrl: "https://chatgpt.com/c/kvl-conv",
      source: "api-json",
      messages: [
        {
          id: "m-intro",
          role: "assistant",
          label: "assistant",
          order: 0,
          blocks: [{ type: "markdown", value: "第 26 讲将学习基尔霍夫电压定律。" }],
          interactive: {
            kind: "dil",
            code: introCode,
            constants: { "0": "第 26 讲将学习基尔霍夫电压定律。" }
          }
        },
        {
          id: "m-kvl",
          role: "assistant",
          label: "assistant",
          order: 1,
          blocks: [{ type: "markdown", value: "# 第 26 讲：基尔霍夫电压定律（KVL）" }],
          interactive: {
            kind: "dil",
            code: lectureCode,
            constants: {
              "0": "第 26 讲：基尔霍夫电压定律（KVL）",
              "1": "第一阶段课程进度",
              "2": "26 / 39",
              "3": "回路中各元件电压代数和为零。",
              "4": "参考解析：沿顺时针绕行得 -E + U1 + U2 = 0。"
            }
          }
        }
      ],
      assets: [],
      metadata: { capturedAt: "2026-12-12T00:00:00Z", messageCount: 2 }
    };

    const src = createSourceConversation(conv);

    // 单节点纯文本 DIL 消息应拆解为可编辑 markdown，而非 dil-widget
    const introBlocks = decomposeMessageToPageBlocks(src, src.document.messages[0]!, new Set());
    expect(introBlocks.map((b) => b.kind)).toEqual(["markdown"]);
    expect(introBlocks[0]?.kind === "markdown" && introBlocks[0].markdown).toBe("第 26 讲将学习基尔霍夫电压定律。");

    // 含初始 null 条件分支的整讲 DIL 消息应正常拆解，且按钮与隐藏解析框合并为同一个交互组件
    const blocks = decomposeMessageToPageBlocks(src, src.document.messages[1]!, new Set());
    expect(blocks.map((b) => b.kind)).toEqual(["markdown", "dil-widget", "table", "markdown", "formula", "dil-widget"]);
    expect(blocks[0]?.kind === "markdown" && blocks[0].markdown).toBe("# 第 26 讲：基尔霍夫电压定律（KVL）");
    expect(blocks[1]?.kind === "dil-widget" && blocks[1].title).toBe("26 / 39");
    expect(blocks[2]?.kind === "table" && blocks[2].headers).toEqual(["课程信息", "内容"]);
    expect(blocks[4]?.kind === "formula" && blocks[4].latex).toBe("\\sum U = 0");
    const toggleWidget = blocks[5];
    expect(toggleWidget?.kind).toBe("dil-widget");
    if (toggleWidget?.kind === "dil-widget") {
      expect(toggleWidget.title).toBe("查看参考解析");
      expect(toggleWidget.interactive.constants?.["4"]).toBe("参考解析：沿顺时针绕行得 -E + U1 + U2 = 0。");
      expect(toggleWidget.interactive.code).toContain("setAns1");
      expect(toggleWidget.interactive.code).toContain("__dil.Fragment");
    }
  });

  it("DIL 中的 AsyncImageGroup 自动拆解为保留 Bento 布局与 assetHash 的 image-gallery 块，并支持拆分为独立图片块与 MDX 导出", () => {
    const code = `
DIL.render(__dil.jsx(() => {
  return __dil.jsxs(__dil.Fragment, null,
    __dil.jsx("title", { size: "lg" }, "1. 从一根导线说起"),
    __dil.jsx(AsyncImageGroup, { __resolutionId: "res-gal", layout: "bento" })
  );
}));
`;
    const conv: ConversationDocument = {
      id: "gal-conv",
      title: "图集测试",
      sourceUrl: "https://chatgpt.com/c/gal-conv",
      source: "api-json",
      messages: [{
        id: "m-gal",
        role: "assistant",
        label: "ChatGPT",
        order: 0,
        blocks: [{ type: "markdown", value: "# 图集测试" }],
        interactive: {
          kind: "dil",
          code,
          appData: {
            opGenui: {
              componentResults: {
                "res-gal": {
                  state: {
                    layout: "bento",
                    images: [
                      { content_url: "assets/images/w1.png", title: "铜导线" },
                      { content_url: "assets/images/w2.png", title: "电路板 1" },
                      { content_url: "assets/images/w3.png", title: "电路板 2" }
                    ]
                  }
                }
              }
            }
          }
        }
      }],
      assets: [
        { id: "w1", kind: "image", mime: "image/png", localPath: "assets/images/w1.png", assetHash: "1".repeat(64), status: "downloaded" },
        { id: "w2", kind: "image", mime: "image/png", localPath: "assets/images/w2.png", assetHash: "2".repeat(64), status: "downloaded" },
        { id: "w3", kind: "image", mime: "image/png", localPath: "assets/images/w3.png", assetHash: "3".repeat(64), status: "downloaded" }
      ],
      metadata: { capturedAt: "2026-12-06T00:00:00Z", messageCount: 1 }
    };

    const src = createSourceConversation(conv);
    let project = createEmptyProject("图集项目");
    project = appendSectionsToProject(project, [src], { strategy: "assistant-per-page" }).project;
    const page = project.sections[0]!.pages[0]!;
    expect(page.blocks.map((b) => b.kind)).toEqual(["markdown", "image-gallery"]);
    const gallery = page.blocks[1]!;
    expect(gallery.kind === "image-gallery" && gallery.layout).toBe("bento");
    expect(gallery.kind === "image-gallery" && gallery.images).toHaveLength(3);
    expect(gallery.kind === "image-gallery" && gallery.images[0]?.assetHash).toBe("1".repeat(64));

    // 删除原素材后仍能收集全部 3 张图的 assetHash
    expect(collectAssetsForProject(project, {}).map((a) => a.assetHash).sort()).toEqual([
      "1".repeat(64),
      "2".repeat(64),
      "3".repeat(64)
    ]);

    // MDX 导出输出 <ImageGallery layout="bento" ... />
    const mdxBundle = createProjectExportBundle(project, { [src.id]: src }, "mdx-package", {
      ...DEFAULT_EXPORT_SETTINGS,
      splitMode: "single"
    });
    const mdxEntry = mdxBundle.files.find((f) => f.path.endsWith(".mdx"))!.content as string;
    expect(mdxEntry).toContain('<ImageGallery layout={"bento"}');

    // 支持一键拆分为 3 个独立 image 块
    const split = splitGalleryBlockToImagesInPage(project, page.id, gallery.id);
    expect(split.blocks).toHaveLength(3);
    expect(split.blocks.every((b) => b.kind === "image")).toBe(true);
  });

  it("支持 3 种快速建页策略：助手回复一页 / 一问一答一页 / 整会话合一页", () => {
    const src = createSourceConversation(makeConv("c1", "电路基础", "2026-12-01T00:00:00Z"));

    const byAssistant = buildSectionsFromSources([src], { strategy: "assistant-per-page" });
    expect(byAssistant).toHaveLength(1);
    expect(byAssistant[0]!.pages).toHaveLength(2);
    expect(byAssistant[0]!.pages[0]!.title).toBe("电路基础 - 概念");
    expect(byAssistant[0]!.pages[0]!.blocks.length).toBeGreaterThan(3);

    const byQa = buildSectionsFromSources([src], { strategy: "qa-pair-per-page" });
    expect(byQa[0]!.pages).toHaveLength(2);
    expect(byQa[0]!.pages[0]!.blocks[0]?.origin?.sourceRole).toBe("user");

    const whole = buildSectionsFromSources([src], { strategy: "whole-session-one-page" });
    expect(whole[0]!.pages).toHaveLength(1);
    expect(whole[0]!.pages[0]!.blocks.length).toBeGreaterThan(6);
  });

  it("支持逐块编辑、恢复原文、块拆合、跨会话拼装，且删除原素材后项目依然自包含可导出", () => {
    const srcA = createSourceConversation(makeConv("ca", "会话 A", "2026-12-01T00:00:00Z", "assets/images/ca.png"));
    const srcB = createSourceConversation(makeConv("cb", "会话 B", "2026-12-02T00:00:00Z"));
    const sources = { [srcA.id]: srcA, [srcB.id]: srcB };

    let project = createEmptyProject("技术整理项目");
    const sec1 = addSectionToProject(project, "第一组");
    project = renameSectionInProject(sec1.project, sec1.section.id, "分组 1：核心概念");

    const page1 = addPageToSection(project, sec1.section.id, "页面 01");
    project = page1.project;

    // 1. 插入手写块 + 拆解加入会话 A 与会话 B 的消息块
    const intro = addBlockToPage(project, page1.page.id, {
      kind: "markdown",
      markdown: "第一段导语\n\n第二段导语"
    });
    project = intro.project;
    const splitRes = splitMarkdownBlockInPage(project, page1.page.id, intro.block.id);
    project = splitRes.project;
    expect(splitRes.blocks).toHaveLength(2);

    const mergedBack = mergeBlockWithPreviousInPage(project, page1.page.id, splitRes.blocks[1]!.id);
    project = mergedBack.project;
    expect(project.sections[0]!.pages[0]!.blocks).toHaveLength(1);

    const addedA = addMessageBlocksToPage(project, page1.page.id, srcA, "a1");
    project = addedA.project;
    const addedB = addMessageBlocksToPage(project, page1.page.id, srcB, "a2");
    project = addedB.project;

    // 2. 单独改写其中一块（如 "核心段落"）并软隐藏 "废话段落"
    const coreBlock = addedA.blocks.find((b) => b.kind === "markdown" && b.markdown.includes("核心段落"))!;
    const fluffBlock = addedA.blocks.find((b) => b.kind === "markdown" && b.markdown.includes("废话段落"))!;

    project = updatePageBlockInProject(project, page1.page.id, coreBlock.id, (b) =>
      b.kind === "markdown"
        ? { ...b, markdown: "精修后的核心段落", origin: b.origin ? { ...b.origin, isModified: true } : undefined }
        : b
    );
    project = toggleBlockIncludedInProject(project, page1.page.id, fluffBlock.id);

    // 3. 验证「恢复原文」能精准还原单块
    const modifiedBlock = project.sections[0]!.pages[0]!.blocks.find((b) => b.id === coreBlock.id)!;
    const restored = restoreBlockFromSource(modifiedBlock, sources);
    expect(restored?.kind === "markdown" && restored.markdown).toBe("核心段落");
    expect(restored?.origin?.isModified).toBe(false);

    // 4. 即使删除素材库全部原会话（传入空 sources {}），项目仍完整物化且保留 assetHash！
    const matWithoutSources = materializePageDocument(project.sections[0]!.pages[0]!, project.sections[0], {});
    const allMd = matWithoutSources.messages.flatMap((m) => m.blocks).map((b) => ("value" in b ? b.value : "")).join("\n");
    expect(allMd).toContain("精修后的核心段落");
    expect(allMd).not.toContain("废话段落");
    expect(collectAssetsForProject(project, {}).some((a) => a.assetHash === "a".repeat(64))).toBe(true);

    // 5. 页面重排、合并与分组操作
    project = reorderBlockInPage(project, page1.page.id, 1, 0);
    const page2 = addPageToSection(project, sec1.section.id, "临时补充");
    project = renamePageInProject(page2.project, page2.page.id, "补充页");
    project = addBlockToPage(project, page2.page.id, { kind: "markdown", markdown: "补充内容" }).project;
    project = mergePageIntoPrevious(project, page2.page.id).project;
    expect(project.sections[0]!.pages).toHaveLength(1);

    const sec2 = addSectionToProject(project, "分组 2");
    project = movePageInProject(sec2.project, page1.page.id, sec2.section.id, 0);
    project = deleteSectionFromProject(project, sec2.section.id, { preservePages: true });
    expect(project.sections).toHaveLength(1);
    expect(countProjectStats(project).referencedSources).toBe(2);
    expect(countProjectStats(project).hiddenBlocks).toBe(1);
  });

  it("支持按页 (per-page)、按分组 (per-section)、单文件 (single) 与无损项目源包导出和导入", () => {
    const srcA = createSourceConversation(makeConv("ca", "基础概念", "2026-12-01T00:00:00Z", "assets/images/ca.png"));
    const srcB = createSourceConversation(makeConv("cb", "实战演练", "2026-12-02T00:00:00Z"));
    const sources = { [srcA.id]: srcA, [srcB.id]: srcB };

    let project = createEmptyProject("通用技术笔记");
    project = appendSectionsToProject(project, [srcA, srcB], { strategy: "assistant-per-page" }).project;

    // 1. per-page HTML
    const perPageHtml = createProjectExportBundle(project, sources, "html-package", {
      ...DEFAULT_EXPORT_SETTINGS,
      splitMode: "per-page"
    });
    const paths = perPageHtml.files.map((f) => f.path);
    expect(paths).toContain("index.html");
    expect(paths.some((p) => p.startsWith("01-基础概念/") && p.endsWith(".html"))).toBe(true);
    expect(paths.some((p) => p.startsWith("02-实战演练/") && p.endsWith(".html"))).toBe(true);
    expect(paths).toContain("assets/images/ca.png");

    // 2. per-section Markdown-package
    const perSectionMd = createProjectExportBundle(project, sources, "markdown-package", {
      ...DEFAULT_EXPORT_SETTINGS,
      splitMode: "per-section"
    });
    const secFiles = perSectionMd.files.filter((f) => f.path.startsWith("sections/") && f.path.endsWith(".md"));
    expect(secFiles).toHaveLength(2);
    expect(secFiles[0]!.content as string).toContain("../assets/images/ca.png");

    // 3. single Markdown
    const singleMd = createProjectExportBundle(project, sources, "markdown", {
      ...DEFAULT_EXPORT_SETTINGS,
      splitMode: "single"
    });
    expect(singleMd.files).toHaveLength(1);
    expect(singleMd.files[0]!.content as string).toContain("基础概念 - 概念");

    // 4. Pure sources pack & Project lossless source pack roundtrip
    const pureZip = packBundleBytes(createSourcesOnlyBundle([srcA, srcB], "素材包"));
    const importedPure = parseAnyZipToStudioImport(pureZip);
    expect(importedPure.kind).toBe("sources");
    expect(importedPure.sources).toHaveLength(2);

    let singleRefProject = createEmptyProject("仅关联 A 的项目");
    singleRefProject = appendSectionsToProject(singleRefProject, [srcA], { strategy: "assistant-per-page" }).project;
    expect(Array.from(getReferencedSourceIds(singleRefProject))).toEqual(["ca"]);

    const logoHash = "d".repeat(64);
    const logoBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    singleRefProject.logo = {
      assetHash: logoHash,
      mime: "image/png",
      dataUrl: "data:image/png;base64," + btoa(String.fromCharCode(...logoBytes))
    };
    const projZip = packBundleBytes(createProjectSourceBundle(singleRefProject, {}));
    const rawFiles = unzipSync(projZip);
    expect(rawFiles[`assets/images/project-logo-${logoHash}.png`]).toEqual(logoBytes);
    expect(rawFiles["sources/ca.json"]).toBeUndefined();
    expect(rawFiles["sources/cb.json"]).toBeUndefined();
    expect(strFromU8(rawFiles["workspace.json"]!)).toContain('"schemaVersion": 3');

    const importedProj = parseAnyZipToStudioImport(projZip);
    expect(importedProj.kind).toBe("project");
    if (importedProj.kind === "project") {
      expect(importedProj.project.schemaVersion).toBe(3);
      expect(importedProj.project.title).toBe("仅关联 A 的项目");
      expect(importedProj.project.logo).toEqual({ assetHash: logoHash, mime: "image/png" });
      expect(importedProj.logoAsset?.content).toEqual(logoBytes);
      expect(importedProj.sources).toHaveLength(0);
      expect(importedProj.project.assets).toEqual(expect.arrayContaining([
        expect.objectContaining({ localPath: "assets/images/ca.png", content: expect.any(Uint8Array) })
      ]));
    }
  });
});
