import { useEffect, useRef, useState } from "react";
import {
  Archive,
  CheckCircle2,
  Eye,
  EyeOff,
  Keyboard,
  Link2,
  Monitor,
  Moon,
  Palette,
  Server,
  Sun
} from "lucide-react";
import { Badge } from "@refolio/ui/components/badge";
import { Button } from "@refolio/ui/components/button";
import { Input } from "@refolio/ui/components/input";
import { Kbd } from "@refolio/ui/components/kbd";
import { RadioGroup, RadioGroupItem } from "@refolio/ui/components/radio-group";
import { cn } from "../lib/utils";
import {
  applyColorScheme,
  getSystemPrefersDark,
  readStoredColorScheme,
  subscribeColorSchemeStorage,
  type StudioColorScheme
} from "../lib/theme";
import type { PendingPairRequest, StudioBackendMode, StudioHealthInfo } from "../storage/studio-db";
import { pruneUnusedAssets, reindexWorkspace } from "../storage/studio-db";
import { ConfirmDialog } from "../components/ConfirmDialog";

type SettingsViewProps = {
  backendMode: StudioBackendMode;
  studioHealth: StudioHealthInfo | null;
  workspaceDir?: string;
  pendingPairs: PendingPairRequest[];
  needsRemoteToken: boolean;
  savedRemoteToken: string | null;
  projectCount: number;
  sourceCount: number;
  onApprovePair: (id: string) => void;
  onRejectPair: (id: string) => void;
  onUpdateRemoteToken: (token: string | null) => Promise<void>;
  onRefreshSnapshot: () => Promise<void>;
  onOpenWorkspaceSwitcher?: () => void;
  onTriggerImport: () => void;
  onExportSourcesPack: () => void;
};

type SettingsSection = "appearance" | "runtime" | "pairing" | "data" | "shortcuts";

const MODE_LABELS: Record<StudioBackendMode, { title: string; desc: string }> = {
  desktop: { title: "桌面端模式 (Wails v3)", desc: "本地目录为唯一真相源（MDX / YAML / 全局 assets），可直接作为 GitHub 仓库管理与自动发站。" },
  local: { title: "本地服务模式 (Local HTTP)", desc: "连接本地 Go HTTP 服务，直接读写本地工作区目录并支持 fsnotify 热同步与扩展配对。" },
  remote: { title: "远程服务模式 (Remote Web)", desc: "通过 Bearer Token 连接远程部署的 Refolio Studio 实例。" },
  memory: { title: "演示内存模式 (Memory)", desc: "未检测到本地/远程后端，当前修改仅保存在浏览器内存中，刷新后重置。" }
};

