// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { DEFAULT_SITE_CONFIG } from "@core/contracts";
import { createSourceConversation } from "@core/project";
import { importStudioFile } from "../src/loaders/importer";
import { loadStudioSnapshot, saveSourcesToDb } from "../src/storage/studio-db";
import { useStudioStore } from "../src/state/useStudioStore";

vi.mock("../src/loaders/importer", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/loaders/importer")>(),
  importStudioFile: vi.fn()
}));

vi.mock("../src/storage/studio-db", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/storage/studio-db")>(),
  loadStudioSnapshot: vi.fn(),
  saveSourcesToDb: vi.fn()
}));

function source(id: string) {
  return createSourceConversation({
    id, title: id, sourceUrl: "", source: "api-json", messages: [], assets: [], metadata: { messageCount: 0 }
  });
}

it("keeps successful files and retries parsing failures", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const navigate = vi.fn();
  let store!: ReturnType<typeof useStudioStore>;
  function Harness() {
    store = useStudioStore({ view: "sources" }, navigate);
    return null;
  }

  const good = new File([], "good.json");
  const unreadable = new File([], "unreadable.json");
  const parse = vi.mocked(importStudioFile);
  const save = vi.mocked(saveSourcesToDb);
  parse.mockResolvedValueOnce({ kind: "sources", sources: [source("good")] })
    .mockRejectedValueOnce(new SyntaxError("invalid JSON"));
  save.mockResolvedValue(undefined);
  vi.mocked(loadStudioSnapshot).mockResolvedValue({
    projects: [],
    sources: [],
    lastActiveProjectId: null,
    workspaceDir: "/tmp/ws",
    recentWorkspaces: [],
    siteConfig: { ...DEFAULT_SITE_CONFIG }
  });

  try {
    await act(async () => root.render(<Harness />));
    await act(async () => {
      const batch = store.handleFiles([good, unreadable]);
      await store.handleFiles([new File([], "duplicate.json")]);
      await batch;
    });

    expect(parse.mock.calls.map(([file]) => file)).toEqual([good, unreadable]);
    expect(store.sourcesList.map(({ id }) => id)).toEqual(["good"]);
    expect(store.importReport?.succeeded).toBe(1);
    expect(store.importReport?.failures.map(({ file }) => file)).toEqual([unreadable]);

    parse.mockResolvedValueOnce({ kind: "sources", sources: [source("unreadable")] });
    await act(async () => { await store.retryFailedImports(); });

    expect(parse.mock.calls.map(([file]) => file)).toEqual([good, unreadable, unreadable]);
    expect(store.importReport).toBeNull();
    expect(store.sourcesList.map(({ id }) => id).sort()).toEqual(["good", "unreadable"]);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
