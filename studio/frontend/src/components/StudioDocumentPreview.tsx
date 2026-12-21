import { Fragment, isValidElement, startTransition, useEffect, useRef, useState, type ReactNode } from "react";
import { ContentBlockRenderer, type ContentBlock } from "@refolio/core/content";
import { DilRenderer } from "@refolio/core/dil";

type PreviewObserver = {
  observer: IntersectionObserver;
  mounts: Map<Element, () => void>;
};

const observers = new WeakMap<Element, PreviewObserver>();
const pausedReaders = new WeakSet<Element>();

export function pausePreviewMounts(reader: Element) {
  pausedReaders.add(reader);
  return () => {
    if (!pausedReaders.delete(reader)) return;
    const group = observers.get(reader);
    for (const target of group?.mounts.keys() ?? []) {
      group?.observer.unobserve(target);
      group?.observer.observe(target);
    }
  };
}

function watchPreview(target: HTMLElement, root: Element, mount: () => void) {
  let group = observers.get(root);
  if (!group) {
    const mounts = new Map<Element, () => void>();
    const observer = new IntersectionObserver((entries) => {
      if (pausedReaders.has(root)) return;
      startTransition(() => {
        for (const entry of entries) {
          if (entry.isIntersecting) mounts.get(entry.target)?.();
        }
      });
    }, { root, rootMargin: "180px 0px" });
    group = { observer, mounts };
    observers.set(root, group);
  }
  const { observer, mounts } = group;
  mounts.set(target, mount);
  observer.observe(target);
  return () => {
    observer.unobserve(target);
    mounts.delete(target);
  };
}

export function PreviewSlot({
  estimatedHeight,
  eager = false,
  children,
}: {
  estimatedHeight: number;
  eager?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(eager || typeof IntersectionObserver === "undefined");
  if (eager && !mounted) setMounted(true);

  useEffect(() => {
    const slot = ref.current;
    if (mounted || !slot) return;
    const root = slot.closest(".studio-scroll-region");
    if (!root) {
      setMounted(true);
      return;
    }
    return watchPreview(slot, root, () => setMounted(true));
  }, [mounted]);

  return (
    <div
      ref={ref}
      className="studio-preview-slot"
      data-preview-pending={mounted ? undefined : ""}
      aria-hidden={mounted ? undefined : true}
      style={mounted
        ? { containIntrinsicBlockSize: `auto ${estimatedHeight}px` }
        : { minBlockSize: estimatedHeight }}
    >
      {mounted ? children : null}
    </div>
  );
}

function wrapDilItem(index: number, child: ReactNode) {
  if (index === 0) return child;
  const props = isValidElement<{ className?: string; children?: ReactNode }>(child) ? child.props : null;
  const text = typeof props?.children === "string" ? props.children : "";
  const height = /dil-(svg|chart|table|grid|async-image)/.test(props?.className ?? "") ? 240
    : Math.max(32, Math.min(150, Math.ceil(text.length / 70) * 26));
  return <PreviewSlot estimatedHeight={height}>{child}</PreviewSlot>;
}

export function StudioDocumentPreview({ blocks }: { blocks: readonly ContentBlock[] }) {
  return blocks.map((block, index) => {
    const content = block.type === "dil" ? (
      <DilRenderer interactive={block.interactive} fallbackMarkdown={block.fallbackMarkdown} wrapTopLevelItem={wrapDilItem} />
    ) : (
      <ContentBlockRenderer block={block} />
    );
    return index === 0
      ? <Fragment key={index}>{content}</Fragment>
      : <PreviewSlot key={index} estimatedHeight={120}>{content}</PreviewSlot>;
  });
}
