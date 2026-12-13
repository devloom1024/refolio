import { describe, expect, it } from "vitest";
import type { PageBlock, SourceConversation } from "../src/core/contracts";
import {
  parseMdxFrontmatter,
  parseMdxPage,
  splitMdxFrontmatter,
  updateMdxFrontmatter
} from "../src/core/mdx-document";
import {
  pageBlocksToWorkspaceMdx,
  sourceConversationToMdxPage,
  sourceMessageToMdx
} from "../src/core/source-to-mdx";
import {
  canonicalAssetPath,
  isValidWorkspaceSlug,
  normalizeSourceForWorkspace,
  normalizeWorkspaceBasePath,
  normalizeWorkspaceSlug,
  pageRelativeAssetPath,
  parseProjectConfigYaml,
  parseSiteConfigYaml,
  parseThemeConfigYaml,
  reconcileProjectSections,
  resolveProjectWidgetPath,
  resolveWorkspaceAssetPath,
  serializeProjectConfigYaml,
  serializeSiteConfigYaml,
  serializeThemeConfigYaml,
  sha256Hex,
  UNGROUPED_SECTION_ID
} from "../src/core/workspace-schema";

describe("workspace-schema", () => {
  it("computes standard FIPS 180-4 SHA-256 digests", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256Hex("Refolio 工作区")).toHaveLength(64);
  });

  it("normalizes and validates workspace slugs and basePath", () => {
    expect(normalizeWorkspaceSlug("Transformer 原理 Notes!")).toBe("transformer-notes");
    expect(isValidWorkspaceSlug("transformer-notes")).toBe(true);
    expect(isValidWorkspaceSlug("Bad_Slug")).toBe(false);

    const cjkSlug = normalizeWorkspaceSlug("注意力机制", "page");
    expect(cjkSlug).toMatch(/^page-[a-f0-9]{8}$/);
    expect(isValidWorkspaceSlug(cjkSlug)).toBe(true);

    expect(normalizeWorkspaceBasePath("")).toBe("/");
    expect(normalizeWorkspaceBasePath("my-notes")).toBe("/my-notes/");
    expect(normalizeWorkspaceBasePath("/my-notes/")).toBe("/my-notes/");
  });

  it("resolves canonical global asset paths and blocks traversal", () => {
    const hash = "9f8e7d6c5b4a3210abcdef1234567890";
    expect(canonicalAssetPath(hash, "image/png")).toBe("assets/9f8e7d6c5b4a3210.png");
    expect(canonicalAssetPath(hash, "image/svg+xml")).toBe("assets/9f8e7d6c5b4a3210.svg");
    expect(pageRelativeAssetPath("assets/9f8e7d6c5b4a3210.png")).toBe("../../assets/9f8e7d6c5b4a3210.png");

    expect(resolveWorkspaceAssetPath("../../assets/9f8e7d6c5b4a3210.png")).toBe("assets/9f8e7d6c5b4a3210.png");
    expect(resolveWorkspaceAssetPath("/assets/9f8e7d6c5b4a3210.png?v=1")).toBe("assets/9f8e7d6c5b4a3210.png");
    expect(resolveWorkspaceAssetPath("assets/../../etc/passwd")).toBeNull();
    expect(resolveWorkspaceAssetPath("https://example.com/assets/a.png")).toBeNull();
    expect(resolveWorkspaceAssetPath("javascript:alert(1)")).toBeNull();

    expect(resolveProjectWidgetPath("./widgets/demo.dil.json")).toBe("widgets/demo.dil.json");
    expect(resolveProjectWidgetPath("./widgets/../secret.json")).toBeNull();
    expect(resolveProjectWidgetPath("../../widgets/demo.dil.json")).toBeNull();
  });

  it("round-trips refolio.yaml, project.yaml, and theme.yaml deterministically", () => {
    const siteYaml = serializeSiteConfigYaml({
      schemaVersion: 1,
      title: "My Notes",
      description: "Knowledge Base",
      siteUrl: "https://example.github.io/notes",
      basePath: "notes",
      theme: "editorial",
      accentColor: "#2563eb",
      footerText: "Built with Refolio",
      showSourceAttribution: true,
      projectOrder: ["transformer-notes", "rust-async"],
      navLinks: [{ label: "GitHub", href: "https://github.com/example/notes" }]
    });
    const parsedSite = parseSiteConfigYaml(siteYaml);
    expect(parsedSite.basePath).toBe("/notes/");
    expect(parsedSite.projectOrder).toEqual(["transformer-notes", "rust-async"]);
    expect(serializeSiteConfigYaml(parsedSite)).toBe(siteYaml);

    const projectYaml = serializeProjectConfigYaml({
      title: "Transformer 原理",
      description: "深入理解注意力机制",
      publishStatus: "published",
      logo: "../../assets/9f8e7d6c5b4a3210.png",
      tags: ["llm", "math"],
      entryPage: "intro.mdx",
      sections: [
        { id: "basics", title: "基础", pages: ["intro", "attention"] },
        { id: "practice", title: "实践", collapsed: true, pages: ["kv-cache"] }
      ]
    });
    const parsedProject = parseProjectConfigYaml(projectYaml, "transformer");
    expect(parsedProject.entryPage).toBe("intro");
    expect(parsedProject.sections).toHaveLength(2);
    expect(serializeProjectConfigYaml(parsedProject)).toBe(projectYaml);

    const themeYaml = serializeThemeConfigYaml({
      schemaVersion: 1,
      id: "ocean",
      name: "Ocean",
      preset: "editorial",
      css: "./style.css",
      templates: { article: "./templates/article.html" },
      tokens: {
        accentColor: "#0284c7",
        contentWidth: 760,
        background: { light: "#ffffff", dark: "#0b1120" }
      }
    });
    const parsedTheme = parseThemeConfigYaml(themeYaml, "ocean");
    expect(parsedTheme.tokens?.contentWidth).toBe(760);
    expect(serializeThemeConfigYaml(parsedTheme)).toBe(themeYaml);
  });

  it("reconciles project.yaml sections with on-disk .mdx files", () => {
    const config = parseProjectConfigYaml(`
title: Demo
sections:
  - id: basics
    title: 基础
    pages:
      - intro
      - deleted-page
      - intro
`);
    const result = reconcileProjectSections(config, ["intro", "handwritten-2", "handwritten-10"]);
    expect(result.warnings).toHaveLength(2);
    expect(result.sections).toEqual([
      { id: "basics", title: "基础", pages: ["intro"] },
      { id: UNGROUPED_SECTION_ID, title: "未分组", pages: ["handwritten-2", "handwritten-10"] }
    ]);
  });

  it("strips binary asset content and fidelity snapshots when normalizing source for Git", () => {
    const source: SourceConversation = {
      id: "src_1",
      importedAt: "2026-12-12T10:00:00Z",
      document: {
        id: "src_1",
        title: "Chat",
        sourceUrl: "https://chatgpt.com/c/1",
        source: "api-json",
        messages: [],
        metadata: { messageCount: 0 },
        fidelity: {
          messageFragments: { m1: "<div>huge html</div>" },
          stylesheets: ["https://cdn.example/a.css"],
          inlineStyles: ["body{}"]
        },
        assets: [
          {
            id: "img1",
            kind: "image",
            mime: "image/png",
            assetHash: "9f8e7d6c5b4a3210abcdef1234567890",
            content: new Uint8Array([1, 2, 3]),
            status: "embedded"
          }
        ]
      }
    };

    const normalized = normalizeSourceForWorkspace(source);
    expect(normalized.document.fidelity).toBeUndefined();
    expect(normalized.document.assets[0]?.content).toBeUndefined();
    expect(normalized.document.assets[0]?.localPath).toBe("assets/9f8e7d6c5b4a3210.png");
    expect(normalized.document.assets[0]?.status).toBe("downloaded");
  });
});

