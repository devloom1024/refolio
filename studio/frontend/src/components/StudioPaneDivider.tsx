import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Separator } from "@refolio/ui/components/separator";
import { clampPaneWidth } from "../lib/pane-width";
import { cn } from "../lib/utils";

export type StudioPaneDividerProps = {
  paneId: string;
  label: string;
  edge: "start" | "end";
  width: number;
  min: number;
  max: number;
  onPreview: (width: number | null) => void;
  onSave: (width: number | null) => void;
  className?: string;
};

type Drag = { pointerId: number; x: number; width: number; direction: number };
const KEYBOARD_STEP = 16;

export function StudioPaneDivider({ paneId, label, edge, width, min, max, onPreview, onSave, className }: StudioPaneDividerProps) {
  const dragRef = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState(false);
  useEffect(() => () => {
    if (dragRef.current) onPreview(null);
  }, [onPreview]);

  const direction = (element: HTMLElement) => {
    const paneIsOnLeft = (edge === "end") !== (getComputedStyle(element).direction === "rtl");
    return paneIsOnLeft ? 1 : -1;
  };
  const pointerWidth = (drag: Drag, x: number) => clampPaneWidth(drag.width + (x - drag.x) * drag.direction, min, max);
  const cancelDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    onPreview(null);
  };

  return (
    <Separator
      orientation="vertical"
      tabIndex={0}
      aria-label={label}
      aria-controls={paneId}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      aria-valuetext={`${width} 像素`}
      aria-keyshortcuts="ArrowLeft ArrowRight Home End 0"
      className={cn("studio-pane-divider", className)}
      data-edge={edge}
      data-dragging={dragging || undefined}
      onPointerDown={(event) => {
        if (event.button !== 0 || dragRef.current) return;
        const element = event.currentTarget;
        element.setPointerCapture(event.pointerId);
        element.focus({ preventScroll: true });
        dragRef.current = { pointerId: event.pointerId, x: event.clientX, width, direction: direction(element) };
        setDragging(true);
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current;
        if (drag?.pointerId === event.pointerId) onPreview(pointerWidth(drag, event.clientX));
      }}
      onPointerUp={(event) => {
        const drag = dragRef.current;
        if (drag?.pointerId !== event.pointerId) return;
        dragRef.current = null;
        setDragging(false);
        const next = pointerWidth(drag, event.clientX);
        if (next === drag.width) onPreview(null);
        else onSave(next);
      }}
      onPointerCancel={cancelDrag}
      onLostPointerCapture={cancelDrag}
      onDoubleClick={() => onSave(null)}
      onKeyDown={(event) => {
        const { key } = event;
        if (dragRef.current || event.altKey || event.ctrlKey || event.metaKey) return;
        let next: number | null;
        switch (key) {
          case "ArrowLeft":
          case "ArrowRight":
            next = width + (key === "ArrowRight" ? 1 : -1) * direction(event.currentTarget) * KEYBOARD_STEP;
            break;
          case "Home": next = min; break;
          case "End": next = max; break;
          case "0": next = null; break;
          default: return;
        }
        event.preventDefault();
        const bounded = next === null ? null : clampPaneWidth(next, min, max);
        if (bounded !== width) onSave(bounded);
      }}
    />
  );
}
