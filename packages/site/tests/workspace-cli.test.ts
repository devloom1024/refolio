import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli";
import { renderMdxPageToHtml } from "../src/render-mdx";
import { SITE_PROSE_CSS } from "../src/styles";
import { buildWorkspaceSite } from "../src/workspace-builder";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "refolio-ws-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("renderMdxPageToHtml", () => {
  it("renders standard Markdown, GFM, KaTeX, built-in JSX components, and DIL islands safely", () => {
    const mdx = `---
title: 注意力机制
---

# 注意力机制

> 阶段一 · 核心原理

## 数学形式

行内公式 $E = mc^2$ 与 [安全链接](https://example.com) 和 [危险链接](javascript:alert(1))。

$$
\\mathrm{softmax}(x_i) = \\frac{e^{x_i}}{\\sum_j e^{x_j}}
$$

\`\`\`ts title="attention.ts"
export const scale = (d: number) => Math.sqrt(d);
\`\`\`

| 维度 | 说明 |
| :--- | ---: |
| Q | Query |

- [x] 已完成
- [ ] 待办

<Callout type="tip" title="小贴士">
  缩放点积可以稳定梯度。
</Callout>

<ImageGallery layout="bento" caption="可视化对比">
  <Image src="../../assets/1111222233334444.png" alt="图 A" caption="局部依赖" />
  <Image src="../../assets/5555666677778888.png" alt="图 B" />
</ImageGallery>

<Figure src="../../assets/aaaa1111bbbb2222.svg" alt="架构图" caption="数据流" width="480" />

<DilWidget src="./widgets/demo.dil.json" title="交互实验" caption="实时调节">
  降级说明文字。
</DilWidget>

import evil from "evil";

{alert(1)}

<EvilTag onClick={alert(1)}>保留文本</EvilTag>
`;

    const rendered = renderMdxPageToHtml(mdx, {
      fileSlug: "attention",
      resolveAsset: (canonical) => `../assets/media/${canonical.replace(/^assets\//, "")}`,
      resolveWidget: (widgetPath) =>
        widgetPath === "widgets/demo.dil.json"
          ? {
              kind: "dil",
              code: "DIL.render(__dil.jsx('div', {}))",
              constants: { img: "../../assets/1111222233334444.png" }
            }
          : undefined
    });

    // Leading H1 matching title is deduped
    expect(rendered.html).not.toContain("<h1>注意力机制</h1>");
    expect(rendered.headings).toEqual([{ id: "数学形式", level: 2, text: "数学形式" }]);
    expect(rendered.html).toContain('class="site-heading"');
    expect(rendered.html).toContain('<blockquote class="site-blockquote">');
    expect(rendered.html).toContain('class="site-link"');
    expect(rendered.html).toContain('<div class="site-table-wrap" tabindex="0" role="region" aria-label="数据表格">');
    expect(rendered.html).toContain("katex");
    expect(rendered.html).toContain("attention.ts · ts");
    expect(rendered.html).toContain('<th scope="col" style="text-align:left">维度</th>');
    expect(rendered.html).toContain('type="checkbox" disabled checked');
    expect(rendered.html).toContain('class="site-block site-callout site-callout-tip"');
    expect(rendered.html).toContain('class="site-gallery site-gallery-bento"');
    expect(rendered.html).toContain('src="../assets/media/1111222233334444.png"');
    expect(rendered.html).toContain('style="max-width:480px"');

    // Frameless DIL island with rewritten asset path
    expect(rendered.hasInteractive).toBe(true);
    expect(rendered.html).toContain('class="site-block site-dil-embed"');
    expect(rendered.html).toContain('class="site-dil-island"');
    expect(rendered.html).toContain("../assets/media/1111222233334444.png");

    // Security boundaries
    expect(rendered.html).not.toContain("javascript:alert");
    expect(rendered.html).not.toContain("import evil");
    expect(rendered.html).not.toContain("onClick");
    expect(rendered.html).toContain("保留文本");
    expect(SITE_PROSE_CSS).toContain(".site-prose");
    expect(SITE_PROSE_CSS).not.toMatch(/(?:^|\n)\s*(?:html|body|:root)\s*\{/);
  });
});

