import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Monitor, Smartphone } from "lucide-react";
import type { SiteConfig, SourceConversation } from "@core/contracts";
import type { StudioMdxProject } from "../lib/workspace-project";
import type { SiteBuildResult } from "@site/types";
import { Button } from "@refolio/ui/components/button";
import { Skeleton } from "@refolio/ui/components/skeleton";
import { usePaneContainerWidth } from "../lib/pane-width";
import { compileStaticSite } from "../loaders/site-publisher";
import { hasSameSitePreview, makeSitePreviewDocument } from "../loaders/site-preview";

const HOME = "index.html";
const FRAME_LOAD_TIMEOUT = 8_000;
type PreviewDocument = { html: string; id: string };

export function SiteDraftPreview({ config, projects, sources }: {
  config: SiteConfig;
  projects: StudioMdxProject[];
  sources: Record<string, SourceConversation>;
}) {
  const [device, setDevice] = useState<"desktop" | "phone">("desktop");
  const [position, setPosition] = useState({ path: HOME, hash: "" });
  const [compiled, setCompiled] = useState<SiteBuildResult | null>(null);
  const [buildError, setBuildError] = useState("");
  const [preview, setPreview] = useState<PreviewDocument | null>(null);
  const [readyId, setReadyId] = useState<string | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [previewError, setPreviewError] = useState("");
  const iframe = useRef<HTMLIFrameElement>(null);
  const sequence = useRef(0);
  const { ref, width } = usePaneContainerWidth();

  useEffect(() => {
    if (!projects.length) {
      setCompiled(null);
      setBuildError("");
      return;
    }

    const timer = setTimeout(() => {
      try {
        const next = compileStaticSite(config, projects, sources);
        // Focusing a device control can refresh the Studio snapshot while the reader is open.
        setCompiled((current) => current && hasSameSitePreview(current, next) ? current : next);
        setBuildError("");
      } catch (error) {
        setCompiled(null);
        setBuildError(error instanceof Error ? error.message : "无法生成站点草稿");
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [config, projects, sources]);

  const knownPath = compiled?.files.some((file) => file.path === position.path && file.path.endsWith(".html"));
  const path = knownPath ? position.path : HOME;
  const hash = knownPath ? position.hash : "";
  const previewId = preview?.id;
  const ready = Boolean(previewId && previewId === readyId);
  const frameFailed = Boolean(previewId && previewId === failedId && !ready);
  const cssWidth = device === "phone" ? 390 : 1240;
  const scale = width ? Math.min(1, width / cssWidth) : 1;

  useEffect(() => {
    if (!compiled) {
      setPreview(null);
      return;
    }
    const abort = new AbortController();
    const id = String(++sequence.current);
    const urls: string[] = [];
    setPreviewError("");
    void makeSitePreviewDocument(compiled, path, hash, id, abort.signal, (blob) => {
      const url = URL.createObjectURL(blob);
      urls.push(url);
      return url;
    }).then((html) => {
      if (!abort.signal.aborted) setPreview({ html, id });
    }).catch((error: unknown) => {
      if (!abort.signal.aborted) {
        setPreview(null);
        setPreviewError(error instanceof Error ? error.message : "无法显示站点草稿");
      }
    });
    return () => {
      abort.abort();
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [compiled, path, hash, retry]);

  useLayoutEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.source !== iframe.current?.contentWindow || event.origin !== "null"
        || event.data?.type !== "refolio-site-preview" || event.data.id !== previewId) return;
      if (event.data.action === "ready") {
        setReadyId(previewId ?? null);
        return;
      }
      if (event.data.action !== "navigate") return;
      const { path, hash } = event.data;
      if (typeof path !== "string" || typeof hash !== "string"
        || !compiled?.files.some((file) => file.path === path && file.path.endsWith(".html"))) return;
      setPosition({ path, hash });
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [compiled, previewId]);

  useEffect(() => {
    if (!previewId || ready) return;
    const timeout = setTimeout(() => setFailedId(previewId), FRAME_LOAD_TIMEOUT);
    return () => clearTimeout(timeout);
  }, [previewId, ready]);

  return (
    <aside aria-label="站点草稿预览" className="flex h-full min-h-0 min-w-0 flex-col gap-3 px-3 pb-3 pt-3 sm:px-5 sm:pb-5">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">草稿预览</h2>
        <div role="group" aria-label="预览设备" className="flex rounded-lg bg-muted/65 p-0.5">
          <Button variant={device === "desktop" ? "outline" : "ghost"} size="sm" aria-pressed={device === "desktop"} onClick={() => setDevice("desktop")}>
            <Monitor data-icon="inline-start" aria-hidden="true" />桌面
          </Button>
          <Button variant={device === "phone" ? "outline" : "ghost"} size="sm" aria-pressed={device === "phone"} onClick={() => setDevice("phone")}>
            <Smartphone data-icon="inline-start" aria-hidden="true" />手机
          </Button>
        </div>
      </header>
      <div ref={ref} className="relative flex min-h-40 min-w-0 flex-1 justify-center overflow-hidden rounded-xl border border-(--studio-chrome-border) bg-muted/35">
        {!projects.length ? (
          <p className="m-auto p-4 text-center text-sm text-muted-foreground">从发布目录选择项目，即可预览生成的站点。</p>
        ) : buildError || previewError ? (
          <p className="m-auto p-4 text-center text-sm text-destructive" role="alert">{buildError || previewError}</p>
        ) : (
          <>
            {preview && (
              <div className="relative h-full max-w-full overflow-hidden" style={{ width: cssWidth * scale }}>
                <iframe ref={iframe} title="站点草稿" sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={preview.html}
                  className="absolute inset-s-0 top-0 border-0 origin-top-left bg-background"
                  style={{ width: cssWidth, height: `${100 / scale}%`, transform: `scale(${scale})`, visibility: ready ? "visible" : "hidden" }} />
              </div>
            )}
            {!ready && (
              <div className="absolute inset-0 grid place-items-center p-6">
                {frameFailed ? (
                  <div className="flex flex-col items-center gap-3 text-sm">
                    <p role="alert">草稿页面加载超时</p>
                    <Button variant="outline" size="sm" onClick={() => {
                      setFailedId(null);
                      setRetry((attempt) => attempt + 1);
                    }}>重试</Button>
                  </div>
                ) : (
                  <div className="flex w-full max-w-sm flex-col gap-4" role="status">
                    <span className="sr-only">正在加载站点草稿</span>
                    <Skeleton className="h-7 w-2/3 motion-reduce:animate-none" />
                    <Skeleton className="h-16 w-full motion-reduce:animate-none" />
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
