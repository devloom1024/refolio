import React from "react";
import { createRoot } from "react-dom/client";
import type { InteractiveData } from "@core/contracts";
import { DilRenderer } from "@refolio/core/dil";
import { normalizeHeadingText } from "../slug";
import { findSiteSearchMatches } from "../search";
import type { SiteSearchEntry } from "../types";

const COLOR_SCHEME_STORAGE_KEY = "refolio-site-color-scheme";

function getSystemScheme(): "light" | "dark" {
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function getStoredScheme(): "light" | "dark" | null {
  try {
    const v = localStorage.getItem(COLOR_SCHEME_STORAGE_KEY);
    return v === "light" || v === "dark" ? v : null;
  } catch {
    return null;
  }
}

function applySchemeMeta(scheme: "light" | "dark" | null): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) {
    meta.content = scheme ?? "light dark";
  }
}

function initColorSchemeToggle(): void {
  const sync = () => applySchemeMeta(getStoredScheme());
  sync();

  window.addEventListener("storage", (event) => {
    if (event.key === COLOR_SCHEME_STORAGE_KEY) sync();
  });

  const btn = document.querySelector<HTMLButtonElement>("[data-site-theme-toggle]");
  if (!btn) return;

  btn.addEventListener("click", () => {
    const displayed = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.content;
    const currentRendered = displayed === "light" || displayed === "dark" ? displayed : getSystemScheme();
    const target: "light" | "dark" = currentRendered === "dark" ? "light" : "dark";
    const nextStored = target === getSystemScheme() ? null : target;
    try {
      if (nextStored) localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, nextStored);
      else localStorage.removeItem(COLOR_SCHEME_STORAGE_KEY);
    } catch {
      // Storage blocked; still apply in-memory meta change.
    }
    applySchemeMeta(nextStored);
  });
}

function installLightDismissFallback(dialog: HTMLDialogElement): void {
  if ("closedBy" in HTMLDialogElement.prototype) return;
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    const inside = (
      rect.top <= event.clientY
      && event.clientY <= rect.top + rect.height
      && rect.left <= event.clientX
      && event.clientX <= rect.left + rect.width
    );
    if (!inside) dialog.close();
  });
}

async function copyTextWithFallback(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback for file:// or non-secure origins.
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function initCopyButtons(): void {
  document.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    const codeBtn = target.closest<HTMLButtonElement>("[data-copy-code]");
    if (codeBtn) {
      const codeEl = codeBtn.closest(".site-code-block")?.querySelector("pre code");
      const text = codeEl?.textContent || "";
      if (!text) return;
      void copyTextWithFallback(text).then((ok) => {
        if (!ok) return;
        const prev = codeBtn.textContent;
        codeBtn.textContent = "已复制";
        setTimeout(() => { codeBtn.textContent = prev || "复制"; }, 1600);
      });
      return;
    }

    const anchorLink = target.closest<HTMLAnchorElement>("[data-copy-anchor]");
    if (anchorLink) {
      const hash = anchorLink.getAttribute("data-copy-anchor") || "";
      if (hash) {
        const fullUrl = `${window.location.origin}${window.location.pathname}${hash}`;
        void copyTextWithFallback(fullUrl);
      }
    }
  });
}

function headingForHash(hash = location.hash): HTMLElement | null {
  try {
    return document.getElementById(decodeURIComponent(hash.slice(1)));
  } catch {
    return null;
  }
}

function scrollToHeading(heading: HTMLElement): void {
  const fallback = heading.closest<HTMLDetailsElement>(".site-dil-text");
  if (fallback) fallback.open = true;
  heading.scrollIntoView({ block: "start", behavior: "instant" });
}

