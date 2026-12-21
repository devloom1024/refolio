import { useState } from "react";
import { Download } from "lucide-react";
import type { ExportFormat, ExportSettings, ExportSplitMode } from "@core/contracts";
import { Button } from "@refolio/ui/components/button";
import { Checkbox } from "@refolio/ui/components/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@refolio/ui/components/dialog";

type ExportModalProps = {
  projectTitle: string;
  sectionCount: number;
  pageCount: number;
  initialSettings: ExportSettings;
  onExport: (format: ExportFormat, settings: ExportSettings) => void;
  onClose: () => void;
};

const FORMAT_CARDS: Array<{ id: ExportFormat; title: string; badge: string; desc: string }> = [
  {
    id: "html-package",
    title: "离线 HTML 交互包",
    badge: "高保真交互",
    desc: "完整保留所有交互组件、图表、公式与高清原图，双击 index.html 即可离线阅读"
  },
  {
    id: "markdown-package",
    title: "Obsidian Markdown 资源包",
    badge: "知识库推荐",
    desc: "零 JSX 纯净 .md + 外置 SVG/图片，放入 Obsidian Vault 直接阅读与双链检索"
  },
  {
    id: "mdx-package",
    title: "VS Code MDX 资源包",
    badge: "开发者文档",
    desc: "适配 VS Code MDX Preview / Astro / Next.js / Docusaurus，附带纯 JS 运行时"
  },
  {
    id: "markdown",
    title: "纯 Markdown 文本",
    badge: "轻量分享",
    desc: "不含本地图片文件的纯文本 .md（分文件模式自动打包为 ZIP）"
  },
  {
    id: "source-package",
    title: "项目无损工程包 (-source.zip)",
    badge: "备份 / 迁移",
    desc: "打包本项目全部内容块、关联原始会话与本地图片，可拖入任意 Studio 继续无损编辑"
  }
];

export function ExportModal({
  projectTitle,
  sectionCount,
  pageCount,
  initialSettings,
  onExport,
  onClose
}: ExportModalProps) {
  const [format, setFormat] = useState<ExportFormat>(pageCount > 0 ? "html-package" : "source-package");
  const [splitMode, setSplitMode] = useState<ExportSplitMode>(
    initialSettings.splitMode === "single" || initialSettings.splitMode === "per-section"
      ? initialSettings.splitMode
      : "per-page"
  );
  const [includeIndex, setIncludeIndex] = useState(initialSettings.includeIndex);

  const handleConfirm = () => {
    onExport(format, {
      ...initialSettings,
      splitMode,
      includeIndex
    });
    onClose();
  };

  return (
    <Dialog open onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <DialogContent className="flex max-h-[88vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="border-b border-border px-5 py-3.5 pr-12">
          <DialogTitle className="text-sm font-semibold text-foreground">
            导出《{projectTitle || "未命名项目"}》
          </DialogTitle>
          <DialogDescription className="text-[11px]">
            当前包含 {sectionCount} 个分组 · {pageCount} 个页面（已自动跳过隐藏块并应用所有编辑）
          </DialogDescription>
        </DialogHeader>

        <div className="studio-scroll-region min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          {/* Format cards */}
          <div className="space-y-2">
            <div className="font-semibold text-foreground">1. 选择导出格式</div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="group" aria-label="导出格式">
              {FORMAT_CARDS.filter((card) => pageCount > 0 || card.id === "source-package").map((card) => (
                <button
                  key={card.id}
                  type="button"
                  aria-pressed={format === card.id}
                  onClick={() => setFormat(card.id)}
                  className={`cursor-pointer rounded-xl border p-3 text-left transition-all focus-visible:outline-2 focus-visible:outline-ring ${
                    format === card.id
                      ? "border-primary bg-secondary/70 ring-1 ring-primary/20"
                      : "border-border bg-background/60 hover:border-input hover:bg-secondary/40"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">{card.title}</span>
                    <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                      {card.badge}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-4 text-muted-foreground">{card.desc}</p>
                </button>
              ))}
            </div>
          </div>

          {/* File Granularity */}
          {format !== "source-package" && (
            <div className="space-y-2">
              <div className="font-semibold text-foreground">2. 选择文件拆分粒度</div>
              <div className="grid grid-cols-3 gap-2" role="group" aria-label="文件拆分粒度">
                {([
                  ["per-page", "按「页面」分文件", "每页独立文件，多分组自动建目录（推荐）"],
                  ["per-section", "按「分组」分文件", "每组合并为 1 个文件，适合长文阅读"],
                  ["single", "合并单文件", "全部内容合并为 1 个文件"]
                ] as const).map(([mode, label, desc]) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={splitMode === mode}
                    onClick={() => setSplitMode(mode)}
                    className={`cursor-pointer rounded-xl border p-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                      splitMode === mode
                        ? "border-primary bg-secondary/70"
                        : "border-border bg-background/60 hover:bg-secondary/40"
                    }`}
                  >
                    <div className="font-semibold text-foreground">{label}</div>
                    <div className="mt-1 text-[10.5px] leading-4 text-muted-foreground">{desc}</div>
                  </button>
                ))}
              </div>

              {splitMode !== "single" && (
                <label htmlFor="export-include-index" className="mt-2 flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-border bg-background/60 px-3 py-2">
                  <span className="text-foreground">生成总目录索引页（index.html / index.md）</span>
                  <Checkbox
                    id="export-include-index"
                    checked={includeIndex}
                    onCheckedChange={(checked) => setIncludeIndex(Boolean(checked))}
                  />
                </label>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="mx-0 mb-0 rounded-b-xl border-t border-border bg-muted/40 px-5 py-3">
          <Button type="button" variant="ghost" onClick={onClose}>取消</Button>
          <Button type="button" autoFocus className="gap-1.5" onClick={handleConfirm}>
            <Download className="size-3.5" aria-hidden="true" />
            <span>开始导出</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
