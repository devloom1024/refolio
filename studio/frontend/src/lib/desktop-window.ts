import type { StudioColorScheme } from "./theme";

// On macOS Wails serves both the packaged UI and the Vite proxy at wails://localhost.
// Detect the native window before /api/health resolves so the rail never jumps.
export function isMacDesktop(): boolean {
  return typeof window !== "undefined" && window.location.protocol === "wails:" &&
    /Mac|Darwin/i.test(navigator.platform || navigator.userAgent);
}

type DesktopRuntime = {
  Events: { Emit(name: "studio:appearance", scheme: StudioColorScheme): Promise<boolean> };
};

let runtime: Promise<DesktopRuntime> | undefined;

export function syncWindowAppearance(scheme: StudioColorScheme): void {
  if (!isMacDesktop()) return;

  // This module also installs Wails' native drag and title-bar double-click handlers.
  // Let the host supply its own runtime, loaded once by the module cache.
  const runtimePath = "/wails/runtime.js";
  runtime ??= import(/* @vite-ignore */ runtimePath);
  void runtime
    .then(({ Events }) => Events.Emit("studio:appearance", scheme))
    .catch((error) => console.error("无法同步桌面窗口外观", error));
}