function connectDilOutline(fallback: HTMLElement, stage: HTMLElement): void {
  const candidates = new Map<string, HTMLElement[]>();
  for (const heading of stage.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")) {
    const key = normalizeHeadingText(heading.textContent || "");
    const group = candidates.get(key) || [];
    group.push(heading);
    candidates.set(key, group);
  }

  const targets = fallback.querySelectorAll<HTMLElement>("[data-site-outline-heading]");
  let showFallback = false;
  for (const target of targets) {
    const label = Array.from(target.childNodes)
      .filter((node) => !(node instanceof Element && node.matches("[data-copy-anchor]")))
      .map((node) => node.textContent || "").join("");
    const match = candidates.get(normalizeHeadingText(label))?.shift();
    if (!match) {
      showFallback = true;
      continue;
    }
    match.id = target.id;
    target.removeAttribute("id");
    match.tabIndex = -1;
  }
  fallback.hidden = !showFallback;
  if (showFallback) {
    const details = document.createElement("details");
    details.className = "site-dil-text";
    const summary = document.createElement("summary");
    summary.textContent = "查看文字版";
    fallback.before(details);
    details.append(summary, fallback);
  }
}

function initDilIslands(): void {
  const islands = document.querySelectorAll<HTMLElement>("[data-dil-island-id]");
  for (const island of islands) {
    const payloadEl = island.querySelector<HTMLScriptElement>("script.site-dil-payload");
    const fallback = island.querySelector<HTMLElement>(".site-dil-fallback");
    if (!payloadEl?.textContent || !fallback) continue;
    try {
      const data = JSON.parse(payloadEl.textContent) as { interactive?: InteractiveData };
      if (!data.interactive || data.interactive.kind !== "dil") continue;
      const mountNode = document.createElement("div");
      mountNode.className = "site-dil-mounted";
      mountNode.hidden = true;
      fallback.before(mountNode);
      const observer = new MutationObserver(() => {
        const stage = mountNode.querySelector<HTMLElement>(".dil-stage");
        if (!stage?.hasChildNodes()) return;
        observer.disconnect();
        const restoreHash = island.contains(headingForHash());
        connectDilOutline(fallback, stage);
        mountNode.hidden = false;
        const heading = restoreHash ? headingForHash() : null;
        if (heading) scrollToHeading(heading);
        document.dispatchEvent(new Event("site:outline-ready"));
      });
      observer.observe(mountNode, { childList: true, subtree: true });
      createRoot(mountNode).render(<DilRenderer interactive={data.interactive} />);
    } catch {
      // Keep pre-rendered static fallback intact on error.
    }
  }
}

function initLightbox(): void {
  const dialog = document.getElementById("site-lightbox-dialog") as HTMLDialogElement | null;
  if (!dialog) return;
  installLightDismissFallback(dialog);

  const imgEl = dialog.querySelector<HTMLImageElement>("[data-lightbox-img]");
  const captionEl = dialog.querySelector<HTMLElement>("[data-lightbox-caption-text]");
  const closeBtn = dialog.querySelector<HTMLButtonElement>("[data-dialog-close]");
  closeBtn?.addEventListener("click", () => dialog.close());

  document.addEventListener("click", (event) => {
    const trigger = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-lightbox-src]");
    if (!trigger || !imgEl) return;
    const src = trigger.getAttribute("data-lightbox-src");
    if (!src) return;
    const alt = trigger.getAttribute("data-lightbox-alt") || "";
    const caption = trigger.getAttribute("data-lightbox-caption") || alt;
    imgEl.src = src;
    imgEl.alt = alt;
    if (captionEl) captionEl.textContent = caption;
    dialog.showModal();
  });
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

function centerChildInContainer(container: HTMLElement | null, child: HTMLElement | null): void {
  if (!container || !child) return;
  const containerRect = container.getBoundingClientRect();
  const childRect = child.getBoundingClientRect();
  if (containerRect.height <= 0 || childRect.height <= 0) return;
  const targetTop = container.scrollTop + (childRect.top - containerRect.top) - (containerRect.height - childRect.height) / 2;
  container.scrollTop = Math.max(0, targetTop);
}

