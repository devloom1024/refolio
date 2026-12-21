// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { createSourceConversation } from "@core/project";
import { TooltipProvider } from "@refolio/ui/components/tooltip";
import {
  createEmptyWorkspaceProject,
  hydrateMdxPage,
  insertSourceMessageIntoMdxPage,
  renamePageInWorkspaceProject,
  updatePageMdxInWorkspaceProject,
  type StudioMdxProject
} from "../src/lib/workspace-project";
import { EditorView } from "../src/views/EditorView";

function makeSampleProject(): StudioMdxProject {
  const base = createEmptyWorkspaceProject("MDX 测试项目", [], "mdx-demo");
  const rawMdx = `---
title: 注意力机制
summary: 核心笔记
---

# 注意力机制

## 数学公式

行内公式 $E = mc^2$。

## 实现要点

\`\`\`ts title="attn.ts"
export const d = 64;
\`\`\`
`;
  return {
    ...base,
    sections: [
      {
        id: "overview",
        title: "基础章节",
        pages: [hydrateMdxPage("attention", rawMdx)]
      }
    ]
  };
}

describe("Workspace MDX EditorView", () => {
  it("supports source/split/preview modes, live MDX editing, quick insert, and source insertion", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    const sampleSource = createSourceConversation({
      id: "src-1",
      title: "KV Cache 讨论",
      sourceUrl: "https://chatgpt.com/c/kv",
      source: "api-json",
      assets: [],
      metadata: { messageCount: 1 },
      messages: [
        {
          id: "m1",
          role: "assistant",
          label: "ChatGPT",
          order: 0,
          blocks: [{ type: "markdown", value: "KV Cache 通过缓存历史 Key/Value 加速自回归解码。" }]
        }
      ]
    });

    function Harness() {
      const [project, setProject] = useState<StudioMdxProject>(makeSampleProject);
      const [activePageId, setActivePageId] = useState<string | null>("attention");
      const [rightPanelMode, setRightPanelMode] = useState<"closed" | "insert-sources">("closed");
      const [outlineOpen, setOutlineOpen] = useState(true);

      return (
        <TooltipProvider>
          <EditorView
            project={project}
            sourcesList={[sampleSource]}
            activePageId={activePageId}
            rightPanelMode={rightPanelMode}
            saveState="saved"
            lastSavedAt={new Date()}
            outlineOpen={outlineOpen}
            onToggleOutline={() => setOutlineOpen((v) => !v)}
            onChangeRightPanelMode={setRightPanelMode}
            onOpenExportModal={() => {}}
            onSelectPage={setActivePageId}
            onAddSection={() => {}}
            onRenameSection={() => {}}
            onToggleSectionCollapsed={() => {}}
            onReorderSection={() => {}}
            onDeleteSection={() => {}}
            onAddPage={() => {}}
            onRenamePage={(slug, title) => setProject((p) => renamePageInWorkspaceProject(p, slug, title).project)}
            onUpdatePageMdx={(slug, raw) => setProject((p) => updatePageMdxInWorkspaceProject(p, slug, raw).project)}
            onDeletePage={() => {}}
            onMovePage={() => {}}
            onAddFirstSection={() => {}}
            onAddMessageToCurrentPage={(src, msgId) => {
              setProject((p) => insertSourceMessageIntoMdxPage(p, activePageId || "attention", src, msgId)?.project || p);
            }}
            onAddMessageAsNewPage={() => {}}
            onOpenQuickInit={() => {}}
            onOpenSourceInLibrary={() => {}}
            onTriggerImport={() => {}}
          />
        </TooltipProvider>
      );
    }

    try {
      await act(async () => root.render(<Harness />));

      // Default split mode shows both MDX textarea and live HTML preview
      const textarea = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="MDX 源码编辑器"]');
      expect(textarea).not.toBeNull();
      expect(container.querySelector(".studio-mdx-preview")).not.toBeNull();
      expect(container.querySelector('aside[aria-label="本页目录"]')).not.toBeNull();
      expect(container.textContent).toContain("数学公式");
      expect(container.textContent).toContain("attn.ts · ts");

      // Toggle PageOutline TOC off and back on (animated dock pane stays mounted with aria-hidden)
      const tocToggleBtn = container.querySelector<HTMLButtonElement>('button[aria-label="隐藏本页目录"]');
      expect(tocToggleBtn).not.toBeNull();
      await act(async () => tocToggleBtn!.click());
      expect(container.querySelector('aside[aria-label="本页目录"]')?.getAttribute("aria-hidden")).toBe("true");
      const tocShowBtn = container.querySelector<HTMLButtonElement>('button[aria-label="显示本页目录"]');
      expect(tocShowBtn).not.toBeNull();
      await act(async () => tocShowBtn!.click());
      expect(container.querySelector('aside[aria-label="本页目录"]')?.getAttribute("aria-hidden")).toBeNull();

      // Quick insert toolbar actions (Table + Bold + Code block) update MDX and live preview
      const tableBtn = container.querySelector<HTMLButtonElement>('button[aria-label="表格"]');
      expect(tableBtn).not.toBeNull();
      await act(async () => tableBtn!.click());
      expect(textarea!.value).toContain("| 列 1 | 列 2 | 列 3 |");
      expect(container.querySelector(".studio-mdx-preview table")).not.toBeNull();

      const boldBtn = container.querySelector<HTMLButtonElement>('button[aria-label="加粗"]');
      expect(boldBtn).not.toBeNull();
      await act(async () => boldBtn!.click());
      expect(textarea!.value).toContain("| **列 1** |");

      // Switch to pure preview mode hides textarea and quick insert bar
      const previewBtn = container.querySelector<HTMLButtonElement>('button[aria-label="纯阅读预览模式"]');
      expect(previewBtn).not.toBeNull();
      await act(async () => previewBtn!.click());
      expect(container.querySelector('textarea[aria-label="MDX 源码编辑器"]')).toBeNull();
      expect(container.querySelector(".studio-mdx-preview")).not.toBeNull();

      // Switch to pure source mode hides preview
      const sourceBtn = container.querySelector<HTMLButtonElement>('button[aria-label="MDX 源码模式"]');
      await act(async () => sourceBtn!.click());
      expect(container.querySelector('textarea[aria-label="MDX 源码编辑器"]')).not.toBeNull();
      expect(container.querySelector(".studio-mdx-preview")).toBeNull();
    } finally {
      await act(async () => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });
});
