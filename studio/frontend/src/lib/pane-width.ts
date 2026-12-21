import { useCallback, useLayoutEffect, useRef, useState } from "react";

export const OUTLINE_PANE = { key: "refolio-studio-outline-width", min: 210, max: 360, initial: 256 };
export const EDITOR_PANEL = { key: "refolio-studio-editor-panel-width", min: 320, max: 480, initial: 352 };
export const SOURCE_PANE = { key: "refolio-studio-source-list-width", min: 240, max: 400 };
export const PAGE_TOC_PANE = { key: "refolio-studio-page-toc-width", min: 180, max: 320, initial: 216 };
export const PAGE_TOC_BODY_RESERVE = 820;

export const EDITOR_DOCK_MIN_WIDTH = 1080;
export const EDITOR_BODY_MIN_WIDTH = 480;

export function getPageTocMaxWidth(canvasWidth: number): number {
  if (!canvasWidth) return PAGE_TOC_PANE.max;
  return Math.max(PAGE_TOC_PANE.min, Math.min(PAGE_TOC_PANE.max, canvasWidth - PAGE_TOC_BODY_RESERVE));
}

export function clampPaneWidth(width: number, min: number, max: number) {
  return Math.min(max, Math.max(min, Math.round(width)));
}

export function getEditorPaneLayout(
  workspaceWidth: number,
  outlineOpen: boolean,
  panelDocked: boolean,
  outlinePreferred: number,
  panelPreferred: number
) {
  const sidebarBudget = workspaceWidth - EDITOR_BODY_MIN_WIDTH;
  const outlineCap = workspaceWidth ? Math.min(OUTLINE_PANE.max, Math.floor(workspaceWidth * 0.4)) : OUTLINE_PANE.max;
  const outlineMin = Math.min(OUTLINE_PANE.min, outlineCap);
  const outlineMaxWithRoom = panelDocked ? Math.min(outlineCap, sidebarBudget - EDITOR_PANEL.min) : outlineCap;
  const outlineWidth = outlineOpen ? clampPaneWidth(outlinePreferred, outlineMin, outlineMaxWithRoom) : 0;
  const panelMax = panelDocked ? Math.min(EDITOR_PANEL.max, sidebarBudget - outlineWidth) : EDITOR_PANEL.max;
  const panelWidth = panelDocked ? clampPaneWidth(panelPreferred, EDITOR_PANEL.min, panelMax) : 0;
  const outlineMax = panelDocked ? Math.min(outlineCap, sidebarBudget - panelWidth) : outlineCap;
  return { outlineWidth, outlineMin, outlineMax, panelWidth, panelMax };
}

export function usePaneContainerWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setWidth(Math.floor(element.getBoundingClientRect().width));
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  return { ref, width };
}

export function usePaneWidthPreference({ key, min, max }: { key: string; min: number; max: number }) {
  const [preferred, setPreferred] = useState<number | null>(() => {
    try {
      const value = Number(localStorage.getItem(key));
      if (Number.isFinite(value) && value >= min && value <= max) return value;
    } catch {
      // Width adjustments still work when storage is unavailable.
    }
    return null;
  });
  const [preview, setPreview] = useState<number | null>(null);

  const save = useCallback((width: number | null) => {
    setPreview(null);
    setPreferred(width);
    try {
      if (width === null) localStorage.removeItem(key);
      else localStorage.setItem(key, String(width));
    } catch {
      // Keep the width for the current view.
    }
  }, [key]);

  return { preferred, preview, setPreview, save };
}