describe("mdx-document", () => {
  it("updates frontmatter non-destructively while keeping body byte-for-byte identical", () => {
    const body = "\r\n# 保持原样的正文\r\n\r\n  自定义缩进   保留尾部空格   \r\n- item 1\r\n* item 2\r\n";
    const original = `---\r\ntitle: 旧标题\r\ncustomAuthor: Alice\r\n---\r\n${body}`;

    const updated = updateMdxFrontmatter(original, {
      title: "新标题",
      draft: true,
      tags: ["llm", "mdx"]
    });

    const split = splitMdxFrontmatter(updated);
    expect(split.eol).toBe("\r\n");
    expect(split.body).toBe(body);

    const fm = parseMdxFrontmatter(split.frontmatterRaw || "");
    expect(fm.title).toBe("新标题");
    expect(fm.draft).toBe(true);
    expect(fm.tags).toEqual(["llm", "mdx"]);
    expect(fm.extra).toEqual({ customAuthor: "Alice" });
  });

  it("prepends frontmatter cleanly when document has none", () => {
    const raw = "# Hello\n\nParagraph text.\n";
    const updated = updateMdxFrontmatter(raw, { title: "Hello", draft: false });
    expect(updated.startsWith("---\ntitle: Hello\ndraft: false\n---\n\n# Hello")).toBe(true);
  });

  it("parses MDX AST, headings, assets, widgets, and detects unsafe or unknown nodes", () => {
    const mdx = `---
title: 注意力机制
summary: 核心拆解
tags: [llm]
---

## 核心概念

行内公式 $E = mc^2$ 与图片 ![图1](../../assets/9f8e7d6c5b4a3210.png)。

<Callout type="tip" title="小贴士">
  这是一个 **Markdown** 提示块。
</Callout>

<ImageGallery layout="bento" caption="对比">
  <Image src="../../assets/1111222233334444.png" alt="A" />
  <Image src="../../assets/5555666677778888.webp" alt="B" />
</ImageGallery>

<DilWidget src="./widgets/attention-demo.dil.json" title="交互演示">
  降级说明文字
</DilWidget>

<Figure src="../../assets/aaaa1111bbbb2222.svg" alt="架构图" caption="数据流" />

## 核心概念

### 细节补充

<CustomDangerousTag onClick={alert(1)} />
`;

    const parsed = parseMdxPage(mdx, { fileSlug: "attention" });
    expect(parsed.mdxSyntaxError).toBeUndefined();
    expect(parsed.title).toBe("注意力机制");
    expect(parsed.slug).toBe("attention");
    expect(parsed.headings).toEqual([
      { id: "核心概念", level: 2, text: "核心概念" },
      { id: "核心概念-2", level: 2, text: "核心概念" },
      { id: "细节补充", level: 3, text: "细节补充" }
    ]);
    expect(parsed.assetPaths).toEqual([
      "assets/9f8e7d6c5b4a3210.png",
      "assets/1111222233334444.png",
      "assets/5555666677778888.webp",
      "assets/aaaa1111bbbb2222.svg"
    ]);
    expect(parsed.widgetPaths).toEqual(["widgets/attention-demo.dil.json"]);
    expect(parsed.hasInteractive).toBe(true);
    expect(parsed.unknownComponents).toEqual([expect.objectContaining({ name: "CustomDangerousTag" })]);
    expect(parsed.unsafeNodes).toEqual([expect.objectContaining({ kind: "jsx-expression-attr" })]);
    expect(parsed.wordCount).toBeGreaterThan(20);
  });

  it("falls back gracefully without crashing on mid-edit malformed MDX syntax", () => {
    const broken = `---
title: 编辑中
---

## 第一节

<Callout type="tip"
`;
    const parsed = parseMdxPage(broken, { fileSlug: "wip" });
    expect(parsed.mdxSyntaxError).toBeDefined();
    expect(parsed.title).toBe("编辑中");
    expect(parsed.headings).toEqual([{ id: "第一节", level: 2, text: "第一节" }]);
  });
});