export function SettingsView({
  backendMode,
  studioHealth,
  workspaceDir,
  pendingPairs,
  needsRemoteToken,
  savedRemoteToken,
  projectCount,
  sourceCount,
  onApprovePair,
  onRejectPair,
  onUpdateRemoteToken,
  onRefreshSnapshot,
  onOpenWorkspaceSwitcher,
  onTriggerImport,
  onExportSourcesPack
}: SettingsViewProps) {
  const [activeSection, setActiveSection] = useState<SettingsSection>(
    pendingPairs.length > 0 || needsRemoteToken ? "pairing" : "appearance"
  );
  const [colorScheme, setColorScheme] = useState<StudioColorScheme>(readStoredColorScheme);
  const [systemDark, setSystemDark] = useState<boolean>(getSystemPrefersDark);
  const [tokenDraft, setTokenDraft] = useState(savedRemoteToken || "");
  const [showToken, setShowToken] = useState(false);
  const [savingToken, setSavingToken] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [confirmCleanup, setConfirmCleanup] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [cleanupResult, setCleanupResult] = useState("");
  const detailRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const unsub = subscribeColorSchemeStorage(setColorScheme);
    const mq = typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: dark)")
      : null;
    const onMqChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq?.addEventListener("change", onMqChange);
    return () => {
      unsub();
      mq?.removeEventListener("change", onMqChange);
    };
  }, []);

  const handleSelectColorScheme = (next: StudioColorScheme) => {
    setColorScheme(next);
    applyColorScheme(next, true);
  };

  const modeInfo = MODE_LABELS[backendMode];
  const modifierKey = /Mac|Darwin/i.test(navigator.platform || navigator.userAgent || "") ? "⌘" : "Ctrl";

  function selectSection(section: SettingsSection) {
    if (section === activeSection) return;
    setActiveSection(section);
    if (detailRef.current) detailRef.current.scrollTop = 0;
  }

  const handleSubmitToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingToken(true);
    try {
      await onUpdateRemoteToken(tokenDraft.trim() || null);
    } finally {
      setSavingToken(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshSnapshot();
    } finally {
      setRefreshing(false);
    }
  };

  const navItems: Array<{
    id: SettingsSection;
    label: string;
    icon: typeof Palette;
    badge?: number;
  }> = [
    { id: "appearance", label: "外观", icon: Palette },
    { id: "runtime", label: "运行环境", icon: Server },
    {
      id: "pairing",
      label: backendMode === "remote" ? "扩展与认证" : "扩展配对",
      icon: Link2,
      badge: pendingPairs.length + (needsRemoteToken ? 1 : 0)
    },
    { id: "data", label: "数据与备份", icon: Archive },
    { id: "shortcuts", label: "快捷键", icon: Keyboard }
  ];

  const colorSchemes: Array<{
    value: StudioColorScheme;
    label: string;
    description?: string;
    icon: typeof Monitor;
  }> = [
    { value: "system", label: "跟随系统", description: systemDark ? "当前系统为深色" : "当前系统为浅色", icon: Monitor },
    { value: "light", label: "浅色纸面", icon: Sun },
    { value: "dark", label: "深石墨色", icon: Moon }
  ];

  return (
    <div className="studio-settings flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      <div className="studio-settings-layout flex min-h-0 flex-1 overflow-hidden">
        <aside className="studio-settings-sidebar flex shrink-0 flex-col gap-4 bg-sidebar/50 px-2.5 pb-3">
          <header className="wails-drag-bar px-2.5 pt-6">
            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">设置</h1>
          </header>
          <nav aria-label="设置分类" className="studio-settings-nav flex flex-wrap gap-1">
            {navItems.map(({ id, label, icon: Icon, badge }) => (
              <button
                key={id}
                type="button"
                aria-current={activeSection === id ? "page" : undefined}
                onClick={() => selectSection(id)}
                className={cn(
                  "flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                  activeSection === id
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                )}
              >
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                <span>{label}</span>
                {Boolean(badge) && (
                  <Badge variant="secondary" className="ml-auto bg-proofing-soft text-proofing tabular-nums">
                    {badge}<span className="sr-only"> 个待处理</span>
                  </Badge>
                )}
              </button>
            ))}
          </nav>
        </aside>

        <div ref={detailRef} className="studio-scroll-region min-h-0 min-w-0 flex-1 overflow-y-auto px-4 pb-6 sm:px-8">
          <div aria-hidden="true" className="wails-drag-bar -mx-4 h-6 sm:-mx-8" />
          <div className="mx-auto max-w-(--studio-form-width) text-sm">
            {activeSection === "appearance" && (
              <section aria-labelledby="settings-appearance-heading" className="flex flex-col gap-5">
                <header className="wails-drag-bar">
                  <h2 id="settings-appearance-heading" className="text-xl font-semibold tracking-tight sm:text-2xl">
                    外观与主题
                  </h2>
                </header>

                <div className="flex flex-col gap-2">
                  <h3 id="settings-color-heading" className="text-sm font-medium">界面色彩模式</h3>
                  <RadioGroup
                    value={colorScheme}
                    onValueChange={handleSelectColorScheme}
                    aria-labelledby="settings-color-heading"
                    className="gap-0 divide-y divide-(--studio-chrome-border) border-y border-(--studio-chrome-border)"
                  >
                    {colorSchemes.map(({ value, label, description, icon: Icon }) => {
                      const inputId = `settings-theme-${value}`;
                      return (
                        <label
                          key={value}
                          htmlFor={inputId}
                          className="flex min-h-12 cursor-pointer items-center gap-3 px-2 py-2.5 transition-colors hover:bg-muted/50"
                        >
                          <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span id={inputId + "-name"} className="font-medium">{label}</span>
                            {description && <span id={inputId + "-description"} className="text-xs text-muted-foreground">{description}</span>}
                          </span>
                          <RadioGroupItem
                            id={inputId}
                            value={value}
                            aria-labelledby={inputId + "-name"}
                            aria-describedby={description ? inputId + "-description" : undefined}
                          />
                        </label>
                      );
                    })}
                  </RadioGroup>
                </div>
              </section>
            )}

            {activeSection === "runtime" && (
              <section aria-labelledby="settings-runtime-heading" className="flex flex-col gap-5">
                <header className="wails-drag-bar flex flex-wrap items-center justify-between gap-3">
                  <h2 id="settings-runtime-heading" className="text-xl font-semibold tracking-tight sm:text-2xl">
                    运行环境
                  </h2>
                  <Button
                    variant="outline"
                    disabled={refreshing || backendMode === "memory"}
                    onClick={() => { void handleRefresh(); }}
                  >
                    {refreshing ? "同步中…" : "重新同步"}
                  </Button>
                </header>
                <div className="flex flex-col gap-1.5">
                  <h3 className="font-medium">{modeInfo.title}</h3>
                  <p className="text-sm leading-relaxed text-muted-foreground">{modeInfo.desc}</p>
                </div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-4 border-y border-(--studio-chrome-border) py-4 sm:grid-cols-4">
                  {[
                    { label: "项目数量", value: projectCount },
                    { label: "素材会话", value: sourceCount },
                    { label: "服务版本", value: studioHealth?.version || "—" },
                    { label: "监听端口", value: studioHealth?.port ? String(studioHealth.port) : "—" }
                  ].map(({label, value}) => (
                    <div key={label} className="flex min-w-0 flex-col gap-1">
                      <dt className="text-xs text-muted-foreground">{label}</dt>
                      <dd className="text-base font-semibold break-anywhere tabular-nums">{value}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}

            {activeSection === "pairing" && (
              <div className="flex flex-col gap-7">
                {backendMode === "remote" && (
                  <section aria-labelledby="settings-remote-heading" className="flex flex-col gap-4">
                    <header className="flex flex-col gap-1.5">
                      <h2 id="settings-remote-heading" className="text-xl font-semibold tracking-tight sm:text-2xl">
                        远程 Studio 认证
                      </h2>
                      <p className="text-sm text-muted-foreground">
                        {needsRemoteToken
                          ? "输入 Bearer Token 连接远程服务。"
                          : "可更新 Token，或清空后保存以移除本地认证。"}
                      </p>
                    </header>
                    <form onSubmit={(e) => { void handleSubmitToken(e); }} className="flex flex-col gap-2 border-t border-(--studio-chrome-border) pt-4">
                      <label htmlFor="settings-remote-token" className="text-xs font-medium">Bearer Token</label>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="relative min-w-0 flex-[1_1_12rem]">
                          <Input
                            id="settings-remote-token"
                            type={showToken ? "text" : "password"}
                            autoComplete="current-password"
                            value={tokenDraft}
                            onChange={(e) => setTokenDraft(e.target.value)}
                            placeholder="rfl_..."
                            className="w-full pr-9 font-mono"
                          />
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            type="button"
                            aria-pressed={showToken}
                            aria-label={showToken ? "隐藏 Token" : "显示 Token"}
                            onClick={() => setShowToken((v) => !v)}
                            className="absolute top-1/2 right-1.5 -translate-y-1/2"
                          >
                            {showToken ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                          </Button>
                        </div>
                        <Button type="submit" disabled={savingToken}>
                          {savingToken ? "验证中…" : "保存并连接"}
                        </Button>
                      </div>
                    </form>
                  </section>
                )}

                <section aria-labelledby="settings-pairing-heading" className="flex flex-col gap-4">
                  <header className="flex flex-col gap-1.5">
                    <h2 id="settings-pairing-heading" className="wails-drag-bar text-xl font-semibold tracking-tight sm:text-2xl">
                      扩展配对
                    </h2>
                    <p className="text-sm text-muted-foreground">
                      从 Refolio Chrome 扩展发起配对，在这里核对确认码。
                    </p>
                  </header>

                  {pendingPairs.length === 0 ? (
                    <div className="flex items-center gap-2 border-y border-(--studio-chrome-border) py-3.5 text-muted-foreground">
                      <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                      当前没有待审批的请求。
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {pendingPairs.map((pair) => (
                        <div
                          key={pair.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-proofing/25 bg-proofing-soft p-3.5"
                        >
                          <div className="flex min-w-0 flex-col gap-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-medium break-anywhere">{pair.clientName}</span>
                              <code className="rounded bg-background px-1.5 py-0.5 font-mono text-xs ring-1 ring-border">
                                {pair.code}
                              </code>
                            </div>
                            <span className="text-xs text-muted-foreground tabular-nums">
                              {new Date(pair.createdAt).toLocaleString()}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <Button onClick={() => onApprovePair(pair.id)}>允许配对</Button>
                            <Button variant="outline" onClick={() => onRejectPair(pair.id)}>拒绝</Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}

            {activeSection === "data" && (
              <section aria-labelledby="settings-data-heading" className="flex flex-col gap-5">
                <h2 id="settings-data-heading" className="wails-drag-bar text-xl font-semibold tracking-tight sm:text-2xl">
                  数据与备份
                </h2>

                <div className="divide-y divide-(--studio-chrome-border) border-y border-(--studio-chrome-border)">
                  <div className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                    <div className="flex flex-col gap-1">
                      <h3 className="font-medium">导入会话或项目</h3>
                      <p className="text-xs text-muted-foreground">支持会话源包、项目工程包和 JSON 文件。</p>
                    </div>
                    <Button variant="outline" onClick={onTriggerImport}>选择文件</Button>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                    <div className="flex flex-col gap-1">
                      <h3 className="font-medium">备份素材库</h3>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        将 {sourceCount} 个原始会话导出为 ZIP。
                      </p>
                    </div>
                    <Button variant="outline" disabled={sourceCount === 0} onClick={onExportSourcesPack}>
                      下载备份
                    </Button>
                  </div>
                  {backendMode !== "memory" && workspaceDir && (
                    <div className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                      <div className="flex min-w-0 flex-col gap-1">
                        <h3 className="font-medium">本地工作区目录</h3>
                        <code className="break-all text-xs text-muted-foreground">{workspaceDir}</code>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {onOpenWorkspaceSwitcher && backendMode !== "remote" && (
                          <Button variant="outline" onClick={onOpenWorkspaceSwitcher}>
                            切换 / 新建目录
                          </Button>
                        )}
                        <Button
                          variant="outline"
                          disabled={refreshing}
                          onClick={() => {
                            setRefreshing(true);
                            void reindexWorkspace()
                              .then(() => onRefreshSnapshot())
                              .then(() => setCleanupResult("已重建本地派生索引 (.refolio/index.db)"))
                              .catch((reason: unknown) => setCleanupResult(reason instanceof Error ? reason.message : "重建索引失败"))
                              .finally(() => setRefreshing(false));
                          }}
                        >
                          {refreshing ? "重建中…" : "重建本地索引"}
                        </Button>
                      </div>
                    </div>
                  )}
                  {backendMode !== "memory" && (
                    <div className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                      <div className="flex flex-col gap-1">
                        <h3 className="font-medium">全局共享资产 GC</h3>
                        <p className="text-xs text-muted-foreground">清理 `assets/` 中不再被素材或 MDX 页面引用的孤立文件。</p>
                        {cleanupResult && <p role="status" className="text-xs text-muted-foreground">{cleanupResult}</p>}
                      </div>
                      <Button variant="outline" disabled={cleaning} onClick={() => setConfirmCleanup(true)}>
                        {cleaning ? "正在清理…" : "清理孤立资产"}
                      </Button>
                    </div>
                  )}
                </div>
                <ConfirmDialog
                  open={confirmCleanup}
                  title="清理未被引用的全局资产？"
                  message="将扫描 sources/ 与 projects/ 中的全部引用，并永久删除 assets/ 中未被任何文件引用的孤立文件。"
                  confirmLabel="清理"
                  destructive
                  onCancel={() => setConfirmCleanup(false)}
                  onConfirm={() => {
                    setConfirmCleanup(false);
                    setCleaning(true);
                    void pruneUnusedAssets()
                      .then((res) => setCleanupResult(res.deletedCount ? `已清理 ${res.deletedCount} 个孤立文件` : "没有可清理的孤立文件"))
                      .catch((reason: unknown) => setCleanupResult(reason instanceof Error ? reason.message : "清理失败"))
                      .finally(() => setCleaning(false));
                  }}
                />
              </section>
            )}

            {activeSection === "shortcuts" && (
              <section aria-labelledby="settings-shortcuts-heading" className="flex flex-col gap-5">
                <h2 id="settings-shortcuts-heading" className="wails-drag-bar text-xl font-semibold tracking-tight sm:text-2xl">
                  快捷键
                </h2>
                {[
                  {
                    title: "工作区",
                    items: [
                      { keys: [modifierKey, "1"], label: "切换到项目工作区" },
                      { keys: [modifierKey, "2"], label: "切换到素材库" },
                      { keys: [modifierKey, "3"], label: "切换到站点与发布" },
                      { keys: [modifierKey, "4"], label: "切换到设置" }
                    ]
                  },
                  {
                    title: "编辑器",
                    items: [
                      { keys: [modifierKey, "\\"], label: "展开或收起目录" },
                      { keys: ["Esc"], label: "完成当前 Markdown 块编辑" },
                      { keys: [modifierKey, "Enter"], label: "保存并退出 Markdown 块编辑" }
                    ]
                  }
                ].map(({ title, items }) => (
                  <div key={title} className="flex flex-col gap-2">
                    <h3 className="font-medium">{title}</h3>
                    <dl className="divide-y divide-(--studio-chrome-border) border-y border-(--studio-chrome-border)">
                      {items.map(({ keys, label }) => (
                        <div key={label} className="flex items-center justify-between gap-3 py-2.5">
                          <dt>{label}</dt>
                          <dd className="flex shrink-0 items-center gap-1">
                            {keys.map((key) => <Kbd key={key}>{key}</Kbd>)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                ))}
              </section>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
