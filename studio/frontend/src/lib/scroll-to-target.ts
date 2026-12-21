import { pausePreviewMounts } from "../components/StudioDocumentPreview";

export function scrollToElementInContainer(
  container: HTMLElement,
  target: HTMLElement,
  controller: AbortController,
  onArrival: () => void,
  options: { offsetTop?: number; focusTarget?: boolean } = {}
) {
  const { signal } = controller;
  const offsetTop = options.offsetTop ?? 24;
  const focusTarget = options.focusTarget ?? false;

  const destination = () => {
    const offset = target.getBoundingClientRect().top - container.getBoundingClientRect().top;
    const max = Math.max(0, container.scrollHeight - container.clientHeight);
    return Math.min(max, Math.max(0, container.scrollTop + offset - offsetTop));
  };
  const top = destination();

  // Keep provisional heights stable during the animation. Load around the destination on arrival.
  const resumeMounts = pausePreviewMounts(container);
  signal.addEventListener("abort", resumeMounts, { once: true });
  const release = () => controller.abort();
  container.addEventListener("wheel", release, { passive: true, signal });
  container.addEventListener("pointerdown", release, { signal });
  container.addEventListener("keydown", (event) => {
    if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " ", "Tab"].includes(event.key)) release();
  }, { signal });

  const atDestination = () => Math.abs(container.scrollTop - top) < 2;
  const finish = () => {
    if (signal.aborted) return;
    if (!target.isConnected || target.hidden || !atDestination()) {
      release();
      return;
    }
    const keepAligned = () => {
      if (!target.isConnected || target.hidden) {
        release();
        return;
      }
      const next = destination();
      if (Math.abs(container.scrollTop - next) >= 2) container.scrollTo({ top: next, behavior: "instant" });
    };
    keepAligned();
    if (focusTarget) target.focus({ preventScroll: true });
    onArrival();
    resumeMounts();
    // Previews and images near the anchor can resize after scrolling has finished.
    const observed = container.firstElementChild || target.parentElement;
    if (typeof ResizeObserver !== "undefined" && observed) {
      const observer = new ResizeObserver(keepAligned);
      observer.observe(observed);
      signal.addEventListener("abort", () => observer.disconnect(), { once: true });
    }
  };

  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || atDestination()) {
    container.scrollTo({ top, behavior: "instant" });
    finish();
    return;
  }

  const completion: unknown = container.scrollTo({ top, behavior: "smooth" });
  if (completion instanceof Promise) {
    void completion.then(finish);
    return;
  }

  if (Reflect.has(container, "onscrollend")) {
    container.addEventListener("scrollend", finish, { once: true, signal });
    return;
  }

  // Older WebViews can only report scroll events. Wait for the position to settle.
  let idleTimer: ReturnType<typeof setTimeout>;
  const cleanup = () => {
    clearTimeout(idleTimer);
    container.removeEventListener("scroll", restartTimer);
    signal.removeEventListener("abort", cleanup);
  };
  const restartTimer = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      cleanup();
      finish();
    }, 120);
  };
  signal.addEventListener("abort", cleanup, { once: true });
  container.addEventListener("scroll", restartTimer, { passive: true });
  restartTimer();
}
