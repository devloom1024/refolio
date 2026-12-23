import type { ReactNode } from "react";

export function StudioHeader({ children }: { children: ReactNode }) {
  return (
    <header className="wails-drag-bar flex h-12 shrink-0 items-center justify-between gap-2 border-b border-(--studio-chrome-border) bg-background px-2.5 select-none sm:gap-4 sm:pl-3 sm:pr-5">
      {children}
    </header>
  );
}
