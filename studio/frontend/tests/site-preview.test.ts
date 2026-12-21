// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { SiteBuildResult } from "@site/types";
import { hasSameSitePreview, makeSitePreviewDocument } from "../src/loaders/site-preview";

function buildResult(files: SiteBuildResult["files"]): SiteBuildResult {
  return {
    files,
    diskAssetRefs: [],
    manifest: {
      version: 1, title: "测试站点", description: "", theme: "minimal", basePath: "/",
      publishedAt: "", projects: []
    },
    stats: { projectCount: 0, pageCount: 0, assetCount: 0, fileCount: files.length }
  };
}

describe("草稿站点预览", () => {
  it("为预览导航、搜索数据和读者运行时保留 CSP nonce", async () => {
    const html = [
      '<!doctype html><html lang="zh-CN"><head><link rel="stylesheet" href="./assets/site.css"></head><body>',
      '<main><a href="./course/index.html">课程目录</a></main>',
      '<script src="./assets/search-index.js" defer></script>',
      '<script src="./assets/site-runtime.js" defer></script></body></html>'
    ].join("");
    const result = buildResult([
      { path: "index.html", mime: "text/html", content: html },
      { path: "assets/site.css", mime: "text/css", content: "main { color: black; }" },
      { path: "assets/search-index.js", mime: "text/javascript", content: "window.__REFOLIO_SEARCH_INDEX__ = [];" },
      { path: "assets/site-runtime.js", mime: "text/javascript", content: "void 0;" }
    ]);

    const source = await makeSitePreviewDocument(result, "index.html", "", "5", new AbortController().signal, () => "");
    const document = new DOMParser().parseFromString(source, "text/html");
    const nonce = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content")?.match(/'nonce-([a-f0-9]+)'/)?.[1];
    const scripts = Array.from(document.querySelectorAll("script"));

    expect(nonce).toMatch(/^[a-f0-9]{32}$/);
    expect(scripts).toHaveLength(3);
    expect(scripts.map((script) => script.getAttribute("nonce"))).toEqual([nonce, nonce, nonce]);
    expect(scripts[2]?.textContent).toContain("refolio-site-preview");
    expect(document.documentElement.dataset.previewId).toBe("5");
    expect(document.querySelector("main a")?.getAttribute("href")).toBe("./course/index.html");
  });

  it("刷新相同的草稿时保留当前阅读页和交互状态", () => {
    const previous = buildResult([
      { path: "index.html", mime: "text/html", content: "<h1>课程首页</h1>" },
      { path: "site-manifest.json", mime: "application/json", content: '{"publishedAt":"old"}' },
      { path: "assets/theme-logo.png", mime: "image/png", content: Uint8Array.of(1, 2, 3) }
    ]);
    const next = structuredClone(previous);
    next.files[1]!.content = '{"publishedAt":"new"}';
    expect(hasSameSitePreview(previous, next)).toBe(true);
    next.files[2]!.content = Uint8Array.of(1, 2, 4);
    expect(hasSameSitePreview(previous, next)).toBe(false);
    next.files[2]!.content = Uint8Array.of(1, 2, 3);
    next.files[0]!.content = "<h1>更新后的首页</h1>";
    expect(hasSameSitePreview(previous, next)).toBe(false);
  });

  it("将草稿预览中的 SVG/图片资源内联为 data URL，兼容沙箱不透明源 iframe", async () => {
    const html = [
      '<!doctype html><html lang="zh-CN"><body>',
      '<figure><button data-lightbox-src="../assets/media/demo.svg"><img src="../assets/media/demo.svg" alt="SVG 图形"></button></figure>',
      '</body></html>'
    ].join("");
    const result = buildResult([
      { path: "course/page.html", mime: "text/html", content: html },
      { path: "assets/media/demo.svg", mime: "image/svg+xml", content: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>' }
    ]);

    const source = await makeSitePreviewDocument(result, "course/page.html", "", "7", new AbortController().signal);
    const doc = new DOMParser().parseFromString(source, "text/html");
    const imgSrc = doc.querySelector("img")?.getAttribute("src") || "";
    const lightboxSrc = doc.querySelector("button")?.getAttribute("data-lightbox-src") || "";
    expect(imgSrc.startsWith("data:image/svg+xml;base64,")).toBe(true);
    expect(lightboxSrc).toBe(imgSrc);
  });
});
