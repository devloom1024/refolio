import { useState, type FormEvent } from "react";
import { Check, FolderOpen, FolderPlus, Loader2 } from "lucide-react";
import { Button } from "@refolio/ui/components/button";
import { Checkbox } from "@refolio/ui/components/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@refolio/ui/components/dialog";
import { Input } from "@refolio/ui/components/input";
import { cn } from "../lib/utils";
import {
  pickLocalDirectory,
  type SwitchWorkspaceRequest
} from "../storage/studio-db";

type WorkspaceSwitcherModalProps = {
  open: boolean;
  currentDir: string;
  recentWorkspaces: string[];
  onSwitch: (req: SwitchWorkspaceRequest) => Promise<void>;
  onClose: () => void;
};

function basenameOfPath(dir: string): string {
  const cleaned = dir.replace(/[/\\]+$/, "");
  const parts = cleaned.split(/[/\\]/);
  return parts[parts.length - 1] || dir;
}

export function WorkspaceSwitcherModal({
  open,
  currentDir,
  recentWorkspaces,
  onSwitch,
  onClose
}: WorkspaceSwitcherModalProps) {
  const [pathInput, setPathInput] = useState("");
  const [titleInput, setTitleInput] = useState("");
  const [remoteUrlInput, setRemoteUrlInput] = useState("");
  const [initScaffold, setInitScaffold] = useState(true);
  const [initGit, setInitGit] = useState(false);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const handlePickFolder = async () => {
    if (picking || busy) return;
    setPicking(true);
    setError("");
    try {
      const chosen = await pickLocalDirectory();
      if (chosen) {
        setPathInput(chosen);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法打开系统文件夹选择器");
    } finally {
      setPicking(false);
    }
  };

  const runSwitch = async (req: SwitchWorkspaceRequest) => {
    setBusy(true);
    setError("");
    try {
      await onSwitch(req);
      setPathInput("");
      setTitleInput("");
      setRemoteUrlInput("");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "切换工作区失败");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const target = pathInput.trim();
    if (!target || busy) return;
    void runSwitch({
      path: target,
      initScaffold,
      initGit,
      ...(titleInput.trim() ? { title: titleInput.trim() } : {}),
      ...(initGit && remoteUrlInput.trim() ? { remoteUrl: remoteUrlInput.trim() } : {})
    });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onClose(); }}>
      <DialogContent className="flex max-h-[86vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
        <DialogHeader className="gap-1.5 border-b border-border px-5 py-4 pr-12">
          <DialogTitle className="text-base font-semibold tracking-tight">
            切换或新建工作区
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            每个工作区都是独立的本地目录，可直接作为 GitHub 仓库托管与发布静态站。
          </DialogDescription>
        </DialogHeader>

        <div className="studio-scroll-region min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5 text-xs">
          {/* Current & Recent Workspaces */}
          {recentWorkspaces.length > 0 && (
            <section className="flex flex-col gap-2">
              <div className="text-xs font-medium text-muted-foreground">最近打开的工作区</div>
              <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
                {recentWorkspaces.map((dir) => {
                  const isCurrent = dir === currentDir;
                  return (
                    <button
                      key={dir}
                      type="button"
                      disabled={busy || isCurrent}
                      onClick={() => { void runSwitch({ path: dir, initScaffold: false }); }}
                      className={cn(
                        "flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                        isCurrent
                          ? "bg-muted/45 text-foreground"
                          : "cursor-pointer bg-background hover:bg-muted/60"
                      )}
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="truncate text-xs font-medium text-foreground">
                          {basenameOfPath(dir)}
                        </div>
                        <div className="truncate font-mono text-[11px] text-muted-foreground">
                          {dir}
                        </div>
                      </div>
                      {isCurrent && (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-medium text-foreground">
                          <Check className="size-3" aria-hidden="true" />
                          当前
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Folder Picker + Options Form */}
          <form id="workspace-switch-form" className="flex flex-col gap-4" onSubmit={handleSubmit}>
            <div className="flex flex-col gap-2">
              <label htmlFor="ws-path-input" className="text-xs font-medium text-foreground">
                选择本地文件夹
              </label>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || picking}
                  onClick={() => { void handlePickFolder(); }}
                  className="shrink-0 gap-1.5"
                >
                  {picking ? (
                    <Loader2 className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
                  ) : (
                    <FolderOpen className="size-3.5" aria-hidden="true" />
                  )}
                  {picking ? "等待选择…" : "选择文件夹"}
                </Button>
                <Input
                  id="ws-path-input"
                  value={pathInput}
                  onChange={(e) => {
                    setPathInput(e.target.value);
                    setError("");
                  }}
                  placeholder="点击左侧选择，或输入 ~/Documents/my-notes"
                  disabled={busy}
                  className="min-w-0 flex-1 font-mono text-xs"
                />
              </div>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                在系统弹窗中可直接浏览或点击「新建文件夹」，也可以直接编辑路径自动创建新目录。
              </p>
            </div>

            <div className="flex flex-col gap-3 rounded-xl border border-border bg-muted/25 p-3.5">
              <div className="flex flex-col gap-2.5">
                <label className="flex cursor-pointer items-start gap-2.5">
                  <Checkbox
                    checked={initScaffold}
                    disabled={busy}
                    className="mt-0.5"
                    onCheckedChange={(v) => setInitScaffold(Boolean(v))}
                  />
                  <span className="flex flex-col gap-0.5 leading-snug">
                    <span className="text-xs font-medium text-foreground">空目录自动初始化模板</span>
                    <span className="text-[11px] leading-relaxed text-muted-foreground">
                      生成 refolio.yaml、.gitignore、GitHub Actions 自动部署配置与入门示例（不覆盖已有文件）
                    </span>
                  </span>
                </label>

                {initScaffold && (
                  <div className="pl-6.5">
                    <Input
                      value={titleInput}
                      onChange={(e) => setTitleInput(e.target.value)}
                      placeholder="站点名称（可选，如：我的技术笔记）"
                      disabled={busy}
                      aria-label="新工作区站点名称"
                      className="h-8 bg-background text-xs"
                    />
                  </div>
                )}
              </div>

              <div className="border-t border-border/70 pt-3">
                <div className="flex flex-col gap-2.5">
                  <label className="flex cursor-pointer items-start gap-2.5">
                    <Checkbox
                      checked={initGit}
                      disabled={busy}
                      className="mt-0.5"
                      onCheckedChange={(v) => setInitGit(Boolean(v))}
                    />
                    <span className="flex flex-col gap-0.5 leading-snug">
                      <span className="text-xs font-medium text-foreground">同时初始化 Git 仓库</span>
                      <span className="text-[11px] leading-relaxed text-muted-foreground">
                        自动执行 git init 并忽略 .refolio/ 本地索引缓存与 dist/ 构建产物
                      </span>
                    </span>
                  </label>

                  {initGit && (
                    <div className="pl-6.5">
                      <Input
                        value={remoteUrlInput}
                        onChange={(e) => setRemoteUrlInput(e.target.value)}
                        placeholder="GitHub 远程仓库地址（可选，如 git@github.com:user/notes.git）"
                        disabled={busy}
                        aria-label="GitHub 远程仓库地址"
                        className="h-8 bg-background font-mono text-[11px]"
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>

            {error && (
              <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-xs text-destructive">
                {error}
              </p>
            )}
          </form>
        </div>

        <DialogFooter className="mx-0 mb-0 rounded-b-xl border-t border-border bg-muted/40 px-5 py-3">
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button
            type="submit"
            form="workspace-switch-form"
            disabled={busy || !pathInput.trim()}
            className="gap-1.5"
          >
            {busy ? (
              <Loader2 className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
            ) : (
              <FolderPlus className="size-3.5" aria-hidden="true" />
            )}
            <span>{busy ? "正在切换…" : "打开 / 创建工作区"}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
