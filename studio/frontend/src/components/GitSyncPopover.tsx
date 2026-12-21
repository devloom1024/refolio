import { useState, type FormEvent } from "react";
import {
  ArrowUp,
  CheckCircle2,
  GitBranch,
  GitCommitHorizontal,
  Link2,
  Loader2,
  RefreshCw,
  UploadCloud
} from "lucide-react";
import { Button } from "@refolio/ui/components/button";
import { Input } from "@refolio/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@refolio/ui/components/popover";
import { cn } from "../lib/utils";
import type { GitStatus } from "../storage/studio-db";

type GitSyncPopoverProps = {
  gitStatus: GitStatus | null;
  onRefresh: () => Promise<void>;
  onInit: (remoteUrl?: string) => Promise<void>;
  onSetRemote: (remoteUrl: string) => Promise<void>;
  onCommit: (message: string, push: boolean) => Promise<string>;
  onPush: () => Promise<string>;
};

const CHANGE_BADGE: Record<string, { label: string; cls: string }> = {
  M: { label: "M", cls: "text-amber-600 dark:text-amber-400" },
  A: { label: "A", cls: "text-emerald-600 dark:text-emerald-400" },
  D: { label: "D", cls: "text-rose-600 dark:text-rose-400" },
  R: { label: "R", cls: "text-sky-600 dark:text-sky-400" },
  "?": { label: "U", cls: "text-emerald-600 dark:text-emerald-400" }
};

