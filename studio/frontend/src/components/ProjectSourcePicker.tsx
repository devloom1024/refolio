import { useId, useMemo, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import type { PageInitStrategy, SourceConversation, SourceSortOrder } from "@core/contracts";
import { sortSources } from "@core/project";
import { Checkbox } from "@refolio/ui/components/checkbox";

export type ProjectSourceOptions = {
  strategy: PageInitStrategy;
};

export function useProjectSourceSelection(sources: SourceConversation[], initialSelectedIds?: string[]) {
  const [sortOrder, setSortOrder] = useState<SourceSortOrder>("selection");
  const [orderedIds, setOrderedIds] = useState<string[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[] | null>(() => initialSelectedIds ?? null);
  const [strategy, setStrategy] = useState<PageInitStrategy>("assistant-per-page");

  const sourceMap = useMemo(() => new Map(sources.map((s) => [s.id, s])), [sources]);

  const displayedSources = useMemo(() => {
    const ordered = new Set(orderedIds);
    const base = [
      ...orderedIds.map((id) => sourceMap.get(id)).filter((source): source is SourceConversation => Boolean(source)),
      ...sources.filter((source) => !ordered.has(source.id))
    ];
    return sortOrder === "selection" ? base : sortSources(base, sortOrder);
  }, [orderedIds, sourceMap, sortOrder, sources]);

  const moveSource = (index: number, delta: number) => {
    const currentOrder = displayedSources.map((s) => s.id);
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= currentOrder.length) return;
    const [moved] = currentOrder.splice(index, 1);
    currentOrder.splice(nextIdx, 0, moved!);
    setSortOrder("selection");
    setOrderedIds(currentOrder);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((previous) => {
      const current = previous ?? sources.map((source) => source.id);
      return current.includes(id) ? current.filter((selected) => selected !== id) : [...current, id];
    });
  };

  const selectedSources = displayedSources.filter((source) => selectedIds === null || selectedIds.includes(source.id));
  return {
    sources, sortOrder, setSortOrder, selectedIds, selectedSources, displayedSources,
    strategy, setStrategy, moveSource, toggleSelect
  };
}

export function ProjectSourcePicker({ selection }: { selection: ReturnType<typeof useProjectSourceSelection> }) {
  const idPrefix = useId();
  const {
    sources, sortOrder, setSortOrder, selectedIds, selectedSources, displayedSources,
    strategy, setStrategy, moveSource, toggleSelect
  } = selection;

  return (
    <div className="flex flex-col gap-4 text-xs">
      {/* Step 1: Select & Order Sources */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-foreground">选择素材会话 ({selectedSources.length}/{sources.length})</span>
          <div className="flex items-center gap-1 rounded-full bg-muted p-0.5 text-[10.5px]" role="group" aria-label="排序方式">
            {([
              ["selection", "手动顺序"],
              ["natural-title", "标题编号"],
              ["created-time", "时间顺序"]
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={sortOrder === key}
                onClick={() => setSortOrder(key)}
                className={`cursor-pointer rounded-full px-2 py-0.5 font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                  sortOrder === key ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="studio-scroll-region max-h-44 space-y-1 overflow-y-auto rounded-xl border border-border bg-background/60 p-2">
          {displayedSources.map((src, idx) => {
            const checked = selectedIds === null || selectedIds.includes(src.id);
            const checkboxId = `project-source-${idPrefix}-${src.id}`;
            return (
              <div
                key={src.id}
                className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-secondary/60"
              >
                <label htmlFor={checkboxId} className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                  <Checkbox
                    id={checkboxId}
                    checked={checked}
                    onCheckedChange={() => toggleSelect(src.id)}
                  />
                  <span className="font-mono text-[10.5px] text-muted-foreground">{idx + 1}.</span>
                  <span className="truncate font-medium text-foreground">{src.document.title || src.id}</span>
                  <span className="shrink-0 text-[10.5px] text-muted-foreground">
                    ({src.document.messages.length}条)
                  </span>
                </label>
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveSource(idx, -1)}
                    aria-label={`上移 ${src.document.title || src.id}`}
                    className="inline-flex min-h-6 min-w-6 cursor-pointer items-center justify-center rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-30"
                  >
                    <ArrowUp className="size-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === displayedSources.length - 1}
                    onClick={() => moveSource(idx, 1)}
                    aria-label={`下移 ${src.document.title || src.id}`}
                    className="inline-flex min-h-6 min-w-6 cursor-pointer items-center justify-center rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-30"
                  >
                    <ArrowDown className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Step 2: Page Strategy */}
      <fieldset className="border-0 p-0">
        <legend className="mb-2.5 font-semibold text-foreground">拆页方式</legend>
        <div className="space-y-1.5">
          {([
            ["assistant-per-page", "每条助手回复建 1 页（推荐）", "自动跳过用户提问 prompt，以每条 ChatGPT 回复的主标题独立建页并拆解为可编辑块"],
            ["qa-pair-per-page", "一问一答配对建 1 页", "将相邻的「提问 + 回复」合并到同一页，各自拆为可独立编辑的内容块"],
            ["whole-session-one-page", "整个会话合并为 1 页", "适合整个会话围绕同一主题展开，将全部内容块依次排入同一页面"]
          ] as const).map(([key, title, desc]) => (
            <label
              key={key}
              className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 transition-colors ${
                strategy === key ? "border-primary bg-secondary/50" : "border-border hover:bg-secondary/30"
              }`}
            >
              <input
                type="radio"
                name={idPrefix + "-page-strategy"}
                checked={strategy === key}
                onChange={() => setStrategy(key)}
                className="mt-0.5 accent-primary"
              />
              <div>
                <div className="font-medium text-foreground">{title}</div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">{desc}</div>
              </div>
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
