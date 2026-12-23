// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_SITE_CONFIG } from "@core/contracts";
import { createEmptyWorkspaceProject } from "../src/lib/workspace-project";
import { useStudioStore } from "../src/state/useStudioStore";
import {
  deleteProjectFromDb, deleteSourceFromDb, deleteWorkspacePage, loadStudioSnapshot, saveWorkspacePage
} from "../src/storage/studio-db";

vi.mock("../src/storage/studio-db", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/storage/studio-db")>(),
  loadStudioSnapshot: vi.fn(),
  saveWorkspacePage: vi.fn(async () => {}),
  saveWorkspaceProjectConfig: vi.fn(async () => {}),
  deleteProjectFromDb: vi.fn(async () => {}),
  deleteSourceFromDb: vi.fn(async () => {}),
  deleteWorkspacePage: vi.fn(async () => {})
}));

const raw = "![shared](../../assets/0123456789abcdef.png)";
let root: ReturnType<typeof createRoot>;
let store: ReturnType<typeof useStudioStore>;

async function openEditor() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  root = createRoot(document.createElement("div"));
  const navigate = vi.fn();
  const route = { view: "editor", projectId: "demo" } as const;
  function Harness() {
    store = useStudioStore(route, navigate);
    return null;
  }
  vi.mocked(loadStudioSnapshot).mockResolvedValue({
    projects: [createEmptyWorkspaceProject("demo")],
    sources: [],
    lastActiveProjectId: "demo",
    workspaceDir: "/tmp/ws",
    recentWorkspaces: [],
    siteConfig: { ...DEFAULT_SITE_CONFIG }
  });
  await act(async () => root.render(<Harness />));
  await act(async () => store.handleUpdatePageMdx("intro", raw));
}

afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("persists pending MDX references before deleting a source and retries failed saves", async () => {
  await openEditor();
  vi.mocked(saveWorkspacePage).mockRejectedValueOnce(new Error("write failed"));
  await act(async () => store.handleDeleteSource("source"));
  expect(deleteSourceFromDb).not.toHaveBeenCalled();
  await act(async () => store.handleDeleteSource("source"));
  expect(saveWorkspacePage).toHaveBeenCalledWith("demo", "intro", raw);
  expect(saveWorkspacePage).toHaveBeenCalledTimes(2);
  expect(deleteSourceFromDb).toHaveBeenCalledWith("source");
  expect(vi.mocked(saveWorkspacePage).mock.invocationCallOrder[1])
    .toBeLessThan(vi.mocked(deleteSourceFromDb).mock.invocationCallOrder[0]!);
});

it.each(["page", "section", "project"])("cancels pending page writes when deleting a %s", async (kind) => {
  await openEditor();
  await act(async () => {
    if (kind === "project") await store.handleDeleteProject("demo");
    if (kind === "section") await store.handleDeleteSection("overview");
    if (kind === "page") await store.handleDeletePage("intro");
    await vi.advanceTimersByTimeAsync(500);
  });
  expect(saveWorkspacePage).not.toHaveBeenCalled();
  if (kind === "project") expect(deleteProjectFromDb).toHaveBeenCalledWith("demo");
  else expect(deleteWorkspacePage).toHaveBeenCalledWith("demo", "intro");
});

it("waits for an in-flight write before deleting the page", async () => {
  await openEditor();
  let complete!: () => void;
  vi.mocked(saveWorkspacePage).mockReturnValueOnce(new Promise<void>((resolve) => { complete = resolve; }));
  await act(async () => { await vi.advanceTimersByTimeAsync(360); });
  expect(saveWorkspacePage).toHaveBeenCalledOnce();
  await act(async () => {
    store.handleUpdatePageMdx("intro", raw + " more");
    const deletion = store.handleDeletePage("intro");
    await vi.advanceTimersByTimeAsync(1);
    expect(deleteWorkspacePage).not.toHaveBeenCalled();
    complete();
    await deletion;
  });
  expect(deleteWorkspacePage).toHaveBeenCalledWith("demo", "intro");
  expect(saveWorkspacePage).toHaveBeenCalledOnce();
});
