// @vitest-environment jsdom
// @vitest-environment-options {"url":"wails://localhost/"}
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@refolio/ui/components/tooltip";
import { ProjectsTabBar } from "../src/components/ProjectsTabBar";
import { isMacDesktop, syncWindowAppearance } from "../src/lib/desktop-window";
import { applyColorScheme } from "../src/lib/theme";
import { createEmptyWorkspaceProject } from "../src/lib/workspace-project";

const emit = vi.hoisted(() => vi.fn());
vi.mock("/wails/runtime.js", () => ({ Events: { Emit: emit } }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("recognizes a Mac webview before backend startup and syncs each appearance", async () => {
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  expect(isMacDesktop()).toBe(true);
  syncWindowAppearance("system");
  applyColorScheme("dark", false);
  applyColorScheme("light", false);
  await vi.waitFor(() => expect(emit).toHaveBeenCalledTimes(3));
  expect(emit.mock.calls).toEqual([
    ["studio:appearance", "system"],
    ["studio:appearance", "dark"],
    ["studio:appearance", "light"]
  ]);
});

it.each([["https:", "MacIntel"], ["http:", "MacIntel"], ["wails:", "Linux"]])(
  "does not enable Mac window controls on %s %s",
  (protocol, platform) => {
    vi.stubGlobal("window", { location: { protocol } });
    vi.stubGlobal("navigator", { platform });
    expect(isMacDesktop()).toBe(false);
  }
);

it("keeps the gap between project tabs draggable and double-click rename inside the tab", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const project = createEmptyWorkspaceProject("demo");
  try {
    await act(async () => root.render(
      <TooltipProvider>
        <ProjectsTabBar activeTab="all" openProjects={[project]} onSelectAllProjects={vi.fn()}
          onSelectProjectTab={vi.fn()} onCloseProjectTab={vi.fn()} onRenameProject={vi.fn()}
          onCreateNewProject={vi.fn()} />
      </TooltipProvider>
    ));
    const gap = container.querySelector(".studio-tabs-scroller")!;
    expect(gap.closest(".wails-drag-bar")).not.toBeNull();
    expect(gap.closest("[data-window-no-drag]")).toBeNull();
    const tab = gap.querySelector('button[title="demo"]')!;
    expect(tab.closest("[data-window-no-drag]")).not.toBeNull();
    await act(async () => { tab.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
    const input = gap.querySelector('input[aria-label="项目名称"]');
    expect(input?.closest("[data-window-no-drag]")).toBeTruthy();
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
