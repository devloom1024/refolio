import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  AlertTriangle,
  Code,
  FilePlus2,
  ImagePlus,
  Images,
  Info,
  ListTree,
  Sigma,
  SlidersHorizontal,
  Sparkles,
  Upload
} from "lucide-react";
import type { InteractiveData } from "@core/contracts";
import { updateMdxFrontmatter } from "@core/mdx-document";
import { DilControlsProvider, DilRenderer } from "@refolio/core/dil";
import { shadcnDilControls } from "@refolio/ui/dil-controls";
import { renderMdxPageToHtml } from "@site/render-mdx";
import { Button } from "@refolio/ui/components/button";
import { Checkbox } from "@refolio/ui/components/checkbox";
import { Input } from "@refolio/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@refolio/ui/components/popover";
import { Textarea } from "@refolio/ui/components/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@refolio/ui/components/tooltip";
import type { PageHeadingItem } from "../lib/page-outline";
import {
  clampPaneWidth,
  PAGE_TOC_PANE,
  usePaneContainerWidth,
  usePaneWidthPreference
} from "../lib/pane-width";
import { cn } from "../lib/utils";
import type { StudioMdxPage, StudioMdxProject, StudioMdxSection } from "../lib/workspace-project";
import { resolveWorkspaceAssetUrl, uploadAssetBytes } from "../storage/studio-db";
import type { EditorCanvasMode } from "./EditorToolbar";
import { PageOutline } from "./PageOutline";

type PageCanvasProps = {
  project: StudioMdxProject;
  activePage: StudioMdxPage | null;
  activeSection: StudioMdxSection | null;
  mode: EditorCanvasMode;
  toolbar?: ReactNode;
  sourceCount: number;
  onUpdatePageMdx: (pageSlug: string, nextRawMdx: string) => void;
  onRenamePage: (pageSlug: string, title: string) => void;
  onAddFirstSection: () => void;
  onOpenQuickInit: () => void;
  onTriggerImport: () => void;
};

type SourceHeadingLine = {
  lineIndex: number;
  level: number;
  text: string;
};

type ScrollAnchor = {
  sourceY: number;
  previewY: number;
};

function extractSourceHeadingLines(rawMdx: string): SourceHeadingLine[] {
  const lines = rawMdx.replace(/\r\n/g, "\n").split("\n");
  const out: SourceHeadingLine[] = [];
  let i = 0;

  // Skip leading YAML frontmatter
  if (lines[0]?.trim() === "---") {
    i = 1;
    while (i < lines.length && lines[i]?.trim() !== "---") i += 1;
    i += 1;
  }

  let activeFence: string | null = null;
  for (; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim();
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      const marker = fenceMatch[1]![0]!;
      if (!activeFence) {
        activeFence = marker;
      } else if (activeFence === marker && trimmed.replace(new RegExp(`\\${marker}`, "g"), "") === "") {
        activeFence = null;
      }
      continue;
    }
    if (activeFence) continue;

    const headingMatch = /^(#{2,3})\s+(.+?)\s*#*$/.exec(trimmed);
    if (headingMatch) {
      out.push({
        lineIndex: i,
        level: headingMatch[1]!.length,
        text: headingMatch[2]!.trim()
      });
    }
  }
  return out;
}

function estimateLineVisualUnits(line: string): number {
  let units = 0;
  for (let i = 0; i < line.length; i += 1) {
    const code = line.charCodeAt(i);
    // CJK / full-width characters take ~1.7x monospace ASCII glyph width
    units += code > 0x2e7f ? 1.7 : 1;
  }
  return units;
}

function computeSourceLineOffsets(rawMdx: string, textarea: HTMLTextAreaElement): number[] {
  const lines = rawMdx.replace(/\r\n/g, "\n").split("\n");
  const style = getComputedStyle(textarea);
  const padLeft = parseFloat(style.paddingLeft) || 0;
  const padRight = parseFloat(style.paddingRight) || 0;
  const padTop = parseFloat(style.paddingTop) || 0;
  const padBottom = parseFloat(style.paddingBottom) || 0;
  const fontSize = parseFloat(style.fontSize) || 13.5;
  const contentWidth = Math.max(120, textarea.clientWidth - padLeft - padRight);
  const charsPerVisualLine = Math.max(12, contentWidth / (fontSize * 0.6));

  const cumulative: number[] = new Array(lines.length + 1);
  cumulative[0] = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const visualLines = Math.max(1, Math.ceil(estimateLineVisualUnits(lines[i]!) / charsPerVisualLine));
    cumulative[i + 1] = cumulative[i]! + visualLines;
  }
  const totalVisual = Math.max(1, cumulative[lines.length]!);
  const scrollableContentHeight = Math.max(1, textarea.scrollHeight - padTop - padBottom);
  const pxPerVisualLine = scrollableContentHeight / totalVisual;

  return lines.map((_, idx) => padTop + cumulative[idx]! * pxPerVisualLine);
}

