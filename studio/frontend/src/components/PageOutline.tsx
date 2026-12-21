import { useCallback, useEffect, useId, useRef, useState, type RefObject } from "react";
import type { PageHeadingItem } from "../lib/page-outline";
import { scrollToElementInContainer } from "../lib/scroll-to-target";
import { cn } from "../lib/utils";
import { StudioPaneDivider } from "./StudioPaneDivider";

type PageOutlineDivider = {
  width: number;
  min: number;
  max: number;
  onPreview: (width: number | null) => void;
  onSave: (width: number | null) => void;
};

type PageOutlineProps = {
  open?: boolean;
  headings: PageHeadingItem[];
  scrollContainerRef: RefObject<HTMLElement | null>;
  width?: number;
  divider?: PageOutlineDivider;
  onJumpToHeading?: (item: PageHeadingItem) => void;
};

function escapeAttrValue(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, "\\$&");
}

function findHeadingTarget(container: HTMLElement, item: PageHeadingItem): HTMLElement | null {
  const byId = container.querySelector<HTMLElement>(`#${escapeAttrValue(item.id)}`);
  if (byId) return byId;
  const blockEl = container.querySelector<HTMLElement>(`[data-canvas-block-id="${escapeAttrValue(item.blockId)}"]`);
  if (!blockEl) return null;
  if (item.headingIndexInBlock < 0) return blockEl;
  const headingEls = blockEl.querySelectorAll<HTMLElement>("h1, h2, h3");
  return headingEls[item.headingIndexInBlock] || blockEl;
}

export function PageOutline({ open = true, headings, scrollContainerRef, width, divider, onJumpToHeading }: PageOutlineProps) {
  const tocId = useId();
  const [activeId, setActiveId] = useState<string | undefined>(() => headings[0]?.id);
  const navRef = useRef<HTMLElement>(null);
  const activeScroll = useRef<AbortController | null>(null);
  const lockedId = useRef<string | null>(null);
  const unlockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setActiveId((prev) => (prev && headings.some((h) => h.id === prev) ? prev : headings[0]?.id));
  }, [headings]);

  useEffect(() => () => {
    activeScroll.current?.abort();
    if (unlockTimer.current) clearTimeout(unlockTimer.current);
  }, []);

  const updateActiveFromScroll = useCallback(() => {
    if (lockedId.current) return;
    const container = scrollContainerRef.current;
    if (!container || headings.length === 0) return;

    const containerTop = container.getBoundingClientRect().top;
    const threshold = containerTop + 96;
    const nearBottom = container.scrollTop + container.clientHeight >= container.scrollHeight - 24;

    let current = headings[0]!.id;
    for (const item of headings) {
      const el = findHeadingTarget(container, item);
      if (!el) continue;
      const top = el.getBoundingClientRect().top;
      if (top <= threshold) {
        current = item.id;
      } else if (!nearBottom) {
        break;
      }
    }
    if (nearBottom) {
      // When scrolled all the way to the bottom, prefer the last heading visible inside the viewport.
      for (let i = headings.length - 1; i >= 0; i -= 1) {
        const el = findHeadingTarget(container, headings[i]!);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top <= container.getBoundingClientRect().bottom) {
          current = headings[i]!.id;
          break;
        }
      }
    }
    setActiveId(current);
  }, [headings, scrollContainerRef]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || headings.length === 0) return;

    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        updateActiveFromScroll();
      });
    };

    updateActiveFromScroll();
    container.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      container.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [headings, scrollContainerRef, updateActiveFromScroll]);

  useEffect(() => {
    if (!activeId) return;
    const nav = navRef.current;
    if (!nav || nav.scrollHeight <= nav.clientHeight) return;
    const activeEl = nav.querySelector<HTMLElement>(`[data-toc-id="${escapeAttrValue(activeId)}"]`);
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  const jumpTo = (item: PageHeadingItem) => {
    onJumpToHeading?.(item);
    const container = scrollContainerRef.current;
    if (!container) {
      setActiveId(item.id);
      return;
    }
    const target = findHeadingTarget(container, item);
    if (!target) return;

    activeScroll.current?.abort();
    if (unlockTimer.current) clearTimeout(unlockTimer.current);
    const controller = new AbortController();
    activeScroll.current = controller;
    lockedId.current = item.id;
    setActiveId(item.id);

    scrollToElementInContainer(
      container,
      target,
      controller,
      () => {
        unlockTimer.current = setTimeout(() => {
          lockedId.current = null;
          updateActiveFromScroll();
        }, 120);
      },
      { offsetTop: 20, focusTarget: false }
    );
    controller.signal.addEventListener("abort", () => {
      if (lockedId.current === item.id) lockedId.current = null;
    }, { once: true });
  };

  if (headings.length === 0) return null;

  const resolvedWidth = width ?? divider?.width ?? 216;

  return (
    <div
      data-side="right"
      data-open={open ? "true" : "false"}
      style={{ width: open ? `${resolvedWidth}px` : 0 }}
      className="studio-dock-pane"
    >
      <div className="studio-dock-pane-clip">
        <aside
          id={tocId}
          aria-label="本页目录"
          aria-hidden={!open || undefined}
          inert={!open}
          style={{ width: `${resolvedWidth}px` }}
          className="studio-dock-pane-inner relative flex min-h-0 flex-col border-s border-transparent bg-background ps-2.5 pe-4 pt-6 pb-8 transition-colors"
        >
          <div className="flex max-h-full flex-col">
            <div className="mb-2.5 ps-3 text-[11px] font-medium tracking-wide text-muted-foreground/80">
              本页目录
            </div>
            <nav
              ref={navRef}
              aria-label="本页目录导航"
              className="studio-scroll-region min-h-0 flex-1 overflow-y-auto border-s border-(--studio-chrome-border)"
            >
              <ul className="flex flex-col gap-0.5 py-0.5">
                {headings.map((item) => {
                  const isActive = item.id === activeId;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        data-toc-id={item.id}
                        aria-current={isActive ? "location" : undefined}
                        title={item.text}
                        onClick={() => jumpTo(item)}
                        className={cn(
                          "block w-full cursor-pointer border-s-2 -ms-px py-1 pe-2 text-left text-[12px] leading-5 transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                          item.depth === 0 ? "ps-3" : item.depth === 1 ? "ps-5.5" : "ps-8",
                          isActive
                            ? "border-foreground font-medium text-foreground"
                            : "border-transparent text-muted-foreground hover:border-border hover:text-foreground"
                        )}
                      >
                        <span className="line-clamp-2">{item.text}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </div>
        </aside>
      </div>
      {open && divider && divider.max > divider.min && (
        <StudioPaneDivider
          paneId={tocId}
          label="调整本页目录宽度"
          edge="start"
          width={divider.width}
          min={divider.min}
          max={divider.max}
          onPreview={divider.onPreview}
          onSave={divider.onSave}
        />
      )}
    </div>
  );
}