function closeDialogPreservingScroll(dialog: HTMLDialogElement, trigger: HTMLButtonElement): void {
  const savedScrollY = window.scrollY;
  if (dialog.open) dialog.close();
  trigger.focus({ preventScroll: true });
  if (Math.abs(window.scrollY - savedScrollY) > 1) {
    window.scrollTo({ top: savedScrollY, behavior: "instant" });
  }
}

function setupLeftDrawer(dialog: HTMLDialogElement, trigger: HTMLButtonElement): void {
  const scroller = dialog.querySelector<HTMLElement>("[data-drawer-scroller]");
  const panel = dialog.querySelector<HTMLElement>("[data-drawer-panel]");
  const body = dialog.querySelector<HTMLElement>(".site-drawer-body");
  const closeBtn = dialog.querySelector<HTMLButtonElement>("[data-dialog-close]");

  if (!scroller || !panel) {
    installLightDismissFallback(dialog);
    trigger.addEventListener("click", () => dialog.showModal());
    closeBtn?.addEventListener("click", () => dialog.close());
    return;
  }

  const supportsScrollDrivenBackdrop = Boolean(
    window.CSS?.supports?.("animation-timeline: scroll()")
    && window.CSS?.supports?.("timeline-scope: --drawer-fade")
  );
  const supportsInitialTarget = Boolean(window.CSS?.supports?.("scroll-initial-target", "nearest"));

  let state: "closed" | "opening" | "open" | "closing" = "closed";
  let timer = 0;

  const clearTimer = () => {
    if (timer) {
      window.clearTimeout(timer);
      timer = 0;
    }
  };

  const syncBackdrop = () => {
    if (supportsScrollDrivenBackdrop) return;
    const width = panel.offsetWidth || 1;
    const ratio = Math.max(0, Math.min(1, 1 - scroller.scrollLeft / width));
    dialog.style.setProperty("--drawer-backdrop", ratio.toFixed(3));
  };

  if (!supportsScrollDrivenBackdrop) {
    scroller.addEventListener("scroll", syncBackdrop, { passive: true });
  }

  const finishClose = (preserveScroll = true) => {
    clearTimer();
    state = "closed";
    trigger.setAttribute("aria-expanded", "false");
    if (!supportsScrollDrivenBackdrop) dialog.style.setProperty("--drawer-backdrop", "0");
    if (preserveScroll) {
      closeDialogPreservingScroll(dialog, trigger);
    } else if (dialog.open) {
      dialog.close();
    }
  };

  const openDrawer = () => {
    if (dialog.open && state !== "closing") return;
    clearTimer();
    state = "opening";
    trigger.setAttribute("aria-expanded", "true");
    if (!dialog.open) dialog.showModal();

    const activeItem = body?.querySelector<HTMLElement>('[aria-current="page"]') ?? null;
    centerChildInContainer(body, activeItem);

    const width = panel.offsetWidth;
    if (prefersReducedMotion() || width <= 0) {
      scroller.scrollLeft = 0;
      if (!supportsScrollDrivenBackdrop) dialog.style.setProperty("--drawer-backdrop", "1");
      state = "open";
      return;
    }

    const animateIn = () => {
      if (state !== "opening" || !dialog.open) return;
      scroller.scrollTo({ left: 0, behavior: "smooth" });
      timer = window.setTimeout(() => {
        if (state === "opening" && dialog.open && scroller.scrollLeft <= width * 0.5) {
          state = "open";
        }
      }, 450);
    };

    if (!supportsInitialTarget) {
      scroller.scrollTo({ left: width, behavior: "instant" });
      if (!supportsScrollDrivenBackdrop) dialog.style.setProperty("--drawer-backdrop", "0");
      requestAnimationFrame(() => requestAnimationFrame(animateIn));
    } else {
      animateIn();
    }
  };

  const closeDrawer = (immediate = false, preserveScroll = true) => {
    if (!dialog.open) {
      finishClose(preserveScroll);
      return;
    }
    const width = panel.offsetWidth;
    if (immediate || prefersReducedMotion() || width <= 0) {
      finishClose(preserveScroll);
      return;
    }
    clearTimer();
    state = "closing";
    scroller.scrollTo({ left: width, behavior: "smooth" });
    timer = window.setTimeout(() => {
      if (state === "closing") finishClose(preserveScroll);
    }, 450);
  };

  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (!entry || !dialog.open) return;
        if (entry.intersectionRatio >= 0.98) {
          clearTimer();
          state = "open";
          if (!supportsScrollDrivenBackdrop) dialog.style.setProperty("--drawer-backdrop", "1");
        } else if (entry.intersectionRatio <= 0.02 && (state === "open" || state === "closing")) {
          finishClose();
        }
      },
      { root: scroller, threshold: [0.02, 0.98] }
    );
    observer.observe(panel);
  }

  scroller.addEventListener("scrollend", () => {
    if (!dialog.open) return;
    const width = panel.offsetWidth;
    if (width <= 0) return;
    if ((state === "open" || state === "closing") && scroller.scrollLeft >= width - 2) {
      finishClose();
    } else if (state === "opening" && scroller.scrollLeft <= 2) {
      clearTimer();
      state = "open";
      syncBackdrop();
    }
  });

  trigger.addEventListener("click", openDrawer);
  closeBtn?.addEventListener("click", () => closeDrawer());
  dialog.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (!panel.contains(target)) {
      closeDrawer();
      return;
    }
    const link = target.closest<HTMLAnchorElement>("a");
    if (!link) return;
    const href = link.getAttribute("href");
    if (href?.startsWith("#")) {
      const heading = headingForHash(href);
      if (!heading) return;
      event.preventDefault();
      closeDrawer(true, false);
      try {
        if (location.hash !== link.hash) history.replaceState(null, "", link.hash);
      } catch {
        if (location.hash !== link.hash) location.hash = link.hash;
      }
      heading.focus({ preventScroll: true });
      scrollToHeading(heading);
    } else {
      finishClose(false);
    }
  });
  dialog.addEventListener("cancel", (event) => {
    if (event.cancelable) {
      event.preventDefault();
      closeDrawer();
    }
  });
  dialog.addEventListener("close", () => {
    clearTimer();
    state = "closed";
    trigger.setAttribute("aria-expanded", "false");
  });
}

