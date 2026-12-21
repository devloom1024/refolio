import { useId, useMemo, useState } from "react";
import type { SitePageTemplates, SiteTemplatePage } from "@core/contracts";
import {
  compileSiteTemplate,
  MAX_SITE_TEMPLATE_LENGTH,
  SITE_TEMPLATE_FIELDS,
  SITE_TEMPLATE_PAGES,
  SITE_TEMPLATE_STARTERS
} from "@site/page-layout";
import { Button } from "@refolio/ui/components/button";
import { NativeSelect, NativeSelectOption } from "@refolio/ui/components/native-select";
import { Textarea } from "@refolio/ui/components/textarea";

export function SiteTemplateEditor({ templates, onChange }: {
  templates?: SitePageTemplates;
  onChange: (page: SiteTemplatePage, source: string | undefined) => void;
}) {
  const [page, setPage] = useState<SiteTemplatePage>("home");
  const id = useId();
  const source = templates?.[page];
  const { label, slots } = SITE_TEMPLATE_FIELDS[page];
  const error = useMemo(() => {
    if (source === undefined) return "";
    try {
      compileSiteTemplate(page, source);
      return "";
    } catch (issue) {
      return issue instanceof Error ? issue.message : "模板无效";
    }
  }, [page, source]);

  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 border-y border-(--studio-chrome-border) py-3">
      <h3 id={id} className="text-sm font-semibold">页面模板</h3>
      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect aria-label="选择模板页面" size="sm" value={page} onChange={(event) => setPage(event.target.value as SiteTemplatePage)}>
          {SITE_TEMPLATE_PAGES.map((key) => (
            <NativeSelectOption key={key} value={key}>{SITE_TEMPLATE_FIELDS[key].label}</NativeSelectOption>
          ))}
        </NativeSelect>
        {source === undefined ? (
          <Button type="button" variant="outline" size="sm" onClick={() => onChange(page, SITE_TEMPLATE_STARTERS[page])}>
            自定义模板
          </Button>
        ) : (
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange(page, undefined)}>
            恢复内置
          </Button>
        )}
      </div>
      {source !== undefined && (
        <>
          <Textarea aria-label={`${label} HTML 模板`} aria-invalid={Boolean(error)}
            aria-describedby={error ? `${id}-error` : `${id}-slots`} className="min-h-48 text-xs leading-5 font-mono"
            rows={9} maxLength={MAX_SITE_TEMPLATE_LENGTH} value={source} spellCheck={false} autoCapitalize="off"
            onChange={(event) => onChange(page, event.target.value)} />
          {error && <p id={`${id}-error`} role="alert" className="text-xs text-destructive">{error}</p>}
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">可用占位符</summary>
            <p className="mt-1.5" id={`${id}-slots`}>保留每个占位符一次，可调整顺序和外层 HTML。</p>
            <ul className="mt-1.5 flex flex-wrap gap-x-2 gap-y-1">
              {slots.map((slot) => <li key={slot}><code>{`{{${slot}}}`}</code></li>)}
            </ul>
          </details>
        </>
      )}
    </section>
  );
}
