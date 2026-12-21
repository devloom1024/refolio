import { useCallback, useEffect, useState } from "react";

export type StudioView = "projects" | "create-project" | "project-details" | "editor" | "sources" | "site" | "settings";

export type StudioRoute =
  | { view: "projects" }
  | { view: "create-project"; sourceIds?: string[] }
  | { view: "project-details"; projectId: string }
  | { view: "editor"; projectId: string }
  | { view: "sources"; sourceId?: string }
  | { view: "site" }
  | { view: "settings" };

export function parseStudioHash(hash: string): StudioRoute {
  const cleaned = hash.replace(/^#\/?/, "").trim();
  if (!cleaned || cleaned === "projects") {
    return { view: "projects" };
  }

  const parts = cleaned.split("/").filter(Boolean).map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  });

  const [head, second] = parts;
  if (head === "create-project") {
    const sourceIds = parts.slice(1);
    return sourceIds.length ? { view: "create-project", sourceIds } : { view: "create-project" };
  }
  if (head === "projects" && second) {
    if (parts[2] === "details") return { view: "project-details", projectId: second };
    return { view: "editor", projectId: second };
  }
  if (head === "sources") {
    return second ? { view: "sources", sourceId: second } : { view: "sources" };
  }
  if (head === "site") {
    return { view: "site" };
  }
  if (head === "settings") {
    return { view: "settings" };
  }
  return { view: "projects" };
}

export function formatStudioHash(route: StudioRoute): string {
  switch (route.view) {
    case "projects":
      return "#/projects";
    case "create-project":
      return ["#/create-project", ...(route.sourceIds || []).map(encodeURIComponent)].join("/");
    case "project-details":
      return `#/projects/${encodeURIComponent(route.projectId)}/details`;
    case "editor":
      return `#/projects/${encodeURIComponent(route.projectId)}`;
    case "sources":
      return route.sourceId ? `#/sources/${encodeURIComponent(route.sourceId)}` : "#/sources";
    case "site":
      return "#/site";
    case "settings":
      return "#/settings";
  }
}

export function getRouteDocumentTitle(route: StudioRoute, activeProjectTitle?: string): string {
  switch (route.view) {
    case "projects":
      return "项目库 | Refolio Studio";
    case "create-project":
      return "新建项目 | Refolio Studio";
    case "project-details":
      return "项目资料 | Refolio Studio";
    case "editor":
      return activeProjectTitle ? `${activeProjectTitle} | Refolio Studio` : "项目编辑 | Refolio Studio";
    case "sources":
      return "全局素材库 | Refolio Studio";
    case "site":
      return "站点与发布 | Refolio Studio";
    case "settings":
      return "连接与设置 | Refolio Studio";
  }
}

function readCurrentRoute(): StudioRoute {
  if (typeof window === "undefined") return { view: "projects" };
  return parseStudioHash(window.location.hash);
}

export function useStudioRoute() {
  const [route, setRoute] = useState<StudioRoute>(readCurrentRoute);

  useEffect(() => {
    const onHashChange = () => {
      const next = readCurrentRoute();
      setRoute((previous) => formatStudioHash(previous) === formatStudioHash(next) ? previous : next);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const navigate = useCallback((next: StudioRoute, options?: { replace?: boolean }) => {
    const targetHash = formatStudioHash(next);
    setRoute((previous) => formatStudioHash(previous) === targetHash ? previous : next);
    if (typeof window === "undefined") return;
    if (window.location.hash === targetHash) return;
    if (options?.replace) {
      window.history.replaceState(null, "", targetHash);
    } else {
      window.location.hash = targetHash;
    }
  }, []);

  return { route, navigate };
}