function setupBottomSheet(dialog: HTMLDialogElement, trigger: HTMLButtonElement): void {
  const panel = dialog.querySelector<HTMLElement>("[data-drawer-panel]");
  const body = dialog.querySelector<HTMLElement>(".site-sheet-body");
  const closeBtn = dialog.querySelector<HTMLButtonElement>("[data-dialog-close]");

  const clearDragStyles = () => {
    dialog.removeAttribute("data-dragging");
    dialog.style.removeProperty("transform");
    dialog.style.removeProperty("--sheet-backdrop-opacity");
  };

  const openSheet = () => {
    dialog.removeAttribute("data-closing");
    clearDragStyles();
    trigger.setAttribute("aria-expanded", "true");
    if (!dialog.open) dialog.showModal();
    const activeItem = body?.querySelector<HTMLElement>('[aria-current="location"]') ?? null;
    centerChildInContainer(body, activeItem);
  };

  const closeSheet = (afterClose?: () => void) => {
    if (!dialog.open) {
      trigger.setAttribute("aria-expanded", "false");
      afterClose?.();
      return;
    }
    if (dialog.hasAttribute("data-closing")) return;
    trigger.setAttribute("aria-expanded", "false");

    if (prefersReducedMotion()) {
      clearDragStyles();
      if (afterClose) {
        dialog.close();
        afterClose();
      } else {
        closeDialogPreservingScroll(dialog, trigger);
      }
      return;
    }

    dialog.setAttribute("data-closing", "");
    // Flush style so CSS exit transitions register before querying getAnimations().
    void getComputedStyle(dialog).transform;
    const animations = typeof dialog.getAnimations === "function"
      ? dialog.getAnimations({ subtree: true })
      : [];

    const finish = () => {
      if (!dialog.hasAttribute("data-closing")) return;
      dialog.removeAttribute("data-closing");
      clearDragStyles();
      if (afterClose) {
        if (dialog.open) dialog.close();
        afterClose();
      } else {
        closeDialogPreservingScroll(dialog, trigger);
      }
    };

    if (animations.length === 0) {
      finish();
      return;
    }
    void Promise.race([
      Promise.allSettled(animations.map((animation) => animation.finished)),
      new Promise<void>((resolve) => window.setTimeout(resolve, 340))
    ]).then(finish);
  };

  // Swipe-down gesture to dismiss (touch on handle/header or body at scrollTop === 0)
  let tracking = false;
  let dragging = false;
  let startedInChrome = false;
  let startX = 0;
  let startY = 0;
  let lastY = 0;
  let lastTime = 0;
  let velocityY = 0;

  const beginDrag = (clientX: number, clientY: number, target: HTMLElement | null) => {
    if (!dialog.open || dialog.hasAttribute("data-closing") || !target) return false;
    startedInChrome = Boolean(target.closest("[data-sheet-drag]"));
    const canDragFromBody = Boolean(body?.contains(target) && body.scrollTop <= 0);
    if (!startedInChrome && !canDragFromBody) return false;
    tracking = true;
    dragging = false;
    startX = clientX;
    startY = clientY;
    lastY = clientY;
    lastTime = performance.now();
    velocityY = 0;
    return true;
  };

  const updateDrag = (clientX: number, clientY: number, preventDefault?: () => void) => {
    if (!tracking) return;
    const dx = clientX - startX;
    const dy = clientY - startY;

    if (!dragging) {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
        tracking = false;
        return;
      }
      if (dy < -6) {
        tracking = false;
        return;
      }
      if (dy > 6 && (startedInChrome || (body?.scrollTop ?? 0) <= 0)) {
        dragging = true;
        dialog.setAttribute("data-dragging", "");
      } else {
        return;
      }
    }

    preventDefault?.();
    const clampedDy = Math.max(0, dy);
    const now = performance.now();
    const dt = now - lastTime;
    if (dt > 0) velocityY = (clientY - lastY) / dt;
    lastY = clientY;
    lastTime = now;

    dialog.style.transform = `translateY(${clampedDy}px)`;
    const h = panel?.offsetHeight || dialog.offsetHeight || 300;
    const backdropOpacity = Math.max(0, 1 - clampedDy / h);
    dialog.style.setProperty("--sheet-backdrop-opacity", backdropOpacity.toFixed(3));
  };

  const endDrag = () => {
    if (!tracking) return;
    tracking = false;
    if (!dragging) return;
    dragging = false;

    const dy = Math.max(0, lastY - startY);
    const h = panel?.offsetHeight || dialog.offsetHeight || 300;
    const shouldClose = dy > Math.min(96, h * 0.28) || velocityY > 0.45;

    dialog.removeAttribute("data-dragging");
    if (shouldClose) {
      // Force current dragged offset to commit before transitioning to closed state.
      void dialog.offsetHeight;
      dialog.style.removeProperty("transform");
      dialog.style.removeProperty("--sheet-backdrop-opacity");
      closeSheet();
    } else {
      dialog.style.removeProperty("transform");
      dialog.style.removeProperty("--sheet-backdrop-opacity");
    }
  };

  dialog.addEventListener("touchstart", (event) => {
    if (event.touches.length !== 1) return;
    const touch = event.touches[0]!;
    beginDrag(touch.clientX, touch.clientY, event.target as HTMLElement | null);
  }, { passive: true });

  dialog.addEventListener("touchmove", (event) => {
    if (!tracking || event.touches.length !== 1) return;
    const touch = event.touches[0]!;
    updateDrag(touch.clientX, touch.clientY, () => {
      if (event.cancelable) event.preventDefault();
    });
  }, { passive: false });

  dialog.addEventListener("touchend", endDrag, { passive: true });
  dialog.addEventListener("touchcancel", endDrag, { passive: true });

  // Also allow mouse dragging the handle/header in desktop & Studio mobile preview
  dialog.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (!target?.closest("[data-sheet-drag]") || target.closest("button")) return;
    if (beginDrag(event.clientX, event.clientY, target)) {
      try {
        dialog.setPointerCapture?.(event.pointerId);
      } catch {
        // Ignore synthetic or non-capturable pointer ids.
      }
    }
  });
  dialog.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse" || !tracking) return;
    updateDrag(event.clientX, event.clientY);
  });
  dialog.addEventListener("pointerup", (event) => {
    if (event.pointerType !== "mouse") return;
    endDrag();
  });
  dialog.addEventListener("pointercancel", (event) => {
    if (event.pointerType !== "mouse") return;
    endDrag();
  });

  trigger.addEventListener("click", openSheet);
  closeBtn?.addEventListener("click", () => closeSheet());

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) {
      const rect = dialog.getBoundingClientRect();
      const inside = (
        rect.top <= event.clientY
        && event.clientY <= rect.top + rect.height
        && rect.left <= event.clientX
        && event.clientX <= rect.left + rect.width
      );
      if (!inside) {
        closeSheet();
        return;
      }
    }
    const link = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>("a");
    if (!link) return;
    const href = link.getAttribute("href");
    if (!href?.startsWith("#")) {
      closeSheet();
      return;
    }
    const heading = headingForHash(href);
    if (!heading) {
      closeSheet();
      return;
    }
    event.preventDefault();
    closeSheet(() => {
      try {
        if (location.hash !== link.hash) history.replaceState(null, "", link.hash);
      } catch {
        if (location.hash !== link.hash) location.hash = link.hash;
      }
      // Scroll after focus returns from the native dialog to its trigger.
      heading.focus({ preventScroll: true });
      scrollToHeading(heading);
    });
  });

  dialog.addEventListener("cancel", (event) => {
    if (event.cancelable) {
      event.preventDefault();
      closeSheet();
    }
  });

  dialog.addEventListener("close", () => {
    dialog.removeAttribute("data-closing");
    clearDragStyles();
    trigger.setAttribute("aria-expanded", "false");
  });
}

