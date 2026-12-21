import { useId, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Download, Plus, Upload } from "lucide-react";
import type { SiteConfig, SiteThemeImage, SiteThemePack } from "@core/contracts";
import { getSelectedSiteTheme, MAX_THEME_CSS_LENGTH, MAX_THEME_FILE_BYTES, MAX_THEME_IMAGE_BYTES, parseSiteThemePack } from "@site/theme";
import { Button } from "@refolio/ui/components/button";
import { Input } from "@refolio/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@refolio/ui/components/native-select";
import { Textarea } from "@refolio/ui/components/textarea";
import { triggerStudioDownload } from "../loaders/exporter";
import { SiteTemplateEditor } from "./SiteTemplateEditor";

const PRESETS = { minimal: "现代文档", editorial: "书册专栏" };
const DEFAULT_ACCENT = "#1e6b5a";
const IMAGE_TYPES = "image/png,image/jpeg,image/webp,image/gif,image/avif";
const CONFIG_BUDGET = 8 * 1024 * 1024;

type ThemeTokens = NonNullable<SiteThemePack["tokens"]>;

function newThemeId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `theme-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function replaceTheme(config: SiteConfig, theme: SiteThemePack): SiteConfig {
  const themes = config.customThemes || [];
  return {
    ...config,
    customThemes: themes.some((item) => item.id === theme.id)
      ? themes.map((item) => item.id === theme.id ? theme : item)
      : [...themes, theme]
  };
}

export function SiteThemeSettings({ config, onChange, disabled }: {
  config: SiteConfig;
  onChange: Dispatch<SetStateAction<SiteConfig>>;
  disabled: boolean;
}) {
  const label = useId();
  const importInput = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const theme = getSelectedSiteTheme(config);
  const tokens = theme?.tokens || {};
  const available = config.customThemes || [];

  function addTheme(pack: SiteThemePack) {
    const id = available.some((item) => item.id === pack.id) ? newThemeId() : pack.id;
    const next = { ...replaceTheme(config, { ...pack, id }), themeId: id };
    if (new Blob([JSON.stringify(next)]).size > CONFIG_BUDGET) throw new Error("站点配置已达到 8 MB");
    onChange(next);
  }

  function updateTheme(change: (current: SiteThemePack) => SiteThemePack) {
    if (!theme) return;
    onChange((current) => {
      const saved = current.customThemes?.find((item) => item.id === theme.id);
      return saved ? replaceTheme(current, change(saved)) : current;
    });
  }

  function changeTokens(next: Partial<ThemeTokens>) {
    updateTheme((current) => ({ ...current, tokens: { ...current.tokens, ...next } }));
  }

  async function importTheme(file: File) {
    setLoading(true);
    setMessage("");
    try {
      if (file.size > MAX_THEME_FILE_BYTES) throw new Error("主题包大小不能超过 1 MB");
      const data: unknown = JSON.parse(await file.text());
      addTheme(parseSiteThemePack(data));
    } catch (error) {
      setMessage(error instanceof SyntaxError ? "主题包不是有效的 JSON 文件" : error instanceof Error ? error.message : "导入主题失败");
    } finally {
      setLoading(false);
    }
  }

  async function exportTheme() {
    if (!theme) return;
    setMessage("");
    try {
      const pack = parseSiteThemePack(theme);
      const mime = "application/json";
      const blob = new Blob([JSON.stringify(pack, null, 2)], { type: mime });
      if (blob.size > MAX_THEME_FILE_BYTES) throw new Error("主题包大小不能超过 1 MB");
      await triggerStudioDownload({ blob, mime, filename: `${pack.id}.refolio-theme.json` });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "导出主题失败");
    }
  }

  async function loadImage(role: "logo" | "cover", file: File) {
    if (!theme) return;
    setLoading(true);
    setMessage("");
    try {
      if (file.size > MAX_THEME_IMAGE_BYTES || !IMAGE_TYPES.split(",").includes(file.type)) {
        throw new Error("请选择不超过 300 KB 的 PNG、JPEG、WebP、GIF 或 AVIF 图片");
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      let chars = "";
      for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        chars += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
      }
      const image: SiteThemeImage = { mime: file.type as SiteThemeImage["mime"], base64: btoa(chars) };
      const changed = parseSiteThemePack({ ...theme, [role]: image });
      if (new Blob([JSON.stringify(replaceTheme(config, changed))]).size > CONFIG_BUDGET) throw new Error("站点配置已达到 8 MB");
      updateTheme((current) => ({ ...current, [role]: image }));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "读取主题图片失败");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section aria-labelledby={label} className="flex flex-col gap-3 border-t border-(--studio-chrome-border) pt-4">
      <h2 id={label} className="text-sm font-semibold">主题</h2>
      <label className="flex min-w-0 flex-col gap-1.5 text-xs">
        当前主题
        <NativeSelect disabled={disabled || loading} className="w-full"
          value={theme ? `custom:${theme.id}` : config.theme}
          onChange={(event) => {
            const value = event.target.value;
            setMessage("");
            onChange((current) => value.startsWith("custom:")
              ? { ...current, themeId: value.slice(7) }
              : { ...current, themeId: undefined, theme: value === "editorial" ? "editorial" : "minimal" });
          }}>
          <NativeSelectOption value="minimal">{PRESETS.minimal}</NativeSelectOption>
          <NativeSelectOption value="editorial">{PRESETS.editorial}</NativeSelectOption>
          {available.map((pack) => <NativeSelectOption key={pack.id} value={`custom:${pack.id}`}>{pack.name}</NativeSelectOption>)}
        </NativeSelect>
      </label>

      <div className="flex flex-wrap gap-1.5">
        <Button type="button" variant="outline" size="sm" disabled={disabled || loading} onClick={() => {
          setMessage("");
          const base = theme || { preset: config.theme, tokens: { accentColor: config.accentColor } };
          try {
            addTheme(parseSiteThemePack({ ...base, version: 1, id: newThemeId(), name: "自定义主题" }));
          } catch (error) {
            setMessage(error instanceof Error ? error.message : "新建主题失败");
          }
        }}>
          <Plus data-icon="inline-start" aria-hidden="true" />新建主题
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={disabled || loading} onClick={() => importInput.current?.click()}>
          <Upload data-icon="inline-start" aria-hidden="true" />导入
        </Button>
        {theme && <Button type="button" variant="outline" size="sm" disabled={disabled || loading} onClick={() => { void exportTheme(); }}>
          <Download data-icon="inline-start" aria-hidden="true" />导出
        </Button>}
        <input ref={importInput} type="file" hidden accept=".json,application/json" onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void importTheme(file);
        }} />
      </div>
      {message && <p role="alert" className="text-xs text-destructive">{message}</p>}

      <label className="flex items-center justify-between gap-3 text-xs">强调色
        <Input type="color" className="h-8 w-14 p-1" value={toColorInput(theme ? tokens.accentColor : config.accentColor)}
          onChange={(event) => {
            const accentColor = event.target.value;
            if (theme) changeTokens({ accentColor });
            else onChange((current) => ({ ...current, accentColor }));
          }} />
      </label>

      {theme && (
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5 text-xs">主题名称
            <Input value={theme.name} maxLength={60} onChange={(event) => {
              const name = event.target.value;
              updateTheme((current) => ({ ...current, name }));
            }} />
          </label>
          <label className="flex flex-col gap-1.5 text-xs">基础主题
            <NativeSelect className="w-full" value={theme.preset} onChange={(event) => {
              const preset = event.target.value === "editorial" ? "editorial" : "minimal";
              updateTheme((current) => ({ ...current, preset }));
            }}>
              <NativeSelectOption value="minimal">{PRESETS.minimal}</NativeSelectOption>
              <NativeSelectOption value="editorial">{PRESETS.editorial}</NativeSelectOption>
            </NativeSelect>
          </label>
          <SiteTemplateEditor key={theme.id} templates={theme.templates} onChange={(page, source) => {
            updateTheme((current) => {
              const templates = { ...current.templates };
              if (source === undefined) delete templates[page];
              else templates[page] = source;
              return { ...current, templates: Object.keys(templates).length ? templates : undefined };
            });
          }} />
          <label className="flex flex-col gap-1.5 text-xs">字体
            <Input value={tokens.fontFamily || ""} maxLength={60} placeholder="跟随基础主题" onChange={(event) => {
              changeTokens({ fontFamily: event.target.value });
            }} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            {([
              ["contentWidth", "正文宽度", 560, 1200, "760"],
              ["pageGutter", "页边距", 20, 72, "48"]
            ] as const).map(([key, title, min, max, placeholder]) => (
              <label key={key} className="flex min-w-0 flex-col gap-1.5 text-xs">{title}（px）
                <Input type="number" min={min} max={max} placeholder={placeholder} value={tokens[key] ?? ""}
                  onChange={(event) => changeTokens({ [key]: event.target.value ? event.target.valueAsNumber : undefined })} />
              </label>
            ))}
          </div>
          {([
            ["background", "页面背景", "#ffffff", "#15181c"],
            ["text", "正文颜色", "#16191d", "#eceff4"]
          ] as const).map(([key, title, light, dark]) => {
            const value = tokens[key] || { light, dark };
            return (
              <fieldset key={key} className="flex flex-wrap gap-2 text-xs">
                <legend className="mb-1.5">{title}</legend>
                {(["light", "dark"] as const).map((mode) => (
                  <label key={mode} className="flex items-center gap-1.5">{mode === "light" ? "浅色" : "深色"}
                    <Input type="color" className="h-7 w-10 p-0.5" value={toColorInput(value[mode])}
                      onChange={(event) => changeTokens({ [key]: { ...value, [mode]: event.target.value } })} />
                  </label>
                ))}
                {tokens[key] && <Button type="button" variant="ghost" size="sm" onClick={() => changeTokens({ [key]: undefined })}>恢复</Button>}
              </fieldset>
            );
          })}
          {(["logo", "cover"] as const).map((role) => (
            <div key={role} className="flex items-end gap-2">
              <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-xs">{role === "logo" ? "站点 Logo" : "首页封面"}
                <Input type="file" accept={IMAGE_TYPES} disabled={loading} onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) void loadImage(role, file);
                }} />
              </label>
              {theme[role] && <Button type="button" variant="ghost" size="sm" onClick={() => updateTheme((current) => ({ ...current, [role]: undefined }))}>移除</Button>}
            </div>
          ))}
          <label className="flex flex-col gap-1.5 text-xs">自定义 CSS
            <Textarea className="font-mono" rows={4} maxLength={MAX_THEME_CSS_LENGTH} value={theme.css || ""}
              onChange={(event) => {
                const css = event.target.value;
                updateTheme((current) => ({ ...current, css }));
              }} />
          </label>
        </div>
      )}
    </section>
  );
}

function toColorInput(color?: string): string {
  if (color && /^#[a-f0-9]{6}$/i.test(color)) return color;
  if (color && /^#[a-f0-9]{3}$/i.test(color)) return `#${[...color.slice(1)].map((part) => part.repeat(2)).join("")}`;
  return DEFAULT_ACCENT;
}
