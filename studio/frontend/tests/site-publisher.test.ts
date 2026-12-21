import { describe, expect, it } from "vitest";
import { unzipSync, strFromU8 } from "fflate";
import { DEFAULT_SITE_CONFIG, type SiteThemePack } from "@core/contracts";
import { hydrateMdxPage, type StudioMdxProject } from "../src/lib/workspace-project";
import { exportStaticSiteZipAsync, publishStaticSiteAsync } from "../src/loaders/site-publisher";

const demoProject: StudioMdxProject = {
  id: "fe-guide",
  slug: "fe-guide",
  title: "前端工程化教程",
  description: "从零构建静态站",
  publishStatus: "published",
  tags: ["前端", "架构"],
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-10T00:00:00Z",
  sections: [
    {
      id: "sec-1",
      title: "入门篇",
      pages: [
        hydrateMdxPage(
          "arch-overview",
          "---\ntitle: 架构概览\ndraft: false\n---\n\n## 核心原则\n\n保持纯静态输出，零运维成本。\n"
        )
      ]
    }
  ],
  widgets: {}
};

describe("Studio Workspace MDX 静态站点发布器", () => {
  it("支持将选定主题和品牌图片打包进可直接部署的 site-dist.zip", async () => {
    const theme: SiteThemePack = {
      version: 1, id: "notes", name: "实验笔记", preset: "editorial",
      css: ".site-hero h1 { color: #3649a0; }",
      templates: { home: '<main class="site-home-main zip-layout">{{navigation}}{{heading}}{{content}}</main>' },
      cover: {
        mime: "image/png",
        base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/uoAAAAAASUVORK5CYII="
      }
    };
    const { result, output } = await exportStaticSiteZipAsync(
      { ...DEFAULT_SITE_CONFIG, title: "Refolio Docs", themeId: theme.id, customThemes: [theme] },
      [demoProject],
      {}
    );

    expect(result.stats.projectCount).toBe(1);
    expect(result.stats.pageCount).toBe(1);
    expect(output.filename).toBe("refolio-docs-site-dist.zip");

    const bytes = new Uint8Array(await output.blob.arrayBuffer());
    const files = unzipSync(bytes);
    expect(files["index.html"]).toBeDefined();
    expect(files["fe-guide/arch-overview.html"]).toBeDefined();
    expect(files["assets/site.css"]).toBeDefined();
    expect(files["assets/site-runtime.js"]).toBeDefined();
    expect(files["search-index.json"]).toBeDefined();
    const home = strFromU8(files["index.html"]!);
    expect(home).toContain("前端工程化教程");
    expect(home).toContain('class="site-home-main zip-layout"');
    expect(home).toContain('href="./assets/theme.css"');
    expect(home).toContain('src="./assets/theme-cover.png"');
    expect(files["assets/theme-cover.png"]!.byteLength).toBeGreaterThan(0);
    expect(strFromU8(files["assets/theme.css"]!)).toContain(theme.css);
  });

  it("支持发布状态回写（memory 兜底模式）", async () => {
    const { status } = await publishStaticSiteAsync(
      { ...DEFAULT_SITE_CONFIG, title: "Refolio Docs" },
      [demoProject],
      {}
    );
    expect(status.published).toBe(true);
    expect(status.previewPath).toBe("/site/");
  });
});