function escapeCssId(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, "\\$&");
}

function buildScrollAnchors(
  rawMdx: string,
  textarea: HTMLTextAreaElement,
  previewEl: HTMLDivElement,
  sourceHeadings: SourceHeadingLine[],
  renderedHeadings: PageHeadingItem[]
): ScrollAnchor[] {
  const sourceMax = Math.max(0, textarea.scrollHeight - textarea.clientHeight);
  const previewMax = Math.max(0, previewEl.scrollHeight - previewEl.clientHeight);
  const anchors: ScrollAnchor[] = [{ sourceY: 0, previewY: 0 }];

  if (sourceMax > 0 && previewMax > 0 && sourceHeadings.length > 0 && renderedHeadings.length > 0) {
    const lineOffsets = computeSourceLineOffsets(rawMdx, textarea);
    const previewRectTop = previewEl.getBoundingClientRect().top;
    const count = Math.min(sourceHeadings.length, renderedHeadings.length);

    for (let i = 0; i < count; i += 1) {
      const src = sourceHeadings[i]!;
      const rend = renderedHeadings[i]!;
      const targetEl = previewEl.querySelector<HTMLElement>(`#${escapeCssId(rend.id)}`);
      if (!targetEl) continue;

      const sourceY = Math.min(sourceMax, Math.max(0, (lineOffsets[src.lineIndex] ?? 0) - 16));
      const previewY = Math.min(
        previewMax,
        Math.max(0, targetEl.getBoundingClientRect().top - previewRectTop + previewEl.scrollTop - 20)
      );

      const prev = anchors[anchors.length - 1]!;
      if (sourceY > prev.sourceY + 2 && previewY > prev.previewY + 2) {
        anchors.push({ sourceY, previewY });
      }
    }
  }

  const last = anchors[anchors.length - 1]!;
  if (sourceMax > last.sourceY || previewMax > last.previewY) {
    anchors.push({ sourceY: sourceMax, previewY: previewMax });
  }
  return anchors;
}

function interpolateScroll(value: number, anchors: ScrollAnchor[], from: "sourceY" | "previewY"): number {
  const to = from === "sourceY" ? "previewY" : "sourceY";
  if (anchors.length < 2) return 0;
  const first = anchors[0]!;
  const last = anchors[anchors.length - 1]!;
  if (value <= first[from]) return first[to];
  if (value >= last[from]) return last[to];

  for (let i = 0; i < anchors.length - 1; i += 1) {
    const a = anchors[i]!;
    const b = anchors[i + 1]!;
    if (value >= a[from] && value <= b[from]) {
      const span = b[from] - a[from];
      if (span <= 0) return a[to];
      const ratio = (value - a[from]) / span;
      return a[to] + ratio * (b[to] - a[to]);
    }
  }
  return last[to];
}