describe("source-to-mdx", () => {
  it("converts rich blocks to zero-import Workspace MDX that parses cleanly", () => {
    const blocks: PageBlock[] = [
      {
        kind: "markdown",
        id: "b1",
        markdown: "使用泛型 Map<K, V> 和对象 {a: 1}，行内公式 \\(x^2 + y^2\\)。\n\n> 原生引用保持不变"
      },
      {
        kind: "code",
        id: "b2",
        language: "ts",
        filename: "attention.ts",
        code: "export const scale = (d: number) => Math.sqrt(d);"
      },
      {
        kind: "formula",
        id: "b3",
        latex: "\\mathrm{softmax}\\left(\\frac{QK^T}{\\sqrt{d_k}}\\right)V"
      },
      {
        kind: "callout",
        id: "b4",
        variant: "tip",
        title: "重点",
        markdown: "缩放因子避免点积过大。"
      },
      {
        kind: "svg",
        id: "b5",
        title: "流程图",
        caption: "矩阵乘法示意",
        markup: "<svg viewBox=\"0 0 10 10\"><circle cx=\"5\" cy=\"5\" r=\"4\" /></svg>"
      },
      {
        kind: "image-gallery",
        id: "b6",
        layout: "grid",
        caption: "示例图集",
        images: [
          {
            src: "assets/old-name.png",
            assetHash: "11223344556677889900aabbccddeeff",
            alt: "图 A"
          }
        ]
      },
      {
        kind: "dil-widget",
        id: "b7",
        title: "Attention Demo",
        interactive: {
          kind: "dil",
          code: "DIL.render(__dil.jsx('div', {}))",
          constants: { bg: "assets/old-name.png" },
          fallbackMarkdown: "在支持交互的页面中可调节参数。"
        }
      }
    ];

    const converted = pageBlocksToWorkspaceMdx(blocks, {
      assets: [
        {
          id: "img-a",
          kind: "image",
          mime: "image/png",
          localPath: "assets/old-name.png",
          assetHash: "11223344556677889900aabbccddeeff",
          status: "downloaded"
        }
      ]
    });

    // Zero top-level import boilerplate
    expect(converted.markdown).not.toContain("import ");
    expect(converted.markdown).toContain("$x^2 + y^2$");
    expect(converted.markdown).toContain("> 原生引用保持不变");
    expect(converted.markdown).toContain('```ts title="attention.ts"');
    expect(converted.markdown).toContain('<DilWidget src="./widgets/attention-demo.dil.json" title="Attention Demo">');
    expect(converted.widgets).toHaveLength(1);
    expect(converted.widgets[0]?.data.constants).toEqual({
      bg: "../../assets/1122334455667788.png"
    });
    expect(converted.extractedAssets).toHaveLength(1);
    expect(converted.extractedAssets[0]?.path).toMatch(/^assets\/[a-f0-9]{16}\.svg$/);

    // Must parse cleanly with zero syntax errors, zero unsafe nodes, zero unknown components
    const parsed = parseMdxPage(converted.markdown, { fileSlug: "generated" });
    expect(parsed.mdxSyntaxError).toBeUndefined();
    expect(parsed.unsafeNodes).toEqual([]);
    expect(parsed.unknownComponents).toEqual([]);
    expect(parsed.widgetPaths).toEqual(["widgets/attention-demo.dil.json"]);
    expect(parsed.assetPaths).toContain("assets/1122334455667788.png");
    expect(parsed.assetPaths).toContain(converted.extractedAssets[0]!.path);
  });

  it("converts a SourceConversation directly into a complete MDX page with frontmatter", () => {
    const source: SourceConversation = {
      id: "src_chatgpt_01",
      importedAt: "2026-12-12T10:00:00Z",
      document: {
        id: "src_chatgpt_01",
        title: "理解 KV Cache",
        sourceUrl: "https://chatgpt.com/c/kv",
        source: "api-json",
        assets: [],
        metadata: { messageCount: 2 },
        messages: [
          {
            id: "m1",
            role: "user",
            label: "你",
            order: 0,
            blocks: [{ type: "markdown", value: "什么是 KV Cache？" }]
          },
          {
            id: "m2",
            role: "assistant",
            label: "ChatGPT",
            order: 1,
            blocks: [
              {
                type: "markdown",
                value: "## 核心原理\n\n缓存历史 Token 的 Key 和 Value 矩阵，避免重复计算。"
              }
            ]
          }
        ]
      }
    };

    const singleMsg = sourceMessageToMdx(source, source.document.messages[1]!);
    expect(singleMsg.markdown).toContain("## 核心原理");

    const page = sourceConversationToMdxPage(source, { includeUserPrompts: true });
    expect(page.frontmatter.sources).toEqual(["src_chatgpt_01"]);

    const parsed = parseMdxPage(page.mdx, { fileSlug: "kv-cache" });
    expect(parsed.mdxSyntaxError).toBeUndefined();
    expect(parsed.title).toBe("理解 KV Cache");
    expect(parsed.frontmatter.sources).toEqual(["src_chatgpt_01"]);
    expect(parsed.headings).toEqual([{ id: "核心原理", level: 2, text: "核心原理" }]);
  });

  it("maps legacy assets/images/<asset.id>.jpg paths to canonical ../../assets/<hash16>.jpg", () => {
    const res = pageBlocksToWorkspaceMdx(
      [
        {
          id: "b-img",
          kind: "markdown",
          markdown: "配图如下：\n\n![实验电源](assets/images/img-001447ab5744.jpg)"
        }
      ],
      {
        assets: [
          {
            id: "img-001447ab5744",
            kind: "image",
            mime: "image/jpeg",
            assetHash: "6956ad960e07b9ce4413591c5a5493c4a42303946b56204907769e76d13a6b6b",
            localPath: "assets/6956ad960e07b9ce.jpg",
            sourceUrl: "https://example.com/psu.jpg",
            status: "downloaded"
          }
        ]
      }
    );

    expect(res.markdown).toContain("![实验电源](../../assets/6956ad960e07b9ce.jpg)");
    expect(res.markdown).not.toContain("assets/images/img-001447ab5744.jpg");
    expect(res.referencedAssetPaths).toEqual(["assets/6956ad960e07b9ce.jpg"]);
  });
});
