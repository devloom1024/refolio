import { useMemo, useState } from "react";
import type { ProjectLogo } from "@core/contracts";
import { getProjectLogoAsset } from "@core/project";
import { buildAssetUrlMap } from "../loaders/importer";
import { resolveWorkspaceAssetUrl } from "../storage/studio-db";
import { cn } from "../lib/utils";

export function ProjectMark({ logo, logoPath, previewUrl, title, className }: {
  logo?: ProjectLogo;
  logoPath?: string;
  previewUrl?: string;
  title: string;
  className?: string;
}) {
  const savedUrl = useMemo(() => {
    if (logoPath) return resolveWorkspaceAssetUrl(logoPath);
    const asset = getProjectLogoAsset(logo);
    return asset ? buildAssetUrlMap([asset])[asset.id] : undefined;
  }, [logo, logoPath]);
  const src = previewUrl || savedUrl;
  const [failedUrl, setFailedUrl] = useState<string>();
  const initial = Array.from(title.trim())[0]?.toUpperCase() || "R";

  return (
    <span aria-hidden="true" className={cn(
      "inline-grid size-9 shrink-0 place-items-center overflow-hidden rounded-lg bg-muted font-semibold text-muted-foreground",
      className
    )}>
      {src && src !== failedUrl ? (
        <img src={src} alt="" className="size-full object-contain" onError={() => setFailedUrl(src)} />
      ) : initial}
    </span>
  );
}