function initReaderDrawers(): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-site-drawer-open]")) {
    const dialog = document.getElementById(button.getAttribute("aria-controls") || "");
    if (!(dialog instanceof HTMLDialogElement)) continue;
    const kind = dialog.getAttribute("data-site-drawer");
    if (kind === "left") {
      setupLeftDrawer(dialog, button);
    } else if (kind === "bottom") {
      setupBottomSheet(dialog, button);
    } else {
      installLightDismissFallback(dialog);
      button.addEventListener("click", () => dialog.showModal());
      dialog.querySelector("[data-dialog-close]")?.addEventListener("click", () => dialog.close());
    }
  }
}

function initTocScrollspy(): void {
  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>(".site-toc-nav a[href^='#']"));
  if (links.length === 0) return;
  const desktopToc = document.querySelector<HTMLElement>(".site-toc");
  const currentOutlineLabel = document.querySelector<HTMLElement>("[data-site-outline-current]");
  const fallbackOutlineLabel = currentOutlineLabel?.textContent?.trim() || "";
  const hashes = [...new Set(links.map((link) => link.hash))];
  const header = document.querySelector(".site-header");
  let frame = 0;
  let lastActiveId = "";
  const update = () => {
    frame = 0;
    const boundary = (header?.getBoundingClientRect().bottom || 0) + 36;
    let activeId = "";
    let closest = -Infinity;
    for (const hash of hashes) {
      const heading = headingForHash(hash);
      if (!heading?.getClientRects().length) continue;
      const top = heading.getBoundingClientRect().top;
      if (top > boundary || top < closest) continue;
      activeId = heading.id;
      closest = top;
    }
    let desktopActiveLink: HTMLAnchorElement | null = null;
    let activeLabel = "";
    for (const link of links) {
      const active = Boolean(activeId) && link.getAttribute("href") === `#${activeId}`;
      link.setAttribute("aria-current", active ? "location" : "false");
      if (active) {
        if (!activeLabel) activeLabel = link.textContent?.trim() || "";
        if (desktopToc?.contains(link)) {
          desktopActiveLink = link;
        }
      }
    }
    if (currentOutlineLabel) {
      const nextLabel = activeLabel || fallbackOutlineLabel;
      if (nextLabel && currentOutlineLabel.textContent !== nextLabel) {
        currentOutlineLabel.textContent = nextLabel;
      }
    }
    if (desktopToc && desktopActiveLink && activeId !== lastActiveId) {
      lastActiveId = activeId;
      const containerRect = desktopToc.getBoundingClientRect();
      const linkRect = desktopActiveLink.getBoundingClientRect();
      const margin = 48;
      if (linkRect.top < containerRect.top + margin || linkRect.bottom > containerRect.bottom - margin) {
        const targetTop = desktopToc.scrollTop + (linkRect.top - containerRect.top) - containerRect.height * 0.35;
        desktopToc.scrollTo({
          top: Math.max(0, targetTop),
          behavior: prefersReducedMotion() ? "auto" : "smooth"
        });
      }
    }
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule);
  window.addEventListener("hashchange", () => {
    const heading = headingForHash();
    if (heading?.closest(".site-dil-text:not([open])")) scrollToHeading(heading);
    schedule();
  });
  document.addEventListener("site:outline-ready", schedule);
  document.addEventListener("toggle", schedule, true);
  schedule();
}

