import { describe, expect, it } from "vitest";
import {
  BrowserAdapterRegistry,
  chatgptBrowserAdapter,
  defaultBrowserAdapterRegistry,
  listBrowserAdapters,
  matchSupportedUrl,
  type BrowserCaptureAdapter
} from "../src/adapters";
import { handlePageRequestAsync, readPageAsync } from "../src/extension/page-session";
import { documentFrom } from "../../packages/core/tests/fixtures";

describe("BrowserAdapterRegistry 与多源采集适配器", () => {
  it("默认注册表仅启用 chatgpt 适配器并正确识别页面与 provider 元信息", () => {
    const adapters = listBrowserAdapters();
    expect(adapters.map((a) => a.id)).toEqual(["chatgpt"]);

    const convMatch = matchSupportedUrl("https://chatgpt.com/c/abc-123");
    expect(convMatch.supported).toBe(true);
    expect(convMatch.adapterId).toBe("chatgpt");
    expect(convMatch.provider).toBe("chatgpt");
    expect(convMatch.pageType).toBe("conversation");

    const unsupported = matchSupportedUrl("https://example.com/article");
    expect(unsupported.supported).toBe(false);
    expect(unsupported.errorCode).toBe("UNSUPPORTED_PAGE");
    expect(defaultBrowserAdapterRegistry.getUnsupportedMessage()).toContain("chatgpt.com");
  });

  it("支持动态注册扩展适配器（如未来通用网页适配器）并由 page-session 透明调度", async () => {
    const mockWebAdapter: BrowserCaptureAdapter = {
      id: "web-article",
      name: "Web Article",
      provider: "web",
      contentKind: "article",
      supportedHosts: ["docs.example.com"],
      match(url: string) {
        if (url.startsWith("https://docs.example.com/")) {
          return { supported: true, adapterId: "web-article", provider: "web", pageType: "conversation", message: "" };
        }
        return { supported: false, pageType: "unsupported", errorCode: "UNSUPPORTED_PAGE", message: "unsupported" };
      },
      clearCache() {},
      async readPageAsync(_doc, url) {
        const msg = {
          id: "art-1",
          role: "assistant" as const,
          label: "Article",
          order: 0,
          blocks: [{ type: "markdown" as const, value: "# 示例文章\n\n正文内容" }]
        };
        return {
          parsed: { source: "dom", provider: "web", contentKind: "article", title: "示例文章", messages: [msg] },
          response: {
            url,
            title: "示例文章",
            source: "dom",
            provider: "web",
            summaries: [{ id: "art-1", role: "assistant", label: "Article", order: 0, excerpt: "# 示例文章" }],
            messageIds: ["art-1"]
          }
        };
      }
    };

    const registry = new BrowserAdapterRegistry([chatgptBrowserAdapter]);
    registry.register(mockWebAdapter);

    const doc = documentFrom("<article><h1>示例文章</h1></article>");
    const result = await readPageAsync(doc, "https://docs.example.com/guide", { registry });
    expect("errorCode" in result.response).toBe(false);
    if (!("errorCode" in result.response)) {
      expect(result.response.provider).toBe("web");
      expect(result.response.title).toBe("示例文章");
    }

    const fullDocRes = await handlePageRequestAsync(
      { type: "EXPORT_PREVIEW", format: "full-document" },
      doc,
      "https://docs.example.com/guide",
      undefined,
      registry
    ) as { ok: true; document: { provider?: string; contentKind?: string; title: string } };

    expect(fullDocRes.ok).toBe(true);
    expect(fullDocRes.document.provider).toBe("web");
    expect(fullDocRes.document.contentKind).toBe("article");
    expect(fullDocRes.document.title).toBe("示例文章");

    expect(registry.getUnsupportedMessage()).toContain("chatgpt.com");
    expect(registry.getUnsupportedMessage()).toContain("docs.example.com");
  });
});
