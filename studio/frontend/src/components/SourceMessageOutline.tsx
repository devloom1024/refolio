import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { extractMessageTitle } from "@core/bundle";
import type { Message } from "@core/contracts";
import { Button } from "@refolio/ui/components/button";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@refolio/ui/components/popover";
import { scrollToElementInContainer } from "../lib/scroll-to-target";
import { cn } from "../lib/utils";

type SourceMessageOutlineProps = {
  messages: Message[];
  displayedMessages: Message[];
  readerRef: RefObject<HTMLElement | null>;
  onRevealMessages: () => void;
};

type MessagePreview = {
  position: number;
  fromRail: boolean;
};

function getMessageTargets(reader: HTMLElement) {
  return Array.from(reader.querySelectorAll<HTMLElement>("article[data-source-user-message]"));
}

function scrollToMessage(reader: HTMLElement, target: HTMLElement, controller: AbortController, onArrival: () => void) {
  scrollToElementInContainer(reader, target, controller, onArrival, { offsetTop: 24, focusTarget: true });
}

export function SourceMessageOutline({ messages, displayedMessages, readerRef, onRevealMessages }: SourceMessageOutlineProps) {
  const entries = useMemo(() => messages
    .filter((message) => message.role === "user")
    .map((message) => ({ id: message.id, title: extractMessageTitle(message) })), [messages]);
  const [open, setOpen] = useState(false);
  const [currentId, setCurrentId] = useState<string>();
  const [preview, setPreview] = useState<MessagePreview>();
  const pendingMessageId = useRef<string | null>(null);
  const selectedFromOutline = useRef(false);
  const activeScroll = useRef<AbortController | null>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const ticksRef = useRef<SVGSVGElement>(null);
  const pointerFrame = useRef(0);
  const previewListRef = useRef<HTMLElement>(null);
  const hasEntries = entries.length > 0;

  const ticksHeight = Math.min(192, Math.max(24, (entries.length - 1) * 12 + 12));
  const tickPitch = (ticksHeight - 12) / Math.max(1, entries.length - 1);
  const previewPosition = open ? preview?.position : undefined;
  const previewIndex = previewPosition === undefined ? undefined : Math.round(previewPosition);
  const highlightedId = (previewIndex === undefined ? undefined : entries[previewIndex]?.id) ?? currentId;
  const followHighlight = preview?.fromRail ?? true;

  const cancelPointerFrame = useCallback(() => {
    if (!pointerFrame.current) return;
    cancelAnimationFrame(pointerFrame.current);
    pointerFrame.current = 0;
  }, []);

  useEffect(() => {
    const reader = readerRef.current;
    if (!reader || !hasEntries) return;
    const targets = getMessageTargets(reader);
    let frame = 0;

    const updateCurrentMessage = () => {
      frame = 0;
      const readingLine = reader.getBoundingClientRect().top + 48;
      let start = 0;
      let end = targets.length;
      while (start < end) {
        const middle = Math.floor((start + end) / 2);
        if (targets[middle]!.getBoundingClientRect().top <= readingLine) start = middle + 1;
        else end = middle;
      }
      setCurrentId(targets[Math.max(0, start - 1)]?.dataset.sourceUserMessage);
    };

    const scheduleUpdate = () => {
      if (!frame) frame = requestAnimationFrame(updateCurrentMessage);
    };
    updateCurrentMessage();
    reader.addEventListener("scroll", scheduleUpdate, { passive: true });
    return () => {
      reader.removeEventListener("scroll", scheduleUpdate);
      cancelAnimationFrame(frame);
    };
  }, [displayedMessages, hasEntries, readerRef]);

  useEffect(() => {
    const rail = railRef.current;
    const reader = readerRef.current;
    if (!rail || !reader) return;

    const scrollReader = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return;
      const mode = event.deltaMode;
      const { deltaX, deltaY } = event;
      if (!deltaY || Math.abs(deltaX) > Math.abs(deltaY)) return;

      event.preventDefault();
      activeScroll.current?.abort();
      cancelPointerFrame();
      setPreview(undefined);
      const multiplier = mode === WheelEvent.DOM_DELTA_LINE
        ? 16
        : mode === WheelEvent.DOM_DELTA_PAGE ? reader.clientHeight : 1;
      reader.scrollBy({ top: deltaY * multiplier, behavior: "instant" });
    };

    rail.addEventListener("wheel", scrollReader, { passive: false });
    return () => rail.removeEventListener("wheel", scrollReader);
  }, [cancelPointerFrame, hasEntries, readerRef]);

  useEffect(() => {
    const reader = readerRef.current;
    const id = pendingMessageId.current;
    if (open || !reader || id === null) return;
    const target = getMessageTargets(reader).find((message) => message.dataset.sourceUserMessage === id);
    if (!target) return;

    pendingMessageId.current = null;
    const controller = new AbortController();
    activeScroll.current = controller;
    scrollToMessage(reader, target, controller, () => setCurrentId(id));
  }, [displayedMessages, open, readerRef]);

  useEffect(() => () => activeScroll.current?.abort(), []);
  useEffect(() => cancelPointerFrame, [cancelPointerFrame]);

  useEffect(() => {
    const list = previewListRef.current;
    if (!open || !followHighlight || !list) return;
    const row = list.querySelector("[data-highlighted]");
    if (!row) return;
    const listBounds = list.getBoundingClientRect();
    const rowBounds = row.getBoundingClientRect();
    if (rowBounds.top < listBounds.top) list.scrollTop += rowBounds.top - listBounds.top;
    else if (rowBounds.bottom > listBounds.bottom) list.scrollTop += rowBounds.bottom - listBounds.bottom;
  }, [followHighlight, highlightedId, open]);

  const selectMessage = useCallback((id: string) => {
    activeScroll.current?.abort();
    pendingMessageId.current = id;
    selectedFromOutline.current = true;
    cancelPointerFrame();
    setPreview(undefined);
    setOpen(false);
    if (!displayedMessages.some((message) => message.id === id)) onRevealMessages();
  }, [cancelPointerFrame, displayedMessages, onRevealMessages]);

  function getTickPosition(clientY: number) {
    const bounds = ticksRef.current?.getBoundingClientRect();
    if (!bounds?.height) return undefined;
    const y = (clientY - bounds.top) * ticksHeight / bounds.height;
    return Math.max(0, Math.min(entries.length - 1, (y - 6) / tickPitch));
  }

  function previewRailAt(clientY: number) {
    const position = getTickPosition(clientY);
    if (position === undefined) return;
    setPreview((previous) => previous?.fromRail && previous.position === position
      ? previous
      : { position, fromRail: true });
  }

  // Fractional rail positions only change the SVG until the pointer reaches the next item.
  const previewRows = useMemo(() => entries.map(({ id, title }, index) => (
    <Button
      key={id}
      variant="link"
      aria-current={id === currentId ? "location" : undefined}
      data-highlighted={id === highlightedId ? "" : undefined}
      className="h-auto w-full cursor-pointer justify-start rounded-md px-3 py-2 text-start font-normal text-foreground hover:no-underline data-highlighted:bg-accent data-highlighted:font-medium data-highlighted:text-accent-foreground"
      onPointerEnter={(event) => {
        if (event.pointerType !== "touch") setPreview({ position: index, fromRail: false });
      }}
      onFocus={(event) => {
        if (event.currentTarget.matches(":focus-visible")) setPreview({ position: index, fromRail: false });
      }}
      onClick={() => selectMessage(id)}
    >
      <span className="min-w-0 truncate">{title}</span>
    </Button>
  )), [currentId, entries, highlightedId, selectMessage]);

  if (!hasEntries) return null;

  return (
    <div ref={railRef} className="studio-source-message-outline flex shrink-0 items-center ps-1">
      <Popover open={open} onOpenChange={(nextOpen) => {
        if (nextOpen) selectedFromOutline.current = false;
        else {
          cancelPointerFrame();
          setPreview(undefined);
        }
        setOpen(nextOpen);
      }}>
        <PopoverTrigger
          openOnHover
          delay={0}
          closeDelay={180}
          aria-label="用户消息目录"
          onPointerEnter={(event) => {
            if (event.pointerType !== "touch") previewRailAt(event.clientY);
          }}
          onPointerMove={(event) => {
            if (event.pointerType === "touch") return;
            const { clientY } = event;
            cancelPointerFrame();
            pointerFrame.current = requestAnimationFrame(() => {
              pointerFrame.current = 0;
              previewRailAt(clientY);
            });
          }}
          onPointerLeave={cancelPointerFrame}
          onClick={(event) => {
            if (!open || event.detail === 0) return;
            const position = getTickPosition(event.clientY);
            const id = position === undefined ? undefined : entries[Math.round(position)]?.id;
            if (id === undefined) return;
            event.preventBaseUIHandler();
            selectMessage(id);
          }}
          render={<Button variant="link" className="h-auto min-h-10 w-9 cursor-pointer px-1 py-2 hover:no-underline" />}
        >
          <span aria-hidden="true" className="block max-h-[45dvh] w-[26px]" style={{ height: ticksHeight }}>
            {/* Use the full rail box so Button does not size the SVG as a 16px icon. */}
            <svg ref={ticksRef} viewBox={`0 0 26 ${ticksHeight}`} preserveAspectRatio="none" className="block size-full">
              <g className={cn(
                "origin-center transition-transform duration-100 ease-out motion-reduce:transition-none",
                open ? "scale-y-100" : "scale-y-[0.6]"
              )}>
                {entries.map(({ id }, index) => {
                  const y = entries.length === 1 ? ticksHeight / 2 : 6 + index * tickPitch;
                  const isHighlighted = id === highlightedId;
                  const isAdjacent = previewIndex !== undefined && Math.abs(index - previewIndex) === 1;
                  const showsReadingPosition = id === currentId && !isHighlighted && !isAdjacent;
                  const distance = previewPosition === undefined ? 0 : index - previewPosition;
                  const proximity = previewPosition === undefined ? 0 : Math.max(0, 1 - Math.abs(distance) / 2);
                  const magnification = proximity * proximity * (3 - 2 * proximity);
                  const shift = tickPitch * 0.55 * distance * proximity;

                  let restingScale = 0.45;
                  let opacity = 0.4;
                  if (isHighlighted) {
                    restingScale = open ? 1 : 0.82;
                    opacity = 1;
                  } else if (isAdjacent) {
                    restingScale = 0.7;
                    opacity = 0.42 + 0.3 * magnification;
                  } else if (showsReadingPosition) {
                    restingScale = 0.64;
                    opacity = 0.74;
                  }

                  const waveScale = 0.45 + 0.55 * magnification;
                  const scale = previewPosition === undefined || showsReadingPosition ? restingScale : waveScale;
                  return (
                    <g key={id} transform={`translate(2 ${y})`}>
                      <path
                        d="M0 0h22"
                        strokeWidth={Math.min(2, tickPitch * 0.32)}
                        strokeLinecap="round"
                        vectorEffect="non-scaling-stroke"
                        transform={`scale(${restingScale} 1)`}
                        opacity={opacity}
                        className={cn(
                          "motion-safe:[transform:translateY(var(--tick-shift))_scaleX(var(--tick-scale))]",
                          isHighlighted || isAdjacent || showsReadingPosition ? "stroke-foreground" : "stroke-muted-foreground"
                        )}
                        style={{
                          "--tick-shift": `${shift}px`,
                          "--tick-scale": scale,
                        } as CSSProperties}
                      />
                    </g>
                  );
                })}
              </g>
            </svg>
          </span>
        </PopoverTrigger>
        <PopoverContent
          side="inline-end"
          sideOffset={6}
          align="center"
          className="max-h-[min(21rem,var(--available-height))] w-76 max-w-[var(--available-width)] p-1.5 motion-reduce:data-open:animate-none motion-reduce:data-closed:animate-none"
          initialFocus={(type) => type !== "mouse"}
          finalFocus={() => !selectedFromOutline.current}
        >
          <PopoverTitle className="sr-only">用户消息目录</PopoverTitle>
          <nav ref={previewListRef} aria-label="用户消息" className="min-h-0 overflow-y-auto overscroll-contain">
            {previewRows}
          </nav>
        </PopoverContent>
      </Popover>
    </div>
  );
}
