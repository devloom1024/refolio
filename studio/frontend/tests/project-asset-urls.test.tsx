// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { PageBlock, SourceConversation, StudioProject } from "@core/contracts";
import { addPageToSection, createEmptyProject, renamePageInProject, updatePageBlockInProject } from "@core/project";
import { useProjectAssetUrls } from "../src/state/useProjectAssetUrls";

it("keeps preview URLs stable for text edits and updates them when an asset moves", async () => {
  const block: PageBlock = { id: "image", kind: "image", src: "assets/before.png", alt: "", assetHash: "a".repeat(64) };
  const { project, page } = addPageToSection(createEmptyProject(), "section", "Title", [block]);
  const sources: Record<string, SourceConversation> = {};
  let urls: Record<string, string> = {};

  function Probe({ value }: { value: StudioProject }) {
    urls = useProjectAssetUrls(value, sources);
    return null;
  }

  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(<Probe value={project} />));
    const initial = urls;
    expect(initial["assets/before.png"]).toContain(block.assetHash);

    const renamed = renamePageInProject(project, page.id, "New title");
    await act(async () => root.render(<Probe value={renamed} />));
    expect(urls).toBe(initial);

    const textEdited = updatePageBlockInProject(renamed, page.id, block.id, (current) =>
      current.kind === "image" ? { ...current, alt: "New description" } : current);
    await act(async () => root.render(<Probe value={textEdited} />));
    expect(urls).toBe(initial);

    const moved = updatePageBlockInProject(textEdited, page.id, block.id, (current) =>
      current.kind === "image" ? { ...current, src: "assets/after.png" } : current);
    await act(async () => root.render(<Probe value={moved} />));
    expect(urls["assets/after.png"]).toContain(block.assetHash);
    expect(urls["assets/before.png"]).toBeUndefined();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