export function GitSyncPopover({
  gitStatus,
  onRefresh,
  onInit,
  onSetRemote,
  onCommit,
  onPush
}: GitSyncPopoverProps) {
  const [open, setOpen] = useState(false);
  const [commitMsg, setCommitMsg] = useState("");
  const [remoteDraft, setRemoteDraft] = useState("");
  const [editingRemote, setEditingRemote] = useState(false);
  const [busy, setBusy] = useState<"refresh" | "init" | "remote" | "commit" | "push" | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const changeCount = gitStatus?.changes.length || 0;
  const aheadCount = gitStatus?.ahead || 0;
  const hasPending = changeCount > 0 || aheadCount > 0;

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      setFeedback(null);
      void onRefresh();
    }
  };

  const runInit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy("init");
    setFeedback(null);
    try {
      await onInit(remoteDraft);
      setRemoteDraft("");
      setFeedback({ kind: "ok", text: "已初始化 Git 仓库并生成 .gitignore" });
    } catch (err) {
      setFeedback({ kind: "error", text: err instanceof Error ? err.message : "初始化失败" });
    } finally {
      setBusy(null);
    }
  };

  const runSaveRemote = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!remoteDraft.trim()) return;
    setBusy("remote");
    setFeedback(null);
    try {
      await onSetRemote(remoteDraft.trim());
      setEditingRemote(false);
      setFeedback({ kind: "ok", text: "已更新远程仓库 origin" });
    } catch (err) {
      setFeedback({ kind: "error", text: err instanceof Error ? err.message : "配置远程失败" });
    } finally {
      setBusy(null);
    }
  };

  const runCommit = async (pushAfter: boolean) => {
    setBusy(pushAfter ? "push" : "commit");
    setFeedback(null);
    try {
      const msg = commitMsg.trim() || "docs: update refolio workspace";
      const summary = await onCommit(msg, pushAfter);
      setCommitMsg("");
      setFeedback({ kind: "ok", text: summary });
    } catch (err) {
      setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Git 操作失败" });
    } finally {
      setBusy(null);
    }
  };

  const runPushOnly = async () => {
    setBusy("push");
    setFeedback(null);
    try {
      const summary = await onPush();
      setFeedback({ kind: "ok", text: summary });
    } catch (err) {
      setFeedback({ kind: "error", text: err instanceof Error ? err.message : "推送失败" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger render={
        <Button
          variant="ghost"
          size="sm"
          aria-label="Git 同步与推送"
          className="h-7.5 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
        />
      }>
        <GitBranch className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="hidden max-w-24 truncate sm:inline">
          {gitStatus?.isRepo ? (gitStatus.branch || "main") : "Git"}
        </span>
        {hasPending && (
          <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary/14 px-1 text-[10px] font-semibold text-primary tabular-nums">
            {changeCount > 0 ? changeCount : `↑${aheadCount}`}
          </span>
        )}
      </PopoverTrigger>

      <PopoverContent align="end" className="w-88 space-y-3 p-3.5 text-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <GitBranch className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate font-semibold text-foreground">
              {gitStatus?.isRepo ? `Git · ${gitStatus.branch || "main"}` : "Git 版本同步"}
            </span>
            {aheadCount > 0 && (
              <span className="inline-flex items-center gap-0.5 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-foreground tabular-nums">
                <ArrowUp className="size-2.5" aria-hidden="true" />
                {aheadCount}
              </span>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="刷新 Git 状态"
            disabled={busy !== null}
            onClick={() => {
              setBusy("refresh");
              void onRefresh().finally(() => setBusy(null));
            }}
          >
            <RefreshCw className={cn("size-3.5", busy === "refresh" && "motion-safe:animate-spin")} aria-hidden="true" />
          </Button>
        </div>

        {!gitStatus || !gitStatus.available ? (
          <p className="text-muted-foreground">当前环境未检测到 Git，或运行在演示内存模式。</p>
        ) : !gitStatus.isRepo ? (
          <form className="space-y-2.5" onSubmit={runInit}>
            <p className="leading-5 text-muted-foreground">
              当前工作区还不是 Git 仓库。初始化后将自动忽略 <code className="rounded bg-muted px-1">.refolio/</code> 与 <code className="rounded bg-muted px-1">dist/</code>，方便推送到 GitHub。
            </p>
            <Input
              value={remoteDraft}
              onChange={(e) => setRemoteDraft(e.target.value)}
              placeholder="可选：GitHub 远程仓库地址 (https:// 或 git@...)"
              disabled={busy !== null}
              aria-label="远程仓库地址"
              className="h-8 font-mono text-[11px]"
            />
            <Button type="submit" size="sm" className="w-full" disabled={busy !== null}>
              {busy === "init" && <Loader2 data-icon="inline-start" className="motion-safe:animate-spin" aria-hidden="true" />}
              初始化 Git 仓库
            </Button>
          </form>
        ) : (
          <>
            {/* Remote bar */}
            <div className="space-y-1.5 rounded-lg border border-border bg-muted/25 px-2.5 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
                  <Link2 className="size-3 shrink-0" aria-hidden="true" />
                  <span className="truncate font-mono">
                    {gitStatus.remoteUrl || "未配置远程仓库 (origin)"}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setRemoteDraft(gitStatus.remoteUrl || "");
                    setEditingRemote((v) => !v);
                  }}
                  className="shrink-0 cursor-pointer text-[11px] font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {editingRemote ? "取消" : (gitStatus.remoteUrl ? "修改" : "绑定")}
                </button>
              </div>
              {editingRemote && (
                <form className="flex items-center gap-1.5 pt-1" onSubmit={runSaveRemote}>
                  <Input
                    value={remoteDraft}
                    onChange={(e) => setRemoteDraft(e.target.value)}
                    placeholder="git@github.com:user/notes.git"
                    disabled={busy !== null}
                    aria-label="远程仓库 origin 地址"
                    className="h-7 flex-1 bg-background font-mono text-[11px]"
                  />
                  <Button type="submit" size="xs" disabled={busy !== null || !remoteDraft.trim()}>
                    保存
                  </Button>
                </form>
              )}
              {gitStatus.lastCommit && (
                <div className="truncate text-[11px] text-muted-foreground">
                  最近提交 <code className="font-mono text-foreground">{gitStatus.lastCommit.shortHash}</code> · {gitStatus.lastCommit.message}
                </div>
              )}
            </div>

            {/* Changed files */}
            {changeCount > 0 ? (
              <div className="space-y-1">
                <div className="text-[11px] font-medium text-muted-foreground">
                  待提交变更（{changeCount}）
                </div>
                <ul className="studio-scroll-region max-h-32 space-y-0.5 overflow-y-auto rounded-md border border-border bg-background p-1.5 font-mono text-[11px]">
                  {gitStatus.changes.slice(0, 40).map((ch) => {
                    const badge = CHANGE_BADGE[ch.status] || { label: ch.status, cls: "text-muted-foreground" };
                    return (
                      <li key={`${ch.status}:${ch.path}`} className="flex items-center gap-2 px-1 py-0.5">
                        <span className={cn("w-3 shrink-0 font-semibold", badge.cls)}>{badge.label}</span>
                        <span className="truncate text-foreground">{ch.path}</span>
                      </li>
                    );
                  })}
                  {changeCount > 40 && (
                    <li className="px-1 py-0.5 text-muted-foreground">… 其余 {changeCount - 40} 个文件</li>
                  )}
                </ul>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 text-muted-foreground">
                <CheckCircle2 className="size-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <span>工作区已干净，暂无未提交改动</span>
              </div>
            )}

            {/* Commit & Push Form */}
            {changeCount > 0 && (
              <form
                className="space-y-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void runCommit(Boolean(gitStatus.remoteUrl));
                }}
              >
                <Input
                  value={commitMsg}
                  onChange={(e) => setCommitMsg(e.target.value)}
                  placeholder="提交说明（默认：docs: update refolio workspace）"
                  disabled={busy !== null}
                  aria-label="Git 提交说明"
                  className="h-8 text-xs"
                />
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="flex-1"
                    disabled={busy !== null}
                    onClick={() => { void runCommit(false); }}
                  >
                    {busy === "commit" ? (
                      <Loader2 data-icon="inline-start" className="motion-safe:animate-spin" aria-hidden="true" />
                    ) : (
                      <GitCommitHorizontal data-icon="inline-start" aria-hidden="true" />
                    )}
                    仅提交
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    className="flex-1"
                    disabled={busy !== null || !gitStatus.remoteUrl}
                    title={!gitStatus.remoteUrl ? "请先绑定远程仓库 (origin)" : undefined}
                  >
                    {busy === "push" ? (
                      <Loader2 data-icon="inline-start" className="motion-safe:animate-spin" aria-hidden="true" />
                    ) : (
                      <UploadCloud data-icon="inline-start" aria-hidden="true" />
                    )}
                    提交并推送
                  </Button>
                </div>
              </form>
            )}

            {/* Standalone Push when working tree is clean but ahead > 0 or has commits with remote */}
            {changeCount === 0 && gitStatus.hasCommits && gitStatus.remoteUrl && (
              <Button
                type="button"
                size="sm"
                variant={aheadCount > 0 ? "default" : "outline"}
                className="w-full"
                disabled={busy !== null}
                onClick={() => { void runPushOnly(); }}
              >
                {busy === "push" ? (
                  <Loader2 data-icon="inline-start" className="motion-safe:animate-spin" aria-hidden="true" />
                ) : (
                  <UploadCloud data-icon="inline-start" aria-hidden="true" />
                )}
                {aheadCount > 0 ? `推送 ${aheadCount} 个本地提交到远程` : "推送到远程仓库"}
              </Button>
            )}
          </>
        )}

        {feedback && (
          <p
            role={feedback.kind === "error" ? "alert" : "status"}
            className={cn(
              "rounded-md px-2.5 py-1.5 text-[11px] break-words",
              feedback.kind === "error"
                ? "border border-destructive/30 bg-destructive/8 text-destructive"
                : "border border-border bg-muted/50 text-foreground"
            )}
          >
            {feedback.text}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
