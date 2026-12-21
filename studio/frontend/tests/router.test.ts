import { describe, expect, it } from "vitest";
import { formatStudioHash, getRouteDocumentTitle, parseStudioHash } from "../src/router";

describe("Studio Hash 路由解析与格式化", () => {
  it("空 hash 或未知路径默认回落到项目库首页", () => {
    expect(parseStudioHash("")).toEqual({ view: "projects" });
    expect(parseStudioHash("#/")).toEqual({ view: "projects" });
    expect(parseStudioHash("#/projects")).toEqual({ view: "projects" });
    expect(parseStudioHash("#/unknown/path")).toEqual({ view: "projects" });
  });

  it("正确解析并往返格式化所有多视图路由", () => {
    const routes = [
      { view: "projects" as const },
      { view: "create-project" as const },
      { view: "create-project" as const, sourceIds: ["src/with space", "另一个会话"] },
      { view: "project-details" as const, projectId: "proj/with space" },
      { view: "editor" as const, projectId: "proj-123" },
      { view: "sources" as const },
      { view: "sources" as const, sourceId: "src/with space" },
      { view: "site" as const },
      { view: "settings" as const }
    ];

    for (const route of routes) {
      const hash = formatStudioHash(route);
      expect(parseStudioHash(hash)).toEqual(route);
    }
  });

  it("按视图生成唯一页面标题", () => {
    expect(getRouteDocumentTitle({ view: "projects" })).toBe("项目库 | Refolio Studio");
    expect(getRouteDocumentTitle({ view: "create-project" })).toBe("新建项目 | Refolio Studio");
    expect(getRouteDocumentTitle({ view: "project-details", projectId: "p1" })).toBe("项目资料 | Refolio Studio");
    expect(getRouteDocumentTitle({ view: "editor", projectId: "p1" }, "量子力学导论")).toBe("量子力学导论 | Refolio Studio");
    expect(getRouteDocumentTitle({ view: "sources" })).toBe("全局素材库 | Refolio Studio");
    expect(getRouteDocumentTitle({ view: "site" })).toBe("站点与发布 | Refolio Studio");
    expect(getRouteDocumentTitle({ view: "settings" })).toBe("连接与设置 | Refolio Studio");
  });
});
