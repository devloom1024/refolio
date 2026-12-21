import type { ReactNode } from "react";
import { cn } from "../lib/utils";

export function StudioHeader({ macDesktop, children }: { macDesktop: boolean; children: ReactNode }) {
  return (
    <header className={cn(
      "wails-drag-bar flex h-12 shrink-0 items-center justify-between gap-2 border-b border-(--studio-chrome-border) bg-background pr-2.5 select-none sm:gap-4 sm:pr-5",
      macDesktop ? "pl-9" : "pl-2.5 sm:pl-3"
    )}>
      {children}
    </header>
  );
}
