// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { createConversationDocument } from "../src/core/document";
import { localizeDocumentImages, type AssetProgress } from "../src/core/assets";
import { createHtmlBundle, createMdxBundle } from "../src/core/bundle";
import { DilRenderer } from "../src/core/dil-runtime";
import { DIL_CONTENT_CSS, DIL_RUNTIME_CSS } from "../src/core/dil-styles";
import { exportDocumentSelected, packBundleToZipBytes } from "../src/core/export";
import { decomposeDilToAtomicBlocks, splitDilToIdiomaticMdx, splitDilToMarkdown } from "../src/core/mdx-splitter";
import { parseConversationPayload } from "../src/core/parser";
import { ConversationPreview } from "../src/runtime/ConversationPreview";
import { ContentDocumentView } from "../src/runtime/ContentDocumentView";
import type { InteractiveData } from "../src/core/contracts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const sampleDil: InteractiveData = {
  kind: "dil",
  constants: {
    "0": "交互实验：电荷量与电流",
    "1": "切换开关",
    "2": "已闭合",
    "3": "已断开",
    "4": "0 0 120 40"
  },
  requiredComponents: ["Link", "FileCite"],
  appData: {
    opGenui: {
      componentResults: {
        "file-1": {
          componentName: "FileCite",
          state: { file_name: "物理九年级.pdf", file_action_payload: { page_range_start: 44, page_range_end: 45 } }
        },
        "link-1": {
          componentName: "Link",
          state: { url: "https://example.com/circuit", title: "电路参考资料" }
        }
      }
    }
  },
  fallbackMarkdown: "# 交互实验\n\n静态回退文本",
  code: `
DIL.render(__dil.jsx(() => {
  const c = DIL.useConstants();
  const [q, setQ] = DIL.useState(4, { key: "q" });
  const [closed, setClosed] = DIL.useState(false, { key: "closed" });
  const [choice, setChoice] = DIL.useState("", { key: "choice" });
  return __dil.jsx("card", { gap: 3 },
    __dil.jsx("title", { size: "lg" }, c["0"]),
    __dil.jsx("svg", { viewBox: c["4"], width: "100%" },
      __dil.jsx("circle", { cx: 20, cy: 20, r: 8, fill: closed ? "#15803d" : "#94a3b8" }),
      __dil.jsx("text", { x: 60, y: 24, textAnchor: "middle" }, "Q=" + q)
    ),
    __dil.jsx("slider", { min: 0, max: 10, step: 1, value: q, onChange: setQ }),
    __dil.jsx("button", { onClick: () => setClosed((v) => !v) }, c["1"] + "：" + (closed ? c["2"] : c["3"])),
    __dil.jsx("radio-group", { value: choice, onChange: setChoice },
      __dil.jsx("radio", { value: "0" }, "正确选项"),
      __dil.jsx("radio", { value: "1" }, "干扰选项")
    ),
    choice !== "" ? __dil.jsx("text", { color: choice === "0" ? "success" : "danger" }, choice === "0" ? "回答正确" : "回答错误") : null,
    __dil.jsx(FileCite, { __resolutionId: "file-1" }),
    __dil.jsx(Link, { __resolutionId: "link-1" })
  );
}));
`
};

