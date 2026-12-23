import { syncWindowAppearance } from "./desktop-window";

export type StudioColorScheme = "system" | "light" | "dark";

const STORAGE_KEY = "refolio-studio-color-scheme";

function getMetaElement(): HTMLMetaElement | null {
  return document.querySelector('meta[name="color-scheme"]');
}

export function readStoredColorScheme(): StudioColorScheme {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === "light" || raw === "dark") return raw;
  } catch {
    // Ignore storage access restrictions
  }
  return "system";
}

export function applyColorScheme(scheme: StudioColorScheme, persist = true): void {
  const meta = getMetaElement();
  if (meta) {
    meta.content = scheme === "system" ? "light dark" : scheme;
  }
  syncWindowAppearance(scheme);
  if (!persist) return;
  try {
    if (scheme === "system") {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, scheme);
    }
  } catch {
    // Theme still applies even if storage cannot persist
  }
}

export function getSystemPrefersDark(): boolean {
  return typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function subscribeColorSchemeStorage(onChange: (scheme: StudioColorScheme) => void): () => void {
  const handler = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY) return;
    const next = readStoredColorScheme();
    applyColorScheme(next, false);
    onChange(next);
  };
  window.addEventListener("storage", handler);
  return () => window.removeEventListener("storage", handler);
}