function initTagFilters(): void {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-site-tag-filter]"));
  const cards = Array.from(document.querySelectorAll<HTMLElement>("[data-site-project-tags]"));
  if (!buttons.length || !cards.length) return;

  for (const btn of buttons) {
    btn.addEventListener("click", () => {
      const selected = btn.getAttribute("data-site-tag-filter") || "";
      for (const b of buttons) {
        b.setAttribute("aria-pressed", b === btn ? "true" : "false");
      }
      for (const card of cards) {
        if (!selected) {
          card.hidden = false;
          continue;
        }
        const tags = JSON.parse(card.getAttribute("data-site-project-tags") || "[]") as string[];
        card.hidden = !tags.includes(selected);
      }
    });
  }
}

function initSearchDialog(): void {
  const dialog = document.getElementById("site-search-dialog") as HTMLDialogElement | null;
  if (!dialog) return;
  installLightDismissFallback(dialog);

  const input = dialog.querySelector<HTMLInputElement>("[data-search-input]");
  const resultsEl = dialog.querySelector<HTMLElement>("[data-search-results]");
  const closeBtn = dialog.querySelector<HTMLButtonElement>("[data-dialog-close]");
  const rootPrefix = document.documentElement.getAttribute("data-root-prefix") || "./";

  let cachedIndex: Promise<SiteSearchEntry[]> | undefined;
  let activeIdx = 0;
  let renderedLinks: HTMLAnchorElement[] = [];

  const readIndex = async (): Promise<SiteSearchEntry[]> => {
    const preloaded = (window as Window & { __REFOLIO_SEARCH_INDEX__?: SiteSearchEntry[] }).__REFOLIO_SEARCH_INDEX__;
    if (Array.isArray(preloaded)) return preloaded;
    const inlineEl = document.getElementById("site-search-inline-index");
    if (inlineEl?.textContent) {
      try {
        return JSON.parse(inlineEl.textContent) as SiteSearchEntry[];
      } catch {
        // Fall through to fetch
      }
    }
    try {
      const res = await fetch(`${rootPrefix}search-index.json`);
      if (res.ok) return (await res.json()) as SiteSearchEntry[];
    } catch {
      // Ignore fetch errors
    }
    return [];
  };
  const loadIndex = () => cachedIndex ??= readIndex();

  const selectMatch = (index: number) => {
    activeIdx = index;
    for (const [i, link] of renderedLinks.entries()) link.setAttribute("aria-selected", String(i === index));
    const active = renderedLinks[index];
    if (active) input?.setAttribute("aria-activedescendant", active.id);
    else input?.removeAttribute("aria-activedescendant");
  };

  const renderMatches = (query: string, entries: SiteSearchEntry[]) => {
    if (!resultsEl) return;
    const matches = findSiteSearchMatches(query, entries);
    resultsEl.replaceChildren();
    renderedLinks = [];
    selectMatch(0);

    if (matches.length === 0) {
      const empty = document.createElement("div");
      empty.className = "site-search-empty";
      empty.setAttribute("role", "status");
      empty.textContent = query.trim() ? `未找到与「${query.trim()}」相关的内容` : "暂无可搜索页面";
      resultsEl.appendChild(empty);
      return;
    }

    matches.forEach(({ entry, href, heading, excerpt }, idx) => {
      const a = document.createElement("a");
      a.className = "site-search-item";
      a.id = `site-search-result-${idx}`;
      a.setAttribute("href", `${rootPrefix}${href}`);
      a.setAttribute("role", "option");

      const title = document.createElement("div");
      title.className = "site-search-item-title";
      title.textContent = heading || entry.title;

      const meta = document.createElement("div");
      meta.className = "site-search-item-meta";
      meta.textContent = [entry.projectTitle, entry.sectionTitle, heading ? entry.title : ""].filter(Boolean).join(" · ");

      a.appendChild(title);
      a.appendChild(meta);

      if (excerpt) {
        const snippet = document.createElement("div");
        snippet.className = "site-search-item-excerpt";
        snippet.textContent = excerpt;
        a.appendChild(snippet);
      }

      a.addEventListener("mouseenter", () => selectMatch(idx));
      a.addEventListener("click", () => dialog.close());

      resultsEl.appendChild(a);
      renderedLinks.push(a);
    });
    selectMatch(0);
  };

  const openSearch = async () => {
    if (!dialog.open) dialog.showModal();
    input?.focus();
    const index = await loadIndex();
    renderMatches(input?.value || "", index);
  };

  document.querySelectorAll<HTMLButtonElement>("[data-site-search-open]").forEach((btn) => {
    btn.addEventListener("click", () => { void openSearch(); });
  });
  closeBtn?.addEventListener("click", () => dialog.close());

  document.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      if (dialog.open) dialog.close();
      else void openSearch();
    }
  });

  input?.addEventListener("input", () => {
    void loadIndex().then((index) => renderMatches(input.value, index));
  });

  input?.addEventListener("keydown", (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "ArrowDown" && renderedLinks.length > 0) {
      event.preventDefault();
      selectMatch((activeIdx + 1) % renderedLinks.length);
      renderedLinks[activeIdx]?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "ArrowUp" && renderedLinks.length > 0) {
      event.preventDefault();
      selectMatch((activeIdx - 1 + renderedLinks.length) % renderedLinks.length);
      renderedLinks[activeIdx]?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && renderedLinks[activeIdx]) {
      event.preventDefault();
      renderedLinks[activeIdx]!.click();
    }
  });
}

function bootstrap(): void {
  initColorSchemeToggle();
  initDilIslands();
  initCopyButtons();
  initLightbox();
  initReaderDrawers();
  initTocScrollspy();
  initTagFilters();
  initSearchDialog();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap, { once: true });
} else {
  bootstrap();
}