describe("交互式 DIL 运行时与 HTML / MDX 导出", () => {
  it("共享正文入口直接渲染内容块，保留 DIL 交互和回退", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(<ContentDocumentView blocks={[
          { type: "markdown", value: "## 电流" },
          { type: "table", headers: ["物理量"], rows: [["电荷量"]] },
          { type: "dil", interactive: sampleDil },
          { type: "dil", interactive: { kind: "dil", fallbackMarkdown: "备用正文" } }
        ]} />);
      });
      expect(container.querySelector("h2")?.textContent).toBe("电流");
      expect(container.querySelector('th[scope="col"]')?.textContent).toBe("物理量");
      expect(container.querySelector(".dil-fallback-md")?.textContent).toBe("备用正文");

      const button = Array.from(container.querySelectorAll("button"))
        .find((element) => element.textContent?.includes("已断开"));
      expect(button).toBeDefined();
      await act(async () => button?.click());
      expect(button?.textContent).toContain("已闭合");
    } finally {
      await act(async () => root.unmount());
    }
  });

  it("内嵌 DIL 继承宿主 color-scheme，独立导出保留系统默认值", () => {
    expect(DIL_CONTENT_CSS).toContain("@supports (color: light-dark(white, black))");
    expect(DIL_CONTENT_CSS).toContain("--dil-text: light-dark(#0d0d0d, #ededed);");
    expect(DIL_CONTENT_CSS).toContain("--dil-tok-key: light-dark(#9a6700, #e5b567);");
    expect(DIL_CONTENT_CSS).not.toContain("color-scheme: light dark;");
    expect(DIL_RUNTIME_CSS).toContain("color-scheme: light dark;");
    expect(DIL_RUNTIME_CSS).toContain("@media (prefers-color-scheme: dark)");
  });

  it("DilRenderer 完整支持 slider、button、radio-group、SVG 与扩展组件交互", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<DilRenderer interactive={sampleDil} fallbackMarkdown={sampleDil.fallbackMarkdown} />);
    });

    expect(container.textContent).toContain("交互实验：电荷量与电流");
    expect(container.textContent).toContain("Q=4");
    expect(container.textContent).toContain("切换开关：已断开");
    expect(container.textContent).toContain("物理九年级.pdf P.44-45");
    expect(container.querySelector("a.dil-link-pill")?.getAttribute("href")).toBe("https://example.com/circuit");
    // SVG <text> must remain an SVG text element
    expect(container.querySelector("svg text")?.textContent).toBe("Q=4");

    // Click button to toggle switch
    const switchBtn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("切换开关"))!;
    await act(async () => {
      switchBtn.click();
    });
    expect(switchBtn.textContent).toContain("已闭合");
    expect(container.querySelector("svg circle")?.getAttribute("fill")).toBe("#15803d");

    // Select radio option
    const radioInput = container.querySelector('input[type="radio"][value="0"]') as HTMLInputElement;
    await act(async () => {
      radioInput.click();
    });
    expect(container.textContent).toContain("回答正确");

    // Change slider value
    const slider = container.querySelector('input[type="range"]') as HTMLInputElement;
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      valueSetter.call(slider, "9");
      slider.dispatchEvent(new Event("input", { bubbles: true }));
      slider.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.querySelector("svg text")?.textContent).toBe("Q=9");

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("DIL 代码损坏时自动回退到 fallbackMarkdown", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<DilRenderer interactive={{ kind: "dil", code: "throw new Error('boom')" }} fallbackMarkdown="# 静态保底" />);
    });

    expect(container.textContent).toContain("# 静态保底");

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("含 DIL 消息导出 html 时默认生成离线交互式 HTML 并自适应浅深色主题", () => {
    const doc = createConversationDocument("https://chatgpt.com/c/demo", "物理实验", {
      source: "api-json",
      messages: [
        { id: "a1", role: "assistant", label: "assistant", order: 0, blocks: [{ type: "markdown", value: sampleDil.fallbackMarkdown! }], interactive: sampleDil }
      ]
    });

    const interactiveHtml = exportDocumentSelected(doc, ["a1"], "html");
    expect(interactiveHtml.ok).toBe(true);
    if (interactiveHtml.ok) {
      expect(interactiveHtml.content).toContain('id="refolio-data"');
      expect(interactiveHtml.content).toContain('<div id="app"></div>');
      expect(interactiveHtml.content).toContain("__REFOLIO_DATA__");
      expect(interactiveHtml.content).toContain("prefers-color-scheme: dark");
      expect(interactiveHtml.content).toContain("<noscript>");
    }

    const unsupported = exportDocumentSelected(doc, ["a1"], "html-static");
    expect(unsupported).toEqual({ ok: false, errorCode: "UNSUPPORTED_FORMAT" });
  });

  it("含 DIL 消息导出 mdx-package 时拆分为原生 Markdown、静态 SVG 与局部 InteractiveWidget", () => {
    const multiChildDil: InteractiveData = {
      kind: "dil",
      constants: { "0": "第 03 讲", "1": "这是正文段落。", "2": "铜导线示意图", "3": "互动实验", "4": "切换" },
      code: `function __dilSafe(evaluate,failureValue){try{return evaluate()}catch{return failureValue}}
DIL.render(__dil.jsx(()=>{
  const __dilConstants = DIL.useConstants();
  const [on, setOn] = DIL.useState(false);
  return __dil.jsx(__dil.Fragment,null,
    __dil.jsx("title",{"size":"xl"},__dilConstants["0"]),
    __dil.jsx("text",null,__dilConstants["1"]),
    __dil.jsx("table",null,
      __dil.jsx("table-row",null,__dil.jsx("table-cell",{"header":true},"材料"),__dil.jsx("table-cell",{"header":true},"性质")),
      __dil.jsx("table-row",null,__dil.jsx("table-cell",null,"铜"),__dil.jsx("table-cell",null,"导体"))
    ),
    __dil.jsx("card",{"gap":2},
      __dil.jsx("svg",{"viewBox":"0 0 100 40"},__dil.jsx("rect",{"x":0,"y":0,"width":50,"height":20,"strokeWidth":2})),
      __dil.jsx("caption",null,__dilConstants["2"])
    ),
    __dil.jsx("card",{"gap":3},
      __dil.jsx("title",{"size":"lg"},__dilConstants["3"]),
      __dil.jsx("button",{"onClick":()=>setOn(v=>!v)},__dilConstants["4"])
    )
  );
}));`
    };
    const doc = createConversationDocument("https://chatgpt.com/c/demo", "物理实验", {
      source: "api-json",
      messages: [
        { id: "u1", role: "user", label: "user", order: 0, blocks: [{ type: "text", value: "继续下一讲" }] },
        { id: "a1", role: "assistant", label: "assistant", order: 1, blocks: [{ type: "markdown", value: "# 保底" }], interactive: multiChildDil }
      ]
    });

    const mdxPkg = exportDocumentSelected(doc, ["u1", "a1"], "mdx-package");
    expect(mdxPkg.ok).toBe(true);
    if (mdxPkg.ok) {
      const files = unzipSync(Uint8Array.from(atob(mdxPkg.content), (ch) => ch.charCodeAt(0)));
      const mdx = strFromU8(files["conversation.mdx"]);
      // Native Markdown for user text, heading, paragraph, table, and static SVG diagram!
      expect(mdx).toContain("继续下一讲");
      expect(mdx).not.toContain("<TextBlock");
      expect(mdx).toContain('from "./runtime/components.js"');
      expect(mdx).toContain('import widget1 from "./assets/widgets/a1-widget-1.js"');
      expect(mdx).toContain("# 第 03 讲");
      expect(mdx).toContain("这是正文段落。");
      expect(mdx).toContain("| 材料 | 性质 |");
      expect(mdx).toContain("| 铜 | 导体 |");
      expect(mdx).toContain("![铜导线示意图](./assets/svg/a1-diagram-1.svg)");
      expect(strFromU8(files["assets/svg/a1-diagram-1.svg"])).toContain("stroke-width=\"2\"");
      // Only the truly interactive card becomes an <InteractiveWidget /> with static JS import!
      expect(mdx).toContain("<InteractiveWidget");
      expect(mdx).toContain("data={widget1}");
      expect(mdx).not.toContain("<InteractiveDil");
      expect(files["runtime/components.js"]).toBeDefined();
      const widgetJs = strFromU8(files["assets/widgets/a1-widget-1.js"]);
      expect(widgetJs.startsWith("export default ")).toBe(true);
      const widgetJson = JSON.parse(widgetJs.replace(/^export default /, "").replace(/;\s*$/, ""));
      expect(widgetJson.code).toContain("DIL.render");
      expect(widgetJson.code).not.toContain("这是正文段落");
    }

    // Obsidian-native Markdown 资源包 must emit zero JSX / imports and preserve all content + SVG!
    const mdPkg = exportDocumentSelected(doc, ["u1", "a1"], "markdown-package");
    expect(mdPkg.ok).toBe(true);
    if (mdPkg.ok) {
      const files = unzipSync(Uint8Array.from(atob(mdPkg.content), (ch) => ch.charCodeAt(0)));
      const md = strFromU8(files["conversation.md"]);
      expect(md).toContain("> **你：** 继续下一讲");
      expect(md).toContain("# 第 03 讲");
      expect(md).toContain("| 材料 | 性质 |");
      expect(md).toContain("![铜导线示意图](./assets/svg/a1-diagram-1.svg)");
      expect(md).toContain("> [!note] 互动实验");
      expect(md).not.toContain("<InteractiveWidget");
      expect(md).not.toContain("import ");
      expect(files["assets/svg/a1-diagram-1.svg"]).toBeDefined();
    }
  });

  it("非 SVG 可视化卡片（如柱状图）在 MDX 中保留为组件渲染、在 Markdown 资源包中转为表格，且单 SVG box 正常提取", () => {
    const chartDil: InteractiveData = {
      kind: "dil",
      constants: { "0": "常见金属的电导率对比", "1": "单位：10⁶ S/m", "2": "补充参考数据", "3": "三类材料谱图" },
      code: `function __dilSafe(evaluate,failureValue){try{return evaluate()}catch{return failureValue}}
DIL.render(__dil.jsx(()=>{
  const __dilConstants = DIL.useConstants();
  return __dil.jsx(__dil.Fragment,null,
    __dil.jsx("card",{"gap":3},
      __dil.jsx("title",null,__dilConstants["0"]),
      __dil.jsx("caption",null,__dilConstants["1"]),
      __dilSafe(()=>([{n:"银",v:63},{n:"铜",v:59.6}].map((item)=>
        __dil.jsx("row",{"align":"center","gap":2},
          __dil.jsx("text",{"weight":item.n==="铜"?"medium":"normal","width":"25px","size":"sm"},item.n),
          __dil.jsx("box",{"flex":1},
            __dil.jsx("box",{"height":"23px","radius":"sm","background":"surface-tertiary","clip":true},
              __dil.jsx("box",{"height":"23px","radius":"sm","width":\`\${item.v/63*100}%\`,"background":item.n==="铜"?"#bf8b50":"#879bb1"})
            )
          ),
          __dil.jsx("text",{"width":"40px","textAlign":"end","tabularNums":true,"size":"sm"},item.v.toFixed(1))
        )
      )),[]),
      __dil.jsx("caption",null,__dilConstants["2"])
    ),
    __dil.jsx("box",{"border":true,"radius":"lg","padding":3,"gap":2},
      __dil.jsx("svg",{"viewBox":"0 0 200 60"},__dil.jsx("rect",{"x":0,"y":0,"width":200,"height":20})),
      __dil.jsx("caption",null,__dilConstants["3"])
    )
  );
}));`
    };
    const doc = createConversationDocument("https://chatgpt.com/c/demo", "柱状图测试", {
      source: "api-json",
      messages: [
        { id: "c1", role: "assistant", label: "assistant", order: 0, blocks: [{ type: "markdown", value: "# 保底" }], interactive: chartDil }
      ]
    });

    const mdxPkg = exportDocumentSelected(doc, ["c1"], "mdx-package");
    expect(mdxPkg.ok).toBe(true);
    if (mdxPkg.ok) {
      const files = unzipSync(Uint8Array.from(atob(mdxPkg.content), (ch) => ch.charCodeAt(0)));
      const mdx = strFromU8(files["conversation.mdx"]);
      // Bar chart preserved as faithful visual widget, NOT flattened into blockquote!
      expect(mdx).toContain('title={"常见金属的电导率对比"}');
      expect(mdx).toContain("data={widget1}");
      expect(mdx).not.toContain("> 银");
      // Single-SVG <box border> extracted cleanly as standalone SVG!
      expect(mdx).toContain("![三类材料谱图](./assets/svg/c1-diagram-1.svg)");
      expect(files["assets/svg/c1-diagram-1.svg"]).toBeDefined();
    }

    const mdPkg = exportDocumentSelected(doc, ["c1"], "markdown-package");
    expect(mdPkg.ok).toBe(true);
    if (mdPkg.ok) {
      const files = unzipSync(Uint8Array.from(atob(mdPkg.content), (ch) => ch.charCodeAt(0)));
      const md = strFromU8(files["conversation.md"]);
      expect(md).toContain("### 常见金属的电导率对比");
      expect(md).toContain("| 项目 | 数值 |");
      expect(md).toContain("| **铜** | 59.6 |");
      expect(md).toContain("![三类材料谱图](./assets/svg/c1-diagram-1.svg)");
    }
  });

  it("AsyncImageGroup 还原 Bento 拼图并支持点击灯箱，AsyncImage 按比例裁剪且不输出杂乱来源标题", async () => {
    const img = (n: number) => ({
      content_url: `https://example.com/img-${n}.jpg`,
      title: `Long noisy website title ${n}`,
      url: `https://source.example.com/${n}`
    });
    const imageDil: InteractiveData = {
      kind: "dil",
      requiredComponents: ["AsyncImage", "AsyncImageGroup"],
      appData: {
        opGenui: {
          componentResults: {
            "group-1": {
              componentName: "AsyncImageGroup",
              state: { layout: "bento", images: [img(1), img(2), img(3), img(4), img(5), img(6)] }
            },
            "single-1": {
              componentName: "AsyncImage",
              state: { frame_aspect_ratio: "1:1", images: [img(7)] }
            }
          }
        }
      },
      code: `
DIL.render(__dil.jsx(() => __dil.jsx(__dil.Fragment, null,
  __dil.jsx(AsyncImageGroup, { __resolutionId: "group-1" }),
  __dil.jsx(AsyncImage, { aspectRatio: "1:1", __resolutionId: "single-1" })
)));
`
    };

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<DilRenderer interactive={imageDil} />);
    });

    // Bento shows 3 tiles + count badge 6, and does NOT dump long website titles into page text
    expect(container.querySelectorAll(".dil-bento-grid .dil-bento-tile")).toHaveLength(3);
    expect(container.querySelector(".dil-bento-count")?.textContent).toContain("6");
    expect(container.textContent).not.toContain("Long noisy website title");
    expect((container.querySelector(".dil-async-image") as HTMLElement)?.style.aspectRatio).toBe("1 / 1");

    // Clicking hero tile opens lightbox with all 6 thumbnails
    await act(async () => {
      (container.querySelector(".dil-bento-hero") as HTMLButtonElement).click();
    });
    expect(container.querySelector(".dil-lightbox")).not.toBeNull();
    expect(container.querySelectorAll(".dil-lightbox-thumb")).toHaveLength(6);

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("优先下载原始大图并回退备用地址，打包 HTML 资源包与 MDX 资源包均包含本地图片", async () => {
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const progressEvents: AssetProgress[] = [];
    const requestedUrls: string[] = [];

    const mockFetch = async (url: string) => {
      requestedUrls.push(url);
      if (url === "https://images.openai.com/original-1.png") {
        return {
          ok: true,
          status: 200,
          headers: { get: () => "image/png" },
          arrayBuffer: async () => pngBytes.buffer.slice(0)
        } as unknown as Response;
      }
      if (url === "https://images.openai.com/broken-2.png") {
        return { ok: false, status: 404, headers: { get: () => "text/plain" }, arrayBuffer: async () => new ArrayBuffer(0) } as unknown as Response;
      }
      if (url === "https://cdn.example.com/fallback-2.jpg") {
        return {
          ok: true,
          status: 200,
          headers: { get: () => "image/jpeg" },
          arrayBuffer: async () => new Uint8Array([255, 216, 255]).buffer
        } as unknown as Response;
      }
      return { ok: false, status: 500, headers: { get: () => "text/plain" }, arrayBuffer: async () => new ArrayBuffer(0) } as unknown as Response;
    };

    const dilWithImages: InteractiveData = {
      kind: "dil",
      code: 'DIL.render(__dil.jsx(() => __dil.jsx("text", null, "ok")))',
      appData: {
        opGenui: {
          componentResults: {
            "g1": {
              componentName: "AsyncImageGroup",
              state: {
                layout: "bento",
                images: [
                  { content_url: "https://images.openai.com/original-1.png", thumbnail_url: "https://images.openai.com/thumb-1.jpg", title: "图1" },
                  { content_url: "https://images.openai.com/broken-2.png", original_content_url: "https://cdn.example.com/fallback-2.jpg", title: "图2" }
                ]
              }
            }
          }
        }
      }
    };

    const doc = createConversationDocument("https://chatgpt.com/c/demo", "图片本地化测试", {
      source: "api-json",
      messages: [
        { id: "m1", role: "assistant", label: "assistant", order: 0, blocks: [{ type: "markdown", value: "说明" }], interactive: dilWithImages }
      ]
    });

    const localized = await localizeDocumentImages(doc, {
      fetchImpl: mockFetch,
      onProgress: (p) => progressEvents.push(p)
    });

    expect(requestedUrls).toContain("https://images.openai.com/original-1.png");
    expect(requestedUrls).toContain("https://images.openai.com/broken-2.png");
    expect(requestedUrls).toContain("https://cdn.example.com/fallback-2.jpg");
    expect(progressEvents[progressEvents.length - 1]).toEqual({ stage: "downloading", completed: 2, total: 2, failed: 0 });

    const htmlZip = unzipSync(packBundleToZipBytes(createHtmlBundle(localized, ["m1"])));
    expect(Object.keys(htmlZip)).toEqual(expect.arrayContaining([
      "index.html",
      "data.js",
      "runtime.js",
      "manifest.json",
      expect.stringMatching(/^assets\/images\/img-.*\.png$/),
      expect.stringMatching(/^assets\/images\/img-.*\.jpg$/)
    ]));
    expect(strFromU8(htmlZip["index.html"])).toContain('<script src="./data.js"></script>');
    expect(strFromU8(htmlZip["data.js"])).toContain("assets/images/img-");
    const dataJson = JSON.parse(strFromU8(htmlZip["data.js"]).replace(/^window\.__REFOLIO_DATA__\s*=\s*/, "").replace(/;\s*$/, ""));
    const localizedImages = dataJson.messages[0].interactive.appData.opGenui.componentResults.g1.state.images;
    expect(localizedImages[0].content_url).toMatch(/^assets\/images\/img-.*\.png$/);
    expect(localizedImages[1].content_url).toMatch(/^assets\/images\/img-.*\.jpg$/);

    const mdxZip = unzipSync(packBundleToZipBytes(createMdxBundle(localized, ["m1"])));
    expect(Object.keys(mdxZip)).toEqual(expect.arrayContaining([
      "conversation.mdx",
      "runtime/components.js",
      "assets/widgets/m1.js",
      expect.stringMatching(/^assets\/images\/img-.*\.png$/),
      expect.stringMatching(/^assets\/images\/img-.*\.jpg$/)
    ]));
    expect(strFromU8(mdxZip["assets/widgets/m1.js"])).toContain("assets/images/img-");
  });

  it("亮色模式适配局部 theme=dark 卡片、surface 浅灰背景、分割线色值、GitHub/双向箭头图标、Link 子文本、Cite 引用与 clientDefinedWidgets 代码块", async () => {
    // 1. Verify CSS tokens fix light-mode surface contrast, dark sub-theme, divider stretch, and table header weight
    expect(DIL_RUNTIME_CSS).toContain("--dil-surface: #f3f3f3;");
    expect(DIL_RUNTIME_CSS).toContain("--dil-card-bg: #ffffff;");
    expect(DIL_RUNTIME_CSS).toContain('.dil-root [data-theme="dark"]');
    expect(DIL_RUNTIME_CSS).toContain("width: 100%; align-self: stretch;");

    // 2. Verify parser resolves clientDefinedWidgets via metadata.content_references[refIndex]
    const parsed = parseConversationPayload({
      title: "了解代码图谱记忆",
      current_node: "a1",
      mapping: {
        a1: {
          id: "a1",
          parent: null,
          children: [],
          message: {
            id: "msg-dil-1",
            author: { role: "assistant" },
            content: { content_type: "text", parts: [""] },
            metadata: {
              content_references: [
                {
                  type: "client_defined_widget",
                  category: "code_block",
                  data: {
                    widget_type: "code_block",
                    language: "json",
                    content: '{\n  "type": "architecture_decision"\n}'
                  },
                  matched_text: '```json\n{\n  "type": "architecture_decision"\n}\n```'
                }
              ],
              model_dil_v2: {
                fallbackMarkdown: "# 了解代码图谱记忆",
                requiredComponents: ["Link", "Cite", "MemoryCite"],
                clientDefinedWidgets: {
                  "cdw-inv-1": { status: "resolved", refIndex: 0 }
                },
                constants: {
                  "0": "cdw-inv-1"
                },
                appData: {
                  opGenui: {
                    componentResults: {
                      "link-gh": {
                        componentName: "Link",
                        state: {
                          url: "https://github.com/colbymchenry/codegraph",
                          title: "github.com",
                          domain: "github.com"
                        }
                      },
                      "cite-multi": {
                        componentName: "Cite",
                        state: {
                          items: [
                            { url: "https://github.com/nxpatterns/gitnexus", source_label: "GitHub", title: "GitNexus Repo" },
                            { url: "https://github.com/nxpatterns/gitnexus/blob/main/README.md", source_label: "GitHub", title: "GitNexus README" }
                          ]
                        }
                      },
                      "mem-1": {
                        componentName: "MemoryCite",
                        state: {}
                      }
                    }
                  }
                },
                code: `function __dilSafe(evaluate,failureValue){try{return evaluate()}catch{return failureValue}}
DIL.render(__dil.jsx(()=>{
  const __dilConstants = DIL.useConstants();
  return __dil.jsx(__dil.Fragment,null,
    __dil.jsx("box",{"background":"surface","radius":"md","padding":3,"align":"center"},
      __dil.jsx("text",null,"开发者")
    ),
    __dil.jsx("icon",{"name":"arrow-down-up","color":"secondary","size":"lg"}),
    __dil.jsx("box",{"background":"#6478be","theme":"dark","radius":"md","padding":3,"align":"center"},
      __dil.jsx("text",null,__dil.jsx("bold",null,"Skills")),
      __dil.jsx("divider",{"color":"#ffffff44"}),
      __dil.jsx("text",{"size":"sm"},"开发工作流")
    ),
    __dil.jsx("box",{"height":8,"radius":"sm","background":"surface"}),
    __dil.jsx("row",{"align":"start"},
      __dil.jsx("icon",{"name":"github","size":"3xl"}),
      __dil.jsx("box",{"flex":1,"gap":1},
        __dil.jsx("text",null,__dil.jsx("bold",null,__dil.jsx(Link,{"url":"https://github.com/colbymchenry/codegraph","__resolutionId":"link-gh"},"colbymchenry/codegraph"))),
        __dil.jsx("text",null,"说明文本",__dil.jsx(Cite,{"__resolutionId":"cite-multi"}),__dil.jsx(MemoryCite,{"__resolutionId":"mem-1"}))
      )
    ),
    __dil.jsx("__chatgptClientDefinedWidget",{"key":"cdw:0","invocationId":__dilConstants["0"]}),
    __dil.jsx("col",{"gap":3},
      __dil.jsx("pressable",{"inline":true,"onClick":()=>GenUI.issueNewTurn("test")},
        __dil.jsx("text",{"inline":true,"underline":"dotted"},"继续追问")
      )
    )
  );
}));`
              }
            }
          }
        }
      }
    });

    expect(parsed.messages).toHaveLength(1);
    const interactive = parsed.messages[0].interactive!;
    expect(interactive.clientDefinedWidgets?.["cdw-inv-1"]?.language).toBe("json");
    expect(interactive.clientDefinedWidgets?.["cdw-inv-1"]?.content).toContain("architecture_decision");

    // 3. Verify DilRenderer renders all adapted components cleanly
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<DilRenderer interactive={interactive} />);
    });

    // Dark-themed colored box sets data-theme="dark" and applies custom divider color
    const darkBox = container.querySelector('.dil-box[data-theme="dark"]') as HTMLElement;
    expect(darkBox).not.toBeNull();
    expect(darkBox.textContent).toContain("Skills");
    const coloredDivider = darkBox.querySelector("hr.dil-divider") as HTMLElement;
    expect(coloredDivider).not.toBeNull();
    expect(coloredDivider.style.borderTopColor).toBeTruthy();

    // Numeric height on box is preserved as px
    const barBoxes = Array.from(container.querySelectorAll(".dil-box")) as HTMLElement[];
    expect(barBoxes.some((el) => el.style.height === "8px")).toBe(true);

    // arrow-down-up renders ↓↑ (not •) and github icon renders SVG at 28px
    expect(container.textContent).toContain("↓↑");
    const ghSvg = container.querySelector(".dil-icon-svg svg");
    expect(ghSvg?.getAttribute("width")).toBe("28px");

    // Link prefers children label ("colbymchenry/codegraph") over state.title ("github.com")
    const inlineLink = container.querySelector("a.dil-inline-link") as HTMLAnchorElement;
    expect(inlineLink).not.toBeNull();
    expect(inlineLink.href).toBe("https://github.com/colbymchenry/codegraph");
    expect(inlineLink.textContent).toContain("colbymchenry/codegraph");
    expect(inlineLink.textContent).not.toContain("github.com");

    // Cite renders "GitHub +1" pill and MemoryCite with empty state renders nothing
    const citePill = container.querySelector("a.dil-cite-pill") as HTMLAnchorElement;
    expect(citePill).not.toBeNull();
    expect(citePill.textContent).toBe("GitHub +1");
    expect(citePill.href).toBe("https://github.com/nxpatterns/gitnexus");
    expect(container.textContent).not.toContain("MemoryCite");

    // Client-defined code block widget renders JSON header, syntax highlight tokens & code content
    const codeWidget = container.querySelector(".dil-code-widget");
    expect(codeWidget).not.toBeNull();
    expect(codeWidget?.querySelector(".dil-code-widget-lang")?.textContent).toContain("JSON");
    expect(codeWidget?.querySelector("pre code")?.textContent).toContain('"type": "architecture_decision"');
    expect(codeWidget?.querySelector(".dil-tok-key")?.textContent).toBe('"type"');
    expect(codeWidget?.querySelector(".dil-tok-string")?.textContent).toBe('"architecture_decision"');

    // Inline pressable + dotted underline text renders as a native inline button without throwing on click
    const pressable = container.querySelector("button.dil-pressable.is-inline") as HTMLButtonElement;
    expect(pressable).not.toBeNull();
    await act(async () => {
      pressable.click();
    });

    await act(async () => {
      root.unmount();
    });
    container.remove();

    // 4. Verify MDX & Markdown exports preserve repo link text, citation, and fenced JSON code block
    const doc = createConversationDocument("https://chatgpt.com/share/demo", "了解代码图谱记忆", {
      source: "api-json",
      messages: parsed.messages
    });

    const mdPkg = exportDocumentSelected(doc, ["msg-dil-1"], "markdown-package");
    expect(mdPkg.ok).toBe(true);
    if (mdPkg.ok) {
      const files = unzipSync(Uint8Array.from(atob(mdPkg.content), (ch) => ch.charCodeAt(0)));
      const md = strFromU8(files["conversation.md"]);
      expect(md).toContain("[colbymchenry/codegraph](https://github.com/colbymchenry/codegraph)");
      expect(md).not.toContain("[github.com](");
      expect(md).toContain("[GitHub +1](https://github.com/nxpatterns/gitnexus)");
      expect(md).toContain("```json\n{\n  \"type\": \"architecture_decision\"\n}\n```");
    }

    const mdxPkg = exportDocumentSelected(doc, ["msg-dil-1"], "mdx-package");
    expect(mdxPkg.ok).toBe(true);
    if (mdxPkg.ok) {
      const files = unzipSync(Uint8Array.from(atob(mdxPkg.content), (ch) => ch.charCodeAt(0)));
      const mdx = strFromU8(files["conversation.mdx"]);
      expect(mdx).toContain("[colbymchenry/codegraph](https://github.com/colbymchenry/codegraph)");
      expect(mdx).toContain("```json\n{\n  \"type\": \"architecture_decision\"\n}\n```");
    }
  });

  it("DIL、预览与 HTML/MDX 导出均使用离线 KaTeX 完整渲染嵌套 \\boxed、\\frac、aligned、中文下标与内联公式", async () => {
    // Offline KaTeX CSS must inline woff2 fonts with no external font URLs
    expect(DIL_RUNTIME_CSS).toContain("KaTeX_Main");
    expect(DIL_RUNTIME_CSS).toContain("data:font/woff2;base64,");
    expect(DIL_RUNTIME_CSS).not.toMatch(/url\(fonts\/KaTeX_/);

    const mathDil: InteractiveData = {
      kind: "dil",
      constants: {
        "0": "\\boxed{I=\\frac{Q}{t}}",
        "1": "I",
        "2": "Q_{\\text{热}}=I^2Rt",
        "3": "\\begin{aligned}\nQ&=1000\\times1.6\\times10^{-19}\\\\\n&=1.6\\times10^{-16}\\ \\mathrm C\n\\end{aligned}"
      },
      code: `function __dilSafe(evaluate,failureValue){try{return evaluate()}catch{return failureValue}}
DIL.render(__dil.jsx(()=>{
  const __dilConstants = DIL.useConstants();
  return __dil.jsx(__dil.Fragment,null,
    __dil.jsx("text",null,"对于恒定电流，可以使用下面的公式："),
    __dil.jsx("math",{"block":true,"value":__dilConstants["0"]}),
    __dil.jsx("table",null,
      __dil.jsx("table-row",null,__dil.jsx("table-cell",{"header":true},"符号"),__dil.jsx("table-cell",{"header":true},"说明")),
      __dil.jsx("table-row",null,__dil.jsx("table-cell",null,__dil.jsx("math",{"value":__dilConstants["1"]})),__dil.jsx("table-cell",null,"电流"))
    ),
    __dil.jsx("math",{"block":true,"value":__dilConstants["2"]}),
    __dil.jsx("math",{"block":true,"value":__dilConstants["3"]})
  );
}));`
    };

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<DilRenderer interactive={mathDil} />);
    });

    const katexNodes = container.querySelectorAll(".katex");
    expect(katexNodes.length).toBe(4);
    expect(container.querySelectorAll(".katex-error")).toHaveLength(0);
    expect(container.querySelectorAll(".dil-math-block .katex-display")).toHaveLength(3);
    expect(container.querySelector(".dil-math-inline .katex")).not.toBeNull();
    // Visible KaTeX HTML layer must not render raw LaTeX command or broken "(Q) / (t)" regex fallback
    const visibleMathText = Array.from(container.querySelectorAll(".katex-html"))
      .map((el) => el.textContent || "")
      .join(" ");
    expect(visibleMathText).not.toContain("\\boxed");
    expect(visibleMathText).not.toContain("(Q) / (t)");
    expect(container.querySelector('annotation[encoding="application/x-tex"]')?.textContent).toBe("\\boxed{I=\\frac{Q}{t}}");
    // KaTeX boxed fraction renders a real box and fraction structure
    expect(container.querySelector(".dil-math-block .boxpad")).not.toBeNull();
    expect(container.querySelector(".dil-math-block .mfrac")).not.toBeNull();

    // Also verify ConversationPreview renders non-DIL formula & markdown math blocks with KaTeX
    const nonDilDoc = createConversationDocument("https://chatgpt.com/c/math", "公式测试", {
      source: "api-json",
      messages: [
        {
          id: "m-formula",
          role: "assistant",
          label: "assistant",
          order: 0,
          blocks: [
            { type: "formula", value: "\\[\\boxed{I=\\frac{Q}{t}}\\]", display: "block" },
            { type: "markdown", value: "内联 \\(E=mc^2\\) 与块级：\n\n\\[\nU = IR\n\\]\n\n```tex\n\\boxed{raw}\n```" }
          ]
        }
      ]
    });

    await act(async () => {
      root.render(<ConversationPreview doc={nonDilDoc} />);
    });
    expect(container.querySelectorAll(".katex").length).toBeGreaterThanOrEqual(3);
    expect(container.querySelectorAll(".katex-error")).toHaveLength(0);
    expect(container.querySelector("pre code")?.textContent).toContain("\\boxed{raw}");

    await act(async () => {
      root.unmount();
    });
    container.remove();

    // Verify HTML & MDX bundles preserve formulas and bundle offline KaTeX runtime + fonts
    const dilDoc = createConversationDocument("https://chatgpt.com/share/demo", "电流公式", {
      source: "api-json",
      messages: [
        { id: "a-math", role: "assistant", label: "assistant", order: 0, blocks: [{ type: "markdown", value: "# 电流" }], interactive: mathDil },
        ...nonDilDoc.messages
      ]
    });

    const htmlZip = unzipSync(packBundleToZipBytes(createHtmlBundle(dilDoc, ["a-math"])));
    expect(strFromU8(htmlZip["index.html"])).toContain("data:font/woff2;base64,");
    expect(strFromU8(htmlZip["runtime.js"])).toContain("katex");

    const mdxZip = unzipSync(packBundleToZipBytes(createMdxBundle(dilDoc, ["a-math", "m-formula"])));
    const mdx = strFromU8(mdxZip["conversation.mdx"]);
    expect(mdx).toContain('<Formula value={"\\\\boxed{I=\\\\frac{Q}{t}}"} display="block" />');
    expect(mdx).toContain('<Formula value={"I"} display="inline" />');
    expect(mdx).toContain('<Formula value={"E=mc^2"} display="inline" />');
    expect(mdx).toContain('<Formula value={"U = IR"} display="block" />');
    expect(mdx).toContain("```tex\n\\boxed{raw}\n```");
    const mdxRuntime = strFromU8(mdxZip["runtime/components.js"]);
    expect(mdxRuntime).toContain("data:font/woff2;base64,");
    expect(mdxRuntime).toContain("katex");
  });

  it("AsyncImageGroup 正常渲染 Studio /api/assets/<sha256> 与分文件相对路径 ../assets/ 图集，使用矢量 SVG 角标且父组件重渲染不关闭灯箱", async () => {
    const hashA = "a".repeat(64);
    const hashB = "b".repeat(64);
    const hashC = "c".repeat(64);
    const hashD = "d".repeat(64);
    const makeGalleryDil = (): InteractiveData => ({
      kind: "dil",
      code: 'DIL.render(__dil.jsx(() => __dil.jsx(AsyncImageGroup, { __resolutionId: "g-api", layout: "bento" })))',
      appData: {
        opGenui: {
          componentResults: {
            "g-api": {
              componentName: "AsyncImageGroup",
              state: {
                layout: "bento",
                images: [
                  { content_url: `/api/assets/${hashA}`, title: "铜导线" },
                  { content_url: `/api/assets/${hashB}?token=rfl_demo`, title: "自由电子" },
                  { content_url: "../assets/images/img-demo.jpg", title: "原子模型" },
                  { content_url: `/api/assets/${hashD}`, title: "电路板" }
                ]
              }
            }
          }
        }
      }
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(<DilRenderer interactive={makeGalleryDil()} />);
    });

    expect(container.textContent).not.toContain("🖼");
    const countBadge = container.querySelector(".dil-bento-count");
    expect(countBadge?.querySelector("svg")).not.toBeNull();
    expect(countBadge?.textContent).toBe("4");

    const imgs = Array.from(container.querySelectorAll("img"));
    expect(imgs).toHaveLength(3);
    expect(imgs.map((img) => img.getAttribute("src"))).toEqual([
      `/api/assets/${hashA}`,
      `/api/assets/${hashB}?token=rfl_demo`,
      "../assets/images/img-demo.jpg"
    ]);
    expect(hashC.length).toBe(64);

    // Open lightbox dialog by clicking the third tile
    const tiles = Array.from(container.querySelectorAll<HTMLButtonElement>(".dil-bento-tile"));
    await act(async () => {
      tiles[2]?.click();
    });
    expect(container.querySelector("dialog.dil-lightbox[open]")).not.toBeNull();

    // Simulate parent re-render passing a freshly cloned InteractiveData with identical content
    await act(async () => {
      root.render(<DilRenderer interactive={makeGalleryDil()} />);
    });
    expect(container.querySelector("dialog.dil-lightbox[open]")).not.toBeNull();

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("拆解含条件折叠解析与非代码可视化 clientDefinedWidget 的 DIL 时保留交互状态且不向 MDX 泄露裸 JSON", async () => {
    const conditionalDil: InteractiveData = {
      kind: "dil",
      constants: {
        "0": "第 26 讲：基尔霍夫电压定律",
        "1": "正文段落内容。",
        "2": "cdw-chart-1",
        "3": "解析内容：-E + U1 + U2 = 0"
      },
      clientDefinedWidgets: {
        "cdw-chart-1": {
          category: "visualization",
          widgetType: "charts_widget_v2",
          language: "recharts-json",
          matchedText: 'genui{"charts_widget_v2":{"content":{"chartType":"line"}}}'
        }
      },
      code: `function __dilSafe(evaluate,failureValue){try{return evaluate()}catch{return failureValue}}
DIL.render(__dil.jsx(()=>{
  const __dilConstants = DIL.useConstants();
  const [ans, setAns] = DIL.useState(false, { key: "ans" });
  return __dil.jsx(__dil.Fragment, null,
    __dil.jsx("title", { size: "xl" }, __dilConstants["0"]),
    __dil.jsx("text", null, __dilConstants["1"]),
    (__dilConstants["99"]==null?__dil.jsx("__chatgptClientDefinedWidget",{"key":"cdw:0","invocationId":__dilConstants["2"]}):null),
    __dilSafe(()=>(__dil.jsx("button",{"size":"sm","onClick":()=>setAns(!ans)},__dilSafe(()=>(ans?"收起参考解析":"查看参考解析"),null))),null),
    (__dilSafe(()=>(ans),false))?__dil.jsx("box",{"border":true,"radius":"md","padding":3},__dil.jsx("text",null,__dilConstants["3"])):null
  );
}));`
    };

    const segments = decomposeDilToAtomicBlocks(conditionalDil);
    expect(segments).not.toBeNull();
    expect(segments!.map((s) => s.payload.kind)).toEqual(["markdown", "markdown", "dil-widget", "dil-widget"]);

    const answerSeg = segments![3]!.payload;
    expect(answerSeg.kind).toBe("dil-widget");
    if (answerSeg.kind === "dil-widget") {
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);

      await act(async () => {
        root.render(<DilRenderer interactive={answerSeg.interactive} />);
      });
      expect(container.textContent).toContain("查看参考解析");
      expect(container.textContent).not.toContain("-E + U1 + U2 = 0");

      const btn = container.querySelector("button") as HTMLButtonElement;
      expect(btn).not.toBeNull();
      await act(async () => {
        btn.click();
      });
      expect(container.textContent).toContain("收起参考解析");
      expect(container.textContent).toContain("-E + U1 + U2 = 0");

      await act(async () => {
        root.unmount();
      });
      container.remove();
    }

    const mdx = splitDilToIdiomaticMdx("m-kvl", conditionalDil);
    expect(mdx).not.toBeNull();
    expect(mdx!.markdown).toContain("# 第 26 讲：基尔霍夫电压定律");
    expect(mdx!.markdown).toContain("正文段落内容。");
    expect(mdx!.markdown).not.toContain("charts_widget_v2");
    expect(mdx!.widgetAssets).toHaveLength(2);
    expect(mdx!.widgetAssets[1]?.title).toBe("查看参考解析");

    const md = splitDilToMarkdown("m-kvl", conditionalDil);
    expect(md).not.toBeNull();
    expect(md!.markdown).toContain("```recharts-json");
  });

  it("将 __chatgptClientDefinedWidget 的 charts_widget_v2 渲染为 SVG 图表而非原始 genui 代码块", async () => {
    const chartDil: InteractiveData = {
      kind: "dil",
      constants: { "0": "chart-inv-1" },
      code: `DIL.render(__dil.jsx(() => {
        const c = DIL.useConstants();
        return __dil.jsx("__chatgptClientDefinedWidget", { invocationId: c["0"] });
      }));`,
      clientDefinedWidgets: {
        "chart-inv-1": {
          category: "visualization",
          language: "recharts-json",
          widgetType: "charts_widget_v2",
          matchedText: `\uE200genui\uE202${JSON.stringify({
            charts_widget_v2: {
              content: {
                chartType: "line",
                xKey: "battery",
                xAxisLabel: "电池电压 (V)",
                xAxisScale: "linear",
                series: [{ dataKey: "adc", label: "分压输出电压", valueSuffix: " V" }],
                data: [
                  { battery: 3, adc: 1.5 },
                  { battery: 3.6, adc: 1.8 },
                  { battery: 4.2, adc: 2.1 }
                ]
              }
            }
          })}\uE201`
        }
      }
    };

    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(<DilRenderer interactive={chartDil} />);
      });
      expect(container.querySelector(".dil-chart-card")).not.toBeNull();
      expect(container.querySelector("svg.dil-chart-svg")).not.toBeNull();
      expect(container.querySelector(".dil-code-widget")).toBeNull();
      expect(container.textContent).toContain("分压输出电压");
      expect(container.textContent).toContain("电池电压 (V)");
      expect(container.textContent).not.toContain("charts_widget_v2");
      expect(container.querySelectorAll("svg.dil-chart-svg circle").length).toBe(3);
    } finally {
      await act(async () => root.unmount());
    }
  });
});