describe("buildWorkspaceSite", () => {
  it("compiles published projects, filters drafts, orders projects, and emits only referenced assets", () => {
    const result = buildWorkspaceSite({
      siteConfig: {
        schemaVersion: 1,
        title: "Refolio KB",
        description: "Test KB",
        basePath: "/",
        theme: "minimal",
        showSourceAttribution: true,
        projectOrder: ["proj-b", "proj-a"]
      },
      projects: [
        {
          slug: "proj-a",
          config: {
            title: "Project A",
            publishStatus: "published",
            logo: "../../assets/aaaaaaaaaaaaaaaa.png",
            entryPage: "page-2",
            sections: [
              { id: "sec1", title: "章节一", pages: ["page-1", "page-2", "draft-page"] }
            ]
          },
          pages: {
            "page-1": "---\ntitle: 第一页\nsources: [src-1]\n---\n\n![图](../../assets/1111111111111111.png)\n",
            "page-2": "---\ntitle: 第二页\n---\n\n内容二。\n",
            "draft-page": "---\ntitle: 草稿页\ndraft: true\n---\n\n不该发布 ![草稿图](../../assets/9999999999999999.png)\n"
          },
          widgets: {}
        },
        {
          slug: "proj-b",
          config: {
            title: "Project B",
            publishStatus: "published",
            sections: [{ id: "main", title: "正文", pages: ["start"] }]
          },
          pages: {
            start: "---\ntitle: B 首页\n---\n\n欢迎。\n"
          },
          widgets: {}
        },
        {
          slug: "proj-draft",
          config: {
            title: "Draft Project",
            publishStatus: "draft",
            sections: [{ id: "main", title: "正文", pages: ["p"] }]
          },
          pages: { p: "# Draft" },
          widgets: {}
        }
      ],
      assets: {
        "assets/aaaaaaaaaaaaaaaa.png": { mime: "image/png", content: new Uint8Array([1, 2]) },
        "assets/1111111111111111.png": { mime: "image/png", content: new Uint8Array([3, 4]) },
        "assets/9999999999999999.png": { mime: "image/png", content: new Uint8Array([5, 6]) },
        "assets/unused0000000000.png": { mime: "image/png", content: new Uint8Array([7, 8]) }
      },
      sources: {
        "src-1": {
          id: "src-1",
          importedAt: "2026-12-12T00:00:00Z",
          document: {
            id: "src-1",
            title: "原始 ChatGPT 会话",
            sourceUrl: "https://chatgpt.com/c/123",
            source: "api-json",
            messages: [],
            assets: [],
            metadata: { messageCount: 0 }
          }
        }
      }
    });

    expect(result.stats.projectCount).toBe(2);
    expect(result.stats.pageCount).toBe(3);
    expect(result.manifest.projects.map((p) => p.slug)).toEqual(["proj-b", "proj-a"]);
    expect(result.manifest.projects[1]?.firstPagePath).toBe("proj-a/page-2.html");

    const filePaths = new Set(result.files.map((f) => f.path));
    expect(filePaths.has("index.html")).toBe(true);
    expect(filePaths.has("proj-a/page-1.html")).toBe(true);
    expect(filePaths.has("proj-a/page-2.html")).toBe(true);
    expect(filePaths.has("proj-a/draft-page.html")).toBe(false);
    expect(filePaths.has("proj-draft/index.html")).toBe(false);

    // Only referenced published assets are emitted
    expect(filePaths.has("assets/media/aaaaaaaaaaaaaaaa.png")).toBe(true);
    expect(filePaths.has("assets/media/1111111111111111.png")).toBe(true);
    expect(filePaths.has("assets/media/9999999999999999.png")).toBe(false);
    expect(filePaths.has("assets/media/unused0000000000.png")).toBe(false);

    const page1Html = result.files.find((f) => f.path === "proj-a/page-1.html")?.content as string;
    expect(page1Html).toContain("原始 ChatGPT 会话");
  });
});

describe("refolio CLI end-to-end (init / check / build / gc)", () => {
  it("scaffolds, checks, builds static site, and garbage-collects orphaned assets", async () => {
    const wsDir = await makeTempDir();
    const outDir = path.join(wsDir, "dist");
    const logs: string[] = [];
    const errs: string[] = [];
    const io = {
      stdout: (msg: string) => logs.push(msg),
      stderr: (msg: string) => errs.push(msg)
    };

    // 1. init
    expect(await runCli(["init", wsDir, "--title", "CLI 测试站点"], io)).toBe(0);
    const workflow = await readFile(path.join(wsDir, ".github/workflows/deploy.yml"), "utf8");
    expect(workflow).toContain("npx refolio build . -o dist");

    // Add one referenced asset, one orphaned asset, and reference it in intro.mdx
    await writeFile(path.join(wsDir, "assets/1234567890abcdef.svg"), "<svg></svg>", "utf8");
    await writeFile(path.join(wsDir, "assets/deadbeefdeadbeef.png"), new Uint8Array([1, 2, 3]));
    const introPath = path.join(wsDir, "projects/getting-started/intro.mdx");
    const introContent = await readFile(introPath, "utf8");
    await writeFile(introPath, `${introContent}\n![Logo](../../assets/1234567890abcdef.svg)\n`, "utf8");

    // 2. check
    expect(await runCli(["check", wsDir], io)).toBe(0);

    // 3. build
    expect(await runCli(["build", wsDir, "-o", outDir], io)).toBe(0);
    const homeHtml = await readFile(path.join(outDir, "index.html"), "utf8");
    expect(homeHtml).toContain("CLI 测试站点");
    const pageHtml = await readFile(path.join(outDir, "getting-started/intro.html"), "utf8");
    expect(pageHtml).toContain("../assets/media/1234567890abcdef.svg");
    await expect(stat(path.join(outDir, "assets/media/1234567890abcdef.svg"))).resolves.toBeDefined();

    // 4. gc --dry-run keeps orphaned file, gc removes only orphaned file
    expect(await runCli(["gc", wsDir, "--dry-run"], io)).toBe(0);
    await expect(stat(path.join(wsDir, "assets/deadbeefdeadbeef.png"))).resolves.toBeDefined();

    expect(await runCli(["gc", wsDir], io)).toBe(0);
    await expect(stat(path.join(wsDir, "assets/deadbeefdeadbeef.png"))).rejects.toThrow();
    await expect(stat(path.join(wsDir, "assets/1234567890abcdef.svg"))).resolves.toBeDefined();
  });
});
