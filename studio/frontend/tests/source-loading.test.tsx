// @vitest-environment jsdom
import { StrictMode, act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { DEFAULT_SITE_CONFIG } from "@core/contracts";
import { createSourceConversation } from "@core/project";
import { App } from "../src/App";
import { loadStudioSnapshot } from "../src/storage/studio-db";

vi.mock("../src/storage/studio-db", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/storage/studio-db")>(),
  loadStudioSnapshot: vi.fn(),
}));

const emptySnapshot = {
  sources: [],
  projects: [],
  lastActiveProjectId: null,
  workspaceDir: "/tmp/ws",
  recentWorkspaces: [],
  siteConfig: { ...DEFAULT_SITE_CONFIG }
};

it("shows placeholders until the first library read confirms which sources exist", async () => {
  let finishLoad!: (snapshot: Awaited<ReturnType<typeof loadStudioSnapshot>>) => void;
  const snapshot = new Promise<Awaited<ReturnType<typeof loadStudioSnapshot>>>((resolve) => {
    finishLoad = resolve;
  });
  const load = vi.mocked(loadStudioSnapshot).mockReset().mockReturnValue(snapshot);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.history.replaceState(null, "", "#/sources");

  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<StrictMode><App /></StrictMode>));
    expect(load).toHaveBeenCalledTimes(1);
    expect(container.querySelector("[data-slot=skeleton]")).not.toBeNull();
    expect(container.textContent).not.toContain("还没有素材");

    const source = createSourceConversation({
      id: "loaded-source", title: "已经保存的素材", sourceUrl: "", source: "api-json",
      messages: [], assets: [], metadata: { messageCount: 0 },
    });
    await act(async () => finishLoad({ ...emptySnapshot, sources: [source] }));
    expect(container.querySelector(".studio-source-reader h2")?.textContent).toBe("已经保存的素材");
    expect(container.querySelector("[data-slot=skeleton]")).toBeNull();
    expect(container.textContent).not.toContain("还没有素材");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("offers a retry after a library error and shows the empty state after a successful empty read", async () => {
  const load = vi.mocked(loadStudioSnapshot).mockReset()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(emptySnapshot);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.history.replaceState(null, "", "#/sources");

  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<App />));
    expect(container.textContent).toContain("素材库加载失败");
    expect(container.textContent).not.toContain("还没有素材");

    const retry = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "重试");
    expect(retry).toBeDefined();
    await act(async () => retry!.click());
    expect(load).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("还没有素材");
    expect(container.textContent).not.toContain("素材库加载失败");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