function LiveMdxPreview({
  html,
  className
}: {
  html: string;
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const roots: Root[] = [];
    const islands = el.querySelectorAll<HTMLElement>(".site-dil-island");
    islands.forEach((island) => {
      const payloadScript = island.querySelector<HTMLScriptElement>("script.site-dil-payload");
      if (!payloadScript?.textContent) return;
      try {
        const parsed = JSON.parse(payloadScript.textContent) as {
          title?: string;
          interactive?: InteractiveData;
        };
        if (!parsed?.interactive) return;
        const mount = document.createElement("div");
        mount.className = "site-dil-mounted";
        island.innerHTML = "";
        island.appendChild(mount);
        const root = createRoot(mount);
        root.render(
          <DilControlsProvider controls={shadcnDilControls}>
            <DilRenderer interactive={parsed.interactive} />
          </DilControlsProvider>
        );
        roots.push(root);
      } catch {
        // Leave fallback visible if payload JSON is malformed.
      }
    });

    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const copyBtn = target?.closest<HTMLButtonElement>("[data-copy-code]");
      if (copyBtn) {
        const codeText = copyBtn.closest(".site-code-block")?.querySelector("pre code")?.textContent || "";
        if (codeText && navigator.clipboard?.writeText) {
          void navigator.clipboard.writeText(codeText).then(() => {
            const orig = copyBtn.textContent;
            copyBtn.textContent = "已复制";
            setTimeout(() => {
              copyBtn.textContent = orig || "复制";
            }, 1500);
          });
        }
      }
    };

    el.addEventListener("click", onClick);
    return () => {
      el.removeEventListener("click", onClick);
      for (const root of roots) {
        queueMicrotask(() => root.unmount());
      }
    };
  }, [html]);

  return (
    <div
      ref={containerRef}
      className={cn("site-prose studio-mdx-preview", className)}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

export function PageCanvas({
  project,
  activePage,
  activeSection: _activeSection,
  mode,
  toolbar,
  sourceCount,
  onUpdatePageMdx,
  onRenamePage,
  onAddFirstSection,
  onOpenQuickInit,
  onTriggerImport
}: PageCanvasProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const { ref: canvasRef, width: canvasWidth } = usePaneContainerWidth();
  const tocPreference = usePaneWidthPreference(PAGE_TOC_PANE);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [uploadingImage, setUploadingImage] = useState(false);
  const [tocOpen, setTocOpen] = useState(true);
  const syncLockRef = useRef<{ owner: "editor" | "preview" | "toc" | null; until: number }>({
    owner: null,
    until: 0
  });
  const syncRafRef = useRef(0);

  useEffect(() => {
    setEditingTitle(false);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    if (textareaRef.current) textareaRef.current.scrollTop = 0;
  }, [activePage?.slug]);

  useEffect(() => () => {
    if (syncRafRef.current) cancelAnimationFrame(syncRafRef.current);
  }, []);

  const rendered = useMemo(() => {
    if (!activePage) return null;
    return renderMdxPageToHtml(activePage.rawMdx, {
      fileSlug: activePage.slug,
      pageTitle: activePage.title,
      resolveAsset: (canonical) => resolveWorkspaceAssetUrl(canonical),
      resolveWidget: (widgetPath) => project.widgets[widgetPath]
    });
  }, [activePage, project.widgets]);

  const pageHeadings = useMemo<PageHeadingItem[]>(() => {
    if (!rendered) return [];
    return rendered.headings.map((h) => ({
      id: h.id,
      blockId: "mdx",
      headingIndexInBlock: 0,
      level: h.level,
      depth: (h.level === 2 ? 0 : 1) as 0 | 1 | 2,
      text: h.text
    }));
  }, [rendered]);

  const sourceHeadings = useMemo(
    () => (activePage ? extractSourceHeadingLines(activePage.rawMdx) : []),
    [activePage?.rawMdx]
  );

  const hasOutline = pageHeadings.length >= 2;
  const minCanvasForToc = mode === "split" ? 880 : 720;
  const canShowOutline = hasOutline && (canvasWidth === 0 || canvasWidth >= minCanvasForToc);
  const showOutline = tocOpen && canShowOutline;
  const tocBodyReserve = mode === "split" ? 680 : 520;
  const tocMax = canvasWidth
    ? Math.max(PAGE_TOC_PANE.min, Math.min(PAGE_TOC_PANE.max, canvasWidth - tocBodyReserve))
    : PAGE_TOC_PANE.max;
  const tocWidth = clampPaneWidth(tocPreference.preview ?? tocPreference.preferred ?? PAGE_TOC_PANE.initial, PAGE_TOC_PANE.min, tocMax);

  const syncScrollFrom = useCallback((origin: "editor" | "preview") => {
    if (mode !== "split" || !activePage) return;
    const ta = textareaRef.current;
    const preview = scrollRef.current;
    if (!ta || !preview) return;

    const now = performance.now();
    const lock = syncLockRef.current;
    if (lock.owner && lock.owner !== origin && now < lock.until) {
      return;
    }

    syncLockRef.current = { owner: origin, until: now + 140 };
    if (syncRafRef.current) cancelAnimationFrame(syncRafRef.current);
    syncRafRef.current = requestAnimationFrame(() => {
      syncRafRef.current = 0;
      const anchors = buildScrollAnchors(activePage.rawMdx, ta, preview, sourceHeadings, pageHeadings);
      if (origin === "preview") {
        ta.scrollTop = interpolateScroll(preview.scrollTop, anchors, "previewY");
      } else {
        preview.scrollTop = interpolateScroll(ta.scrollTop, anchors, "sourceY");
      }
    });
  }, [activePage, mode, pageHeadings, sourceHeadings]);

  const handleTocJump = useCallback((item: PageHeadingItem) => {
    if (!activePage) return;
    const ta = textareaRef.current;
    if (!ta) return;
    const idx = pageHeadings.findIndex((h) => h.id === item.id);
    const srcHeading = idx >= 0 ? sourceHeadings[idx] : undefined;
    if (!srcHeading) return;
    const offsets = computeSourceLineOffsets(activePage.rawMdx, ta);
    const targetY = Math.max(0, (offsets[srcHeading.lineIndex] ?? 0) - 16);
    // Lock scroll sync briefly so smooth preview scrolling doesn't jitter the editor pane
    syncLockRef.current = { owner: "toc", until: performance.now() + 550 };
    ta.scrollTop = targetY;
  }, [activePage, pageHeadings, sourceHeadings]);

  const insertSnippet = useCallback((snippet: string) => {
    if (!activePage) return;
    const ta = textareaRef.current;
    const raw = activePage.rawMdx;
    if (!ta) {
      const sep = raw.endsWith("\n\n") ? "" : (raw.endsWith("\n") ? "\n" : "\n\n");
      onUpdatePageMdx(activePage.slug, `${raw}${sep}${snippet}\n`);
      return;
    }
    const start = ta.selectionStart ?? raw.length;
    const end = ta.selectionEnd ?? raw.length;
    const before = raw.slice(0, start);
    const after = raw.slice(end);
    const lead = before.length === 0 || before.endsWith("\n\n") ? "" : (before.endsWith("\n") ? "\n" : "\n\n");
    const trail = after.startsWith("\n") || after.length === 0 ? "\n" : "\n\n";
    const next = `${before}${lead}${snippet}${trail}${after}`;
    onUpdatePageMdx(activePage.slug, next);
    const nextCursor = before.length + lead.length + snippet.length;
    requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(nextCursor, nextCursor);
    });
  }, [activePage, onUpdatePageMdx]);

  const handleUploadImage = async (file: File) => {
    if (!activePage) return;
    setUploadingImage(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const uploaded = await uploadAssetBytes(bytes, file.type || "image/png");
      const alt = file.name.replace(/\.[^.]+$/, "").replace(/[\[\]\r\n]/g, " ").trim() || "图片";
      insertSnippet(`![${alt}](../../${uploaded.path})`);
    } finally {
      setUploadingImage(false);
    }
  };

  const commitTitle = () => {
    if (activePage && titleDraft.trim() && titleDraft.trim() !== activePage.title) {
      onRenamePage(activePage.slug, titleDraft.trim());
    }
    setEditingTitle(false);
  };

  const updateFrontmatterField = (patch: { summary?: string; draft?: boolean; tags?: string[] }) => {
    if (!activePage) return;
    const next = updateMdxFrontmatter(activePage.rawMdx, {
      ...patch,
      updatedAt: new Date().toISOString()
    });
    onUpdatePageMdx(activePage.slug, next);
  };

  if (!activePage) {
    return (
      <div className="flex min-h-0 flex-1 flex-col bg-background">
        {toolbar && (
          <div className="flex h-11 shrink-0 items-center justify-end border-b border-(--studio-chrome-border) px-4">
            <div className="flex shrink-0 items-center gap-1.5">
          {hasOutline && (
            <Tooltip>
              <TooltipTrigger render={
                <Button
                  type="button"
                  variant={showOutline ? "secondary" : "ghost"}
                  size="icon-sm"
                  aria-label={showOutline ? "隐藏本页目录" : "显示本页目录"}
                  aria-pressed={showOutline}
                  disabled={!canShowOutline}
                  onClick={() => setTocOpen((v) => !v)}
                />
              }>
                <ListTree className="size-3.5" aria-hidden="true" />
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {canShowOutline ? (showOutline ? "隐藏本页目录" : "显示本页目录") : "窗口较窄，拉宽后可显示本页目录"}
              </TooltipContent>
            </Tooltip>
          )}
          {toolbar}
        </div>
          </div>
        )}
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
          <div className="max-w-md space-y-2">
            <h2 className="text-lg font-semibold text-foreground">开始组织你的 MDX 教程</h2>
            <p className="text-sm text-muted-foreground">
              每个页面都是项目目录下的标准 <code className="rounded bg-muted px-1 py-0.5 text-xs">.mdx</code> 文件，支持 Git 版本管理与一键构建静态站点。
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {sourceCount > 0 ? (
              <Button type="button" onClick={onOpenQuickInit}>
                <Sparkles data-icon="inline-start" aria-hidden="true" />
                从素材库快速建页
              </Button>
            ) : (
              <Button type="button" onClick={onTriggerImport}>
                <Upload data-icon="inline-start" aria-hidden="true" />
                导入素材包
              </Button>
            )}
            <Button type="button" variant="outline" onClick={onAddFirstSection}>
              <FilePlus2 data-icon="inline-start" aria-hidden="true" />
              新建空白页面
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const frontmatter = rendered?.parsed.frontmatter;
  const syntaxError = rendered?.parsed.mdxSyntaxError;

  return (
    <div ref={canvasRef} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/avif,image/svg+xml"
        className="sr-only"
        aria-label="上传图片到全局 assets 目录"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleUploadImage(file);
          e.target.value = "";
        }}
      />

      {/* Minimal Page Header Bar */}
      <header className="flex min-h-11 shrink-0 items-center justify-between gap-3 border-b border-(--studio-chrome-border) px-4 py-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {editingTitle ? (
            <Input
              autoFocus
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitTitle();
                } else if (e.key === "Escape") {
                  setEditingTitle(false);
                }
              }}
              aria-label="编辑页面标题"
              className="h-7 max-w-md text-sm font-semibold"
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                setTitleDraft(activePage.title);
                setEditingTitle(true);
              }}
              title="点击编辑页面标题"
              className="truncate rounded px-1 py-0.5 text-left text-sm font-semibold text-foreground hover:bg-muted/70 focus-visible:outline-2 focus-visible:outline-ring"
            >
              {activePage.title}
            </button>
          )}

          <Popover>
            <Tooltip>
              <TooltipTrigger render={
                <PopoverTrigger render={
                  <Button variant="ghost" size="icon-sm" aria-label="页面 Frontmatter 属性" />
                }>
                  <SlidersHorizontal className="size-3.5 text-muted-foreground" aria-hidden="true" />
                </PopoverTrigger>
              } />
              <TooltipContent side="bottom">页面属性（Frontmatter）</TooltipContent>
            </Tooltip>
            <PopoverContent align="start" className="w-80 space-y-3 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">页面属性</span>
                <code className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                  {activePage.slug}.mdx
                </code>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="mdx-fm-summary" className="text-xs text-muted-foreground">摘要</label>
                <Textarea
                  id="mdx-fm-summary"
                  rows={2}
                  value={frontmatter?.summary || ""}
                  onChange={(e) => updateFrontmatterField({ summary: e.target.value || undefined })}
                  placeholder="用于站点目录摘要与 SEO 描述"
                  className="text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="mdx-fm-tags" className="text-xs text-muted-foreground">标签（逗号分隔）</label>
                <Input
                  id="mdx-fm-tags"
                  value={(frontmatter?.tags || []).join(", ")}
                  onChange={(e) => {
                    const tags = e.target.value.split(/[,，]/).map((t) => t.trim()).filter(Boolean);
                    updateFrontmatterField({ tags: tags.length > 0 ? tags : undefined });
                  }}
                  placeholder="llm, transformer"
                  className="h-8 text-xs"
                />
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-xs">
                <Checkbox
                  checked={Boolean(frontmatter?.draft)}
                  onCheckedChange={(checked) => updateFrontmatterField({ draft: Boolean(checked) })}
                />
                <span>标记为草稿（不发布到静态站点）</span>
              </label>
            </PopoverContent>
          </Popover>

          {syntaxError && (
            <span
              role="status"
              title={syntaxError.message}
              className="inline-flex shrink-0 items-center gap-1 rounded-md bg-amber-500/12 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300"
            >
              <AlertTriangle className="size-3" aria-hidden="true" />
              MDX 语法提示{syntaxError.line ? `（第 ${syntaxError.line} 行）` : ""}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {hasOutline && (
            <Tooltip>
              <TooltipTrigger render={
                <Button
                  type="button"
                  variant={showOutline ? "secondary" : "ghost"}
                  size="icon-sm"
                  aria-label={showOutline ? "隐藏本页目录" : "显示本页目录"}
                  aria-pressed={showOutline}
                  disabled={!canShowOutline}
                  onClick={() => setTocOpen((v) => !v)}
                />
              }>
                <ListTree className="size-3.5" aria-hidden="true" />
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {canShowOutline ? (showOutline ? "隐藏本页目录" : "显示本页目录") : "窗口较窄，拉宽后可显示本页目录"}
              </TooltipContent>
            </Tooltip>
          )}
          {toolbar}
        </div>
      </header>

      {/* Subtle Quick Insert Bar (in Source / Split modes) */}
      {mode !== "preview" && (
        <div
          role="toolbar"
          aria-label="快捷插入 MDX 组件"
          className="flex shrink-0 flex-wrap items-center gap-1 border-b border-(--studio-chrome-border) px-4 py-1"
        >
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => insertSnippet('<Callout type="tip" title="提示">\n  在这里补充重点说明。\n</Callout>')}
          >
            <Info data-icon="inline-start" aria-hidden="true" />
            提示块
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={uploadingImage}
            onClick={() => imageInputRef.current?.click()}
          >
            <ImagePlus data-icon="inline-start" aria-hidden="true" />
            {uploadingImage ? "上传中…" : "图片"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => insertSnippet('<ImageGallery layout="bento" caption="图集说明">\n  <Image src="../../assets/placeholder.png" alt="图片 1" />\n</ImageGallery>')}
          >
            <Images data-icon="inline-start" aria-hidden="true" />
            图集
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => insertSnippet("$$\nE = mc^2\n$$")}
          >
            <Sigma data-icon="inline-start" aria-hidden="true" />
            公式
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => insertSnippet('```ts title="example.ts"\n// code\n```')}
          >
            <Code data-icon="inline-start" aria-hidden="true" />
            代码块
          </Button>
        </div>
      )}

      {/* Main Content Area: Source / Split / Preview */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {mode !== "preview" && (
          <div className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col",
            mode === "split" && "border-e border-(--studio-chrome-border)"
          )}>
            <textarea
              ref={textareaRef}
              value={activePage.rawMdx}
              onChange={(e) => onUpdatePageMdx(activePage.slug, e.target.value)}
              onScroll={() => syncScrollFrom("editor")}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) {
                  e.preventDefault();
                  const ta = e.currentTarget;
                  const start = ta.selectionStart;
                  const end = ta.selectionEnd;
                  const val = activePage.rawMdx;
                  const next = `${val.slice(0, start)}  ${val.slice(end)}`;
                  onUpdatePageMdx(activePage.slug, next);
                  requestAnimationFrame(() => {
                    ta.setSelectionRange(start + 2, start + 2);
                  });
                }
              }}
              spellCheck={false}
              aria-label="MDX 源码编辑器"
              placeholder="在此编写标准 Markdown 与 MDX 组件（<Callout>、<ImageGallery>、<DilWidget>）…"
              className="studio-scroll-region min-h-0 w-full flex-1 resize-none bg-background px-6 py-5 font-mono text-[13.5px] leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/60"
            />
          </div>
        )}

        {mode !== "source" && (
          <div
            ref={scrollRef}
            onScroll={() => syncScrollFrom("preview")}
            className="studio-scroll-region min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-6 sm:px-7"
          >
            <article className="mx-auto max-w-(--studio-reading-width)">
              <h1 className="mb-4 text-xl font-semibold tracking-tight text-foreground sm:text-[22px] sm:leading-[1.35]">
                {activePage.title}
              </h1>
              {rendered?.html ? (
                <LiveMdxPreview html={rendered.html} />
              ) : (
                <p className="text-sm text-muted-foreground">暂无正文内容，请在左侧开始写作或插入素材。</p>
              )}
            </article>
          </div>
        )}

        {canShowOutline && (
          <PageOutline
            open={showOutline}
            headings={pageHeadings}
            scrollContainerRef={scrollRef}
            width={tocWidth}
            onJumpToHeading={handleTocJump}
            divider={tocMax > PAGE_TOC_PANE.min ? {
              width: tocWidth,
              min: PAGE_TOC_PANE.min,
              max: tocMax,
              onPreview: tocPreference.setPreview,
              onSave: tocPreference.save
            } : undefined}
          />
        )}
      </div>
    </div>
  );
}
