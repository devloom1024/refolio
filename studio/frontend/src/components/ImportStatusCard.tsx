import { X } from "lucide-react";
import { Button } from "@refolio/ui/components/button";
import { Progress } from "@refolio/ui/components/progress";
import { formatImportFailureSummary, type ImportProgress, type ImportReport } from "../state/useStudioStore";

export const IMPORT_PHASE_LABEL = {
  parsing: "正在解析文件",
  saving: "正在保存素材"
};

type ImportStatusCardProps = {
  progress: ImportProgress | null;
  report: ImportReport | null;
  onRetry: () => void;
  onDismiss: () => void;
};

export function ImportStatusCard({ progress, report, onRetry, onDismiss }: ImportStatusCardProps) {
  if (progress) {
    const label = IMPORT_PHASE_LABEL[progress.phase];
    const count = progress.phase === "parsing" && progress.total > 1
      ? `已解析 ${progress.parsed} / ${progress.total}`
      : null;
    return (
      <div className="flex flex-col gap-2 rounded-lg border border-(--studio-chrome-border) bg-card px-3 py-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs">
          <p className="font-medium">{label}</p>
          {count && <span className="text-muted-foreground tabular-nums">{count}</span>}
        </div>
        {progress.phase === "parsing" && (
          <p className="truncate text-xs text-muted-foreground" title={progress.fileName}>{progress.fileName}</p>
        )}
        <Progress value={null} aria-label={count ? `${label}，${count}` : label} className="studio-import-progress" />
      </div>
    );
  }

  if (!report || report.failures.length === 0) return null;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-destructive/30 bg-card px-3 py-2.5 text-xs">
      <div className="flex items-start justify-between gap-2">
        <p role="status" className="font-medium leading-6">
          {formatImportFailureSummary(report.succeeded, report.failures.length)}
        </p>
        <Button type="button" size="icon-xs" variant="ghost" onClick={onDismiss} aria-label="关闭导入结果">
          <X aria-hidden="true" />
        </Button>
      </div>
      <ul role="list" className="flex max-h-36 flex-col gap-2 overflow-y-auto">
        {report.failures.map(({ file, message }, index) => (
          <li key={index} className="flex flex-col gap-0.5 break-anywhere">
            <span className="font-medium">{file.name}</span>
            <span className="text-muted-foreground">{message}</span>
          </li>
        ))}
      </ul>
      <Button type="button" size="sm" variant="outline" className="self-start" onClick={onRetry}>
        重试失败项
      </Button>
    </div>
  );
}
