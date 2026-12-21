import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  AlertTriangle,
  Bold,
  CheckSquare,
  ChevronDown,
  Clipboard,
  Code,
  Copy,
  FileCode2,
  FilePlus2,
  Heading,
  ImagePlus,
  Images,
  Info,
  Italic,
  Link2,
  List,
  ListOrdered,
  ListTree,
  Minus,
  Plus,
  Quote,
  Scissors,
  Sigma,
  SlidersHorizontal,
  Sparkles,
  Table2,
  Upload
} from "lucide-react";
import type { InteractiveData } from "@core/contracts";
import { updateMdxFrontmatter } from "@core/mdx-document";
import { DilControlsProvider, DilRenderer } from "@refolio/core/dil";
import { shadcnDilControls } from "@refolio/ui/dil-controls";
import { renderMdxPageToHtml } from "@site/render-mdx";
import { Button } from "@refolio/ui/components/button";
import { Checkbox } from "@refolio/ui/components/checkbox";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger
} from "@refolio/ui/components/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from "@refolio/ui/components/dropdown-menu";
import { Input } from "@refolio/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@refolio/ui/components/popover";
import { Separator } from "@refolio/ui/components/separator";
import { Textarea } from "@refolio/ui/components/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@refolio/ui/components/tooltip";
import {
  applyHeadingLevel,
  insertBlockSnippet,
  insertFigureSnippet,
  insertGallerySnippet,
  insertLinkSyntax,
  insertOrWrapCallout,
  insertOrWrapCodeBlock,
  insertOrWrapMathBlock,
  insertTableSnippet,
  toggleLinePrefix,
  wrapInlineSyntax,
  type CalloutVariant,
  type TextEditResult
} from "../lib/mdx-edit-actions";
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
  const [contextHasSelection, setContextHasSelection] = useState(false);
  const contextSelectionRef = useRef<{ start: number; end: number } | null>(null);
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

  const applyTextEdit = useCallback((
    transform: (raw: string, start: number, end: number) => TextEditResult,
    explicitRange?: { start: number; end: number } | null
  ) => {
    if (!activePage) return;
    const ta = textareaRef.current;
    const raw = activePage.rawMdx;
    let start = explicitRange ? explicitRange.start : (ta?.selectionStart ?? raw.length);
    let end = explicitRange ? explicitRange.end : (ta?.selectionEnd ?? raw.length);
    // Avoid accidentally inserting above YAML frontmatter when clicking toolbar before focusing textarea
    if (!explicitRange && start === 0 && end === 0 && document.activeElement !== ta && /^---\r?\n/.test(raw)) {
      start = raw.length;
      end = raw.length;
    }
    const result = transform(raw, start, end);
    onUpdatePageMdx(activePage.slug, result.value);
    contextSelectionRef.current = null;
    if (ta) {
      requestAnimationFrame(() => {
        ta.focus({ preventScroll: true });
        ta.setSelectionRange(result.selectionStart, result.selectionEnd);
      });
    }
  }, [activePage, onUpdatePageMdx]);

  const handleUploadImage = useCallback(async (file: File, explicitRange?: { start: number; end: number } | null) => {
    if (!activePage) return;
    setUploadingImage(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const uploaded = await uploadAssetBytes(bytes, file.type || "image/png");
      const alt = file.name.replace(/\.[^.]+$/, "").replace(/[\[\]\r\n]/g, " ").trim() || "图片";
      applyTextEdit((raw, s, e) => insertBlockSnippet(raw, s, e, `![${alt}](../../${uploaded.path})`), explicitRange);
    } finally {
      setUploadingImage(false);
    }
  }, [activePage, applyTextEdit]);

  const handleEditorPaste = useCallback((event: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(event.clipboardData?.items || []);
    const imageItem = items.find((item) => item.kind === "file" && item.type.startsWith("image/"));
    const file = imageItem?.getAsFile() || Array.from(event.clipboardData?.files || []).find((f) => f.type.startsWith("image/"));
    if (!file) return;
    event.preventDefault();
    const ta = event.currentTarget;
    void handleUploadImage(file, { start: ta.selectionStart ?? 0, end: ta.selectionEnd ?? 0 });
  }, [handleUploadImage]);

  const handleEditorDrop = useCallback((event: DragEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.dataTransfer?.files || []);
    const imageFile = files.find((f) => f.type.startsWith("image/"));
    if (!imageFile) return;
    event.preventDefault();
    event.stopPropagation();
    const ta = event.currentTarget;
    void handleUploadImage(imageFile, { start: ta.selectionStart ?? ta.value.length, end: ta.selectionEnd ?? ta.value.length });
  }, [handleUploadImage]);

  const writeClipboardText = useCallback(async (text: string) => {
    if (!text) return;
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text).catch(() => {});
    }
  }, []);

  const handleContextCut = useCallback(() => {
    if (!activePage) return;
    const range = contextSelectionRef.current;
    const ta = textareaRef.current;
    const start = range?.start ?? ta?.selectionStart ?? 0;
    const end = range?.end ?? ta?.selectionEnd ?? 0;
    if (end <= start) return;
    const selected = activePage.rawMdx.slice(start, end);
    void writeClipboardText(selected);
    applyTextEdit((raw, s, e) => ({
      value: `${raw.slice(0, s)}${raw.slice(e)}`,
      selectionStart: s,
      selectionEnd: s
    }), { start, end });
  }, [activePage, applyTextEdit, writeClipboardText]);

  const handleContextCopy = useCallback(() => {
    if (!activePage) return;
    const range = contextSelectionRef.current;
    const ta = textareaRef.current;
    const start = range?.start ?? ta?.selectionStart ?? 0;
    const end = range?.end ?? ta?.selectionEnd ?? 0;
    if (end <= start) return;
    void writeClipboardText(activePage.rawMdx.slice(start, end));
  }, [activePage, writeClipboardText]);

  const handleContextPaste = useCallback(async () => {
    if (!activePage) return;
    const range = contextSelectionRef.current;
    const ta = textareaRef.current;
    const start = range?.start ?? ta?.selectionStart ?? activePage.rawMdx.length;
    const end = range?.end ?? ta?.selectionEnd ?? activePage.rawMdx.length;

    // Prefer pasted image from clipboard when available
    if (navigator.clipboard?.read) {
      try {
        const clipItems = await navigator.clipboard.read();
        for (const item of clipItems) {
          const imgType = item.types.find((t) => t.startsWith("image/"));
          if (imgType) {
            const blob = await item.getType(imgType);
            const ext = imgType.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "png";
            const file = new File([blob], `pasted.${ext}`, { type: imgType });
            await handleUploadImage(file, { start, end });
            return;
          }
        }
      } catch {
        // Fall back to readText when clipboard.read permission or API is unavailable
      }
    }

    if (navigator.clipboard?.readText) {
      try {
        const text = await navigator.clipboard.readText();
        if (text) {
          applyTextEdit((raw, s, e) => ({
            value: `${raw.slice(0, s)}${text}${raw.slice(e)}`,
            selectionStart: s + text.length,
            selectionEnd: s + text.length
          }), { start, end });
        }
      } catch {
        // Ignore clipboard read rejection
      }
    }
  }, [activePage, applyTextEdit, handleUploadImage]);

  const handleContextSelectAll = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    requestAnimationFrame(() => {
      ta.focus({ preventScroll: true });
      ta.select();
    });
  }, []);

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

      {/* Compact Grouped Formatting & MDX Insert Bar (in Source / Split modes) */}
      {mode !== "preview" && (
        <div
          role="toolbar"
          aria-label="快捷格式化与插入 MDX 组件"
          className="flex shrink-0 flex-wrap items-center gap-0.5 border-b border-(--studio-chrome-border) px-3 py-1"
        >
          {/* Group 1: Inline formatting & headings */}
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger render={
                <DropdownMenuTrigger render={
                  <Button type="button" variant="ghost" size="xs" aria-label="标题级别" className="gap-0.5 px-1.5" />
                }>
                  <Heading className="size-3.5" aria-hidden="true" />
                  <ChevronDown className="size-3 text-muted-foreground" aria-hidden="true" />
                </DropdownMenuTrigger>
              } />
              <TooltipContent side="bottom">标题级别</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="start" className="w-32 [&_[data-slot=dropdown-menu-item]]:text-xs">
              <DropdownMenuItem onClick={() => applyTextEdit((raw, s, e) => applyHeadingLevel(raw, s, e, 2))}>
                <span className="font-mono text-[11px] text-muted-foreground">H2</span>
                <span>二级标题</span>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => applyTextEdit((raw, s, e) => applyHeadingLevel(raw, s, e, 3))}>
                <span className="font-mono text-[11px] text-muted-foreground">H3</span>
                <span>三级标题</span>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => applyTextEdit((raw, s, e) => applyHeadingLevel(raw, s, e, 4))}>
                <span className="font-mono text-[11px] text-muted-foreground">H4</span>
                <span>四级标题</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <Tooltip>
            <TooltipTrigger render={
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="加粗"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyTextEdit((raw, s, e) => wrapInlineSyntax(raw, s, e, "**", "**", "加粗文本"))}
              />
            }>
              <Bold className="size-3.5" aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent side="bottom">加粗（⌘B）</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger render={
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="斜体"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyTextEdit((raw, s, e) => wrapInlineSyntax(raw, s, e, "*", "*", "斜体文本"))}
              />
            }>
              <Italic className="size-3.5" aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent side="bottom">斜体（⌘I）</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger render={
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="行内代码"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyTextEdit((raw, s, e) => wrapInlineSyntax(raw, s, e, "`", "`", "code"))}
              />
            }>
              <Code className="size-3.5" aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent side="bottom">行内代码（⌘E）</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger render={
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="链接"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyTextEdit((raw, s, e) => insertLinkSyntax(raw, s, e))}
              />
            }>
              <Link2 className="size-3.5" aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent side="bottom">插入链接（⌘K）</TooltipContent>
          </Tooltip>

          <Separator orientation="vertical" className="mx-1 h-4" />

          {/* Group 2: Markdown block structures */}
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger render={
                <DropdownMenuTrigger render={
                  <Button type="button" variant="ghost" size="xs" aria-label="列表" className="gap-0.5 px-1.5" />
                }>
                  <List className="size-3.5" aria-hidden="true" />
                  <ChevronDown className="size-3 text-muted-foreground" aria-hidden="true" />
                </DropdownMenuTrigger>
              } />
              <TooltipContent side="bottom">列表</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="start" className="w-32 [&_[data-slot=dropdown-menu-item]]:text-xs">
              <DropdownMenuItem onClick={() => applyTextEdit((raw, s, e) => toggleLinePrefix(raw, s, e, "ul"))}>
                <List className="size-3.5" aria-hidden="true" />
                <span>无序列表</span>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => applyTextEdit((raw, s, e) => toggleLinePrefix(raw, s, e, "ol"))}>
                <ListOrdered className="size-3.5" aria-hidden="true" />
                <span>有序列表</span>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => applyTextEdit((raw, s, e) => toggleLinePrefix(raw, s, e, "task"))}>
                <CheckSquare className="size-3.5" aria-hidden="true" />
                <span>任务清单</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <Tooltip>
            <TooltipTrigger render={
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="引用块"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyTextEdit((raw, s, e) => toggleLinePrefix(raw, s, e, "quote"))}
              />
            }>
              <Quote className="size-3.5" aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent side="bottom">引用块</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger render={
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="表格"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyTextEdit((raw, s, e) => insertTableSnippet(raw, s, e))}
              />
            }>
              <Table2 className="size-3.5" aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent side="bottom">插入表格</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger render={
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="分割线"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyTextEdit((raw, s, e) => insertBlockSnippet(raw, s, e, "---"))}
              />
            }>
              <Minus className="size-3.5" aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent side="bottom">分割线</TooltipContent>
          </Tooltip>

          <Separator orientation="vertical" className="mx-1 h-4" />

          {/* Group 3: Refolio MDX components */}
          <DropdownMenu>
            <DropdownMenuTrigger render={
              <Button type="button" variant="ghost" size="xs" className="gap-1">
                <Info className="size-3.5" aria-hidden="true" />
                <span>提示块</span>
                <ChevronDown className="size-3 text-muted-foreground" aria-hidden="true" />
              </Button>
            } />
            <DropdownMenuContent align="start" className="w-36 [&_[data-slot=dropdown-menu-item]]:text-xs">
              {([
                { variant: "tip", label: "提示 (Tip)" },
                { variant: "note", label: "备注 (Note)" },
                { variant: "info", label: "说明 (Info)" },
                { variant: "warning", label: "注意 (Warning)" }
              ] as Array<{ variant: CalloutVariant; label: string }>).map((item) => (
                <DropdownMenuItem
                  key={item.variant}
                  onClick={() => applyTextEdit((raw, s, e) => insertOrWrapCallout(raw, s, e, item.variant))}
                >
                  <span>{item.label}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          <Tooltip>
            <TooltipTrigger render={
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={uploadingImage}
                onClick={() => imageInputRef.current?.click()}
              />
            }>
              <ImagePlus data-icon="inline-start" aria-hidden="true" />
              {uploadingImage ? "上传中…" : "图片"}
            </TooltipTrigger>
            <TooltipContent side="bottom">上传图片（也支持在编辑区直接 ⌘V 粘贴或拖入）</TooltipContent>
          </Tooltip>

          <DropdownMenu>
            <DropdownMenuTrigger render={
              <Button type="button" variant="ghost" size="xs" className="gap-1">
                <Sigma className="size-3.5" aria-hidden="true" />
                <span>公式</span>
                <ChevronDown className="size-3 text-muted-foreground" aria-hidden="true" />
              </Button>
            } />
            <DropdownMenuContent align="start" className="w-36 [&_[data-slot=dropdown-menu-item]]:text-xs">
              <DropdownMenuItem onClick={() => applyTextEdit((raw, s, e) => wrapInlineSyntax(raw, s, e, "$", "$", "E = mc^2"))}>
                <span>行内公式 ($...$)</span>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => applyTextEdit((raw, s, e) => insertOrWrapMathBlock(raw, s, e))}>
                <span>块级公式 ($$...$$)</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            type="button"
            variant="ghost"
            size="xs"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyTextEdit((raw, s, e) => insertOrWrapCodeBlock(raw, s, e))}
          >
            <FileCode2 data-icon="inline-start" aria-hidden="true" />
            代码块
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger render={
              <Button type="button" variant="ghost" size="xs" aria-label="更多组件" className="gap-1">
                <Plus className="size-3.5" aria-hidden="true" />
                <span>更多</span>
              </Button>
            } />
            <DropdownMenuContent align="start" className="w-40 [&_[data-slot=dropdown-menu-item]]:text-xs">
              <DropdownMenuItem onClick={() => applyTextEdit((raw, s, e) => insertGallerySnippet(raw, s, e))}>
                <Images className="size-3.5" aria-hidden="true" />
                <span>图集 (&lt;ImageGallery&gt;)</span>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => applyTextEdit((raw, s, e) => insertFigureSnippet(raw, s, e))}>
                <ImagePlus className="size-3.5" aria-hidden="true" />
                <span>带图注图片 (&lt;Figure&gt;)</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}

      {/* Main Content Area: Source / Split / Preview */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {mode !== "preview" && (
          <ContextMenu>
            <ContextMenuTrigger
              render={
                <div className={cn(
                  "flex min-h-0 min-w-0 flex-1 flex-col select-text",
                  mode === "split" && "border-e border-(--studio-chrome-border)"
                )} />
              }
            >
              <textarea
                ref={textareaRef}
                value={activePage.rawMdx}
                onChange={(e) => onUpdatePageMdx(activePage.slug, e.target.value)}
                onScroll={() => syncScrollFrom("editor")}
                onPaste={handleEditorPaste}
                onDragOver={(e) => {
                  const hasImage = Array.from(e.dataTransfer?.items || []).some((it) => it.kind === "file" && it.type.startsWith("image/"));
                  if (hasImage) {
                    e.preventDefault();
                    e.stopPropagation();
                  }
                }}
                onDrop={handleEditorDrop}
                onContextMenu={(e) => {
                  // Hold Shift + Right-Click to fall through to native browser/OS menu
                  if (e.shiftKey) {
                    e.stopPropagation();
                    return;
                  }
                  const ta = e.currentTarget;
                  const start = ta.selectionStart ?? 0;
                  const end = ta.selectionEnd ?? 0;
                  contextSelectionRef.current = { start, end };
                  setContextHasSelection(end > start);
                }}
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
                    return;
                  }
                  if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
                    const key = e.key.toLowerCase();
                    if (key === "b") {
                      e.preventDefault();
                      applyTextEdit((raw, s, en) => wrapInlineSyntax(raw, s, en, "**", "**", "加粗文本"));
                    } else if (key === "i") {
                      e.preventDefault();
                      applyTextEdit((raw, s, en) => wrapInlineSyntax(raw, s, en, "*", "*", "斜体文本"));
                    } else if (key === "e") {
                      e.preventDefault();
                      applyTextEdit((raw, s, en) => wrapInlineSyntax(raw, s, en, "`", "`", "code"));
                    } else if (key === "k") {
                      e.preventDefault();
                      applyTextEdit((raw, s, en) => insertLinkSyntax(raw, s, en));
                    }
                  }
                }}
                spellCheck={false}
                aria-label="MDX 源码编辑器"
                placeholder="在此编写标准 Markdown 与 MDX 组件（支持 ⌘V 粘贴截图与右键快捷菜单）…"
                className="studio-scroll-region min-h-0 w-full flex-1 resize-none bg-background px-6 py-5 font-mono text-[13.5px] leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/60"
              />
            </ContextMenuTrigger>

            <ContextMenuContent className="w-48 [&_[data-slot=context-menu-item]]:text-xs [&_[data-slot=context-menu-sub-trigger]]:text-xs">
              <ContextMenuItem disabled={!contextHasSelection} onClick={handleContextCut}>
                <Scissors className="size-3.5" aria-hidden="true" />
                <span>剪切</span>
                <ContextMenuShortcut>⌘X</ContextMenuShortcut>
              </ContextMenuItem>
              <ContextMenuItem disabled={!contextHasSelection} onClick={handleContextCopy}>
                <Copy className="size-3.5" aria-hidden="true" />
                <span>复制</span>
                <ContextMenuShortcut>⌘C</ContextMenuShortcut>
              </ContextMenuItem>
              <ContextMenuItem onClick={() => { void handleContextPaste(); }}>
                <Clipboard className="size-3.5" aria-hidden="true" />
                <span>粘贴</span>
                <ContextMenuShortcut>⌘V</ContextMenuShortcut>
              </ContextMenuItem>
              <ContextMenuItem onClick={handleContextSelectAll}>
                <span>全选</span>
                <ContextMenuShortcut>⌘A</ContextMenuShortcut>
              </ContextMenuItem>

              <ContextMenuSeparator />

              {contextHasSelection ? (
                <>
                  <ContextMenuSub>
                    <ContextMenuSubTrigger>
                      <Bold className="size-3.5" aria-hidden="true" />
                      <span>格式化选中</span>
                    </ContextMenuSubTrigger>
                    <ContextMenuSubContent className="w-40 [&_[data-slot=context-menu-item]]:text-xs">
                      <ContextMenuItem onClick={() => applyTextEdit((raw, s, e) => wrapInlineSyntax(raw, s, e, "**", "**", "加粗文本"), contextSelectionRef.current)}>
                        <Bold className="size-3.5" aria-hidden="true" />
                        <span>加粗</span>
                        <ContextMenuShortcut>⌘B</ContextMenuShortcut>
                      </ContextMenuItem>
                      <ContextMenuItem onClick={() => applyTextEdit((raw, s, e) => wrapInlineSyntax(raw, s, e, "*", "*", "斜体文本"), contextSelectionRef.current)}>
                        <Italic className="size-3.5" aria-hidden="true" />
                        <span>斜体</span>
                        <ContextMenuShortcut>⌘I</ContextMenuShortcut>
                      </ContextMenuItem>
                      <ContextMenuItem onClick={() => applyTextEdit((raw, s, e) => wrapInlineSyntax(raw, s, e, "`", "`", "code"), contextSelectionRef.current)}>
                        <Code className="size-3.5" aria-hidden="true" />
                        <span>行内代码</span>
                        <ContextMenuShortcut>⌘E</ContextMenuShortcut>
                      </ContextMenuItem>
                      <ContextMenuItem onClick={() => applyTextEdit((raw, s, e) => insertLinkSyntax(raw, s, e), contextSelectionRef.current)}>
                        <Link2 className="size-3.5" aria-hidden="true" />
                        <span>转为链接</span>
                        <ContextMenuShortcut>⌘K</ContextMenuShortcut>
                      </ContextMenuItem>
                      <ContextMenuItem onClick={() => applyTextEdit((raw, s, e) => wrapInlineSyntax(raw, s, e, "$", "$", "E = mc^2"), contextSelectionRef.current)}>
                        <Sigma className="size-3.5" aria-hidden="true" />
                        <span>行内公式</span>
                      </ContextMenuItem>
                    </ContextMenuSubContent>
                  </ContextMenuSub>

                  <ContextMenuSub>
                    <ContextMenuSubTrigger>
                      <Info className="size-3.5" aria-hidden="true" />
                      <span>包裹为块</span>
                    </ContextMenuSubTrigger>
                    <ContextMenuSubContent className="w-40 [&_[data-slot=context-menu-item]]:text-xs">
                      <ContextMenuItem onClick={() => applyTextEdit((raw, s, e) => insertOrWrapCallout(raw, s, e, "tip"), contextSelectionRef.current)}>
                        <Info className="size-3.5" aria-hidden="true" />
                        <span>提示块 (Tip)</span>
                      </ContextMenuItem>
                      <ContextMenuItem onClick={() => applyTextEdit((raw, s, e) => insertOrWrapCallout(raw, s, e, "warning"), contextSelectionRef.current)}>
                        <AlertTriangle className="size-3.5" aria-hidden="true" />
                        <span>注意块 (Warning)</span>
                      </ContextMenuItem>
                      <ContextMenuItem onClick={() => applyTextEdit((raw, s, e) => toggleLinePrefix(raw, s, e, "quote"), contextSelectionRef.current)}>
                        <Quote className="size-3.5" aria-hidden="true" />
                        <span>引用块 (&gt;)</span>
                      </ContextMenuItem>
                      <ContextMenuItem onClick={() => applyTextEdit((raw, s, e) => insertOrWrapCodeBlock(raw, s, e), contextSelectionRef.current)}>
                        <FileCode2 className="size-3.5" aria-hidden="true" />
                        <span>代码块</span>
                      </ContextMenuItem>
                      <ContextMenuItem onClick={() => applyTextEdit((raw, s, e) => insertOrWrapMathBlock(raw, s, e), contextSelectionRef.current)}>
                        <Sigma className="size-3.5" aria-hidden="true" />
                        <span>块级公式</span>
                      </ContextMenuItem>
                    </ContextMenuSubContent>
                  </ContextMenuSub>
                </>
              ) : (
                <>
                  <ContextMenuSub>
                    <ContextMenuSubTrigger>
                      <Plus className="size-3.5" aria-hidden="true" />
                      <span>插入 Markdown</span>
                    </ContextMenuSubTrigger>
                    <ContextMenuSubContent className="w-40 [&_[data-slot=context-menu-item]]:text-xs">
                      <ContextMenuItem onClick={() => applyTextEdit((raw, s, e) => applyHeadingLevel(raw, s, e, 2), contextSelectionRef.current)}>
                        <Heading className="size-3.5" aria-hidden="true" />
                        <span>二级标题 (H2)</span>
                      </ContextMenuItem>
                      <ContextMenuItem onClick={() => applyTextEdit((raw, s, e) => applyHeadingLevel(raw, s, e, 3), contextSelectionRef.current)}>
                        <Heading className="size-3.5" aria-hidden="true" />
                        <span>三级标题 (H3)</span>
                      </ContextMenuItem>
                      <ContextMenuItem onClick={() => applyTextEdit((raw, s, e) => insertTableSnippet(raw, s, e), contextSelectionRef.current)}>
                        <Table2 className="size-3.5" aria-hidden="true" />
                        <span>表格</span>
                      </ContextMenuItem>
                      <ContextMenuItem onClick={() => applyTextEdit((raw, s, e) => toggleLinePrefix(raw, s, e, "task"), contextSelectionRef.current)}>
                        <CheckSquare className="size-3.5" aria-hidden="true" />
                        <span>任务清单</span>
                      </ContextMenuItem>
                      <ContextMenuItem onClick={() => applyTextEdit((raw, s, e) => insertBlockSnippet(raw, s, e, "---"), contextSelectionRef.current)}>
                        <Minus className="size-3.5" aria-hidden="true" />
                        <span>分割线</span>
                      </ContextMenuItem>
                    </ContextMenuSubContent>
                  </ContextMenuSub>

                  <ContextMenuSub>
                    <ContextMenuSubTrigger>
                      <Sparkles className="size-3.5" aria-hidden="true" />
                      <span>插入 MDX 组件</span>
                    </ContextMenuSubTrigger>
                    <ContextMenuSubContent className="w-44 [&_[data-slot=context-menu-item]]:text-xs">
                      <ContextMenuItem onClick={() => applyTextEdit((raw, s, e) => insertOrWrapCallout(raw, s, e, "tip"), contextSelectionRef.current)}>
                        <Info className="size-3.5" aria-hidden="true" />
                        <span>提示块 (Tip)</span>
                      </ContextMenuItem>
                      <ContextMenuItem onClick={() => applyTextEdit((raw, s, e) => insertOrWrapCallout(raw, s, e, "note"), contextSelectionRef.current)}>
                        <Info className="size-3.5" aria-hidden="true" />
                        <span>备注块 (Note)</span>
                      </ContextMenuItem>
                      <ContextMenuItem onClick={() => applyTextEdit((raw, s, e) => insertOrWrapCallout(raw, s, e, "warning"), contextSelectionRef.current)}>
                        <AlertTriangle className="size-3.5" aria-hidden="true" />
                        <span>注意块 (Warning)</span>
                      </ContextMenuItem>
                      <ContextMenuSeparator />
                      <ContextMenuItem onClick={() => imageInputRef.current?.click()}>
                        <ImagePlus className="size-3.5" aria-hidden="true" />
                        <span>上传图片…</span>
                      </ContextMenuItem>
                      <ContextMenuItem onClick={() => applyTextEdit((raw, s, e) => insertGallerySnippet(raw, s, e), contextSelectionRef.current)}>
                        <Images className="size-3.5" aria-hidden="true" />
                        <span>图集 (&lt;ImageGallery&gt;)</span>
                      </ContextMenuItem>
                      <ContextMenuItem onClick={() => applyTextEdit((raw, s, e) => insertFigureSnippet(raw, s, e), contextSelectionRef.current)}>
                        <ImagePlus className="size-3.5" aria-hidden="true" />
                        <span>带图注图片 (&lt;Figure&gt;)</span>
                      </ContextMenuItem>
                      <ContextMenuItem onClick={() => applyTextEdit((raw, s, e) => insertOrWrapMathBlock(raw, s, e), contextSelectionRef.current)}>
                        <Sigma className="size-3.5" aria-hidden="true" />
                        <span>块级公式</span>
                      </ContextMenuItem>
                      <ContextMenuItem onClick={() => applyTextEdit((raw, s, e) => insertOrWrapCodeBlock(raw, s, e), contextSelectionRef.current)}>
                        <FileCode2 className="size-3.5" aria-hidden="true" />
                        <span>代码块</span>
                      </ContextMenuItem>
                    </ContextMenuSubContent>
                  </ContextMenuSub>
                </>
              )}
            </ContextMenuContent>
          </ContextMenu>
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
