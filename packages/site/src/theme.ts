import type { SiteConfig, SitePageTemplates, SiteThemeImage, SiteThemePack } from "@core/contracts";
import { normalizeAccentColor } from "./slug";
import { SITE_TEMPLATE_PAGES, SITE_TEMPLATE_FIELDS, compileSiteTemplates } from "./page-layout";

export const MAX_THEME_FILE_BYTES = 1_048_576;
export const MAX_THEME_IMAGE_BYTES = 300_000;
export const MAX_THEME_CSS_LENGTH = 50_000;

const imageExtensions = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif"
} satisfies Record<SiteThemeImage["mime"], string>;

function requireRecord(value: unknown, message: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(message);
  return value as Record<string, unknown>;
}

function optionalColor(value: unknown): string | undefined {
  if (value === undefined || value === "") return undefined;
  const color = typeof value === "string" ? normalizeAccentColor(value) : undefined;
  if (!color) throw new Error("主题颜色须使用 #RGB 或 #RRGGBB");
  return color;
}

function optionalPalette(value: unknown) {
  if (value === undefined) return undefined;
  const palette = requireRecord(value, "主题色值须包含 light 和 dark");
  const light = optionalColor(palette.light);
  const dark = optionalColor(palette.dark);
  if (!light || !dark) throw new Error("请同时提供浅色和深色模式的颜色");
  return { light, dark };
}

function optionalInteger(value: unknown, min: number, max: number, label: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${label}须为 ${min}–${max} px 的整数`);
  }
  return value;
}

function optionalFont(value: unknown): string | undefined {
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string" || value.length > 60 || !/^[\p{L}\p{N} _.-]+$/u.test(value.trim())) {
    throw new Error("请输入一个有效的字体名称");
  }
  return value.trim();
}

export function getThemeImageBytes(image: SiteThemeImage): Uint8Array {
  return Uint8Array.from(atob(image.base64), (char) => char.charCodeAt(0));
}

function optionalImage(value: unknown, label: string): SiteThemeImage | undefined {
  if (value === undefined) return undefined;
  const { mime, base64 } = requireRecord(value, `${label}格式无效`);
  if (typeof mime !== "string" || !Object.hasOwn(imageExtensions, mime) || typeof base64 !== "string"
    || base64.length > Math.ceil(MAX_THEME_IMAGE_BYTES / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    throw new Error(`${label}必须为 PNG、JPEG、WebP、GIF 或 AVIF，大小不超过 300 KB`);
  }
  const image = { mime: mime as SiteThemeImage["mime"], base64 };
  let data: Uint8Array;
  try {
    data = getThemeImageBytes(image);
  } catch {
    throw new Error(`${label}编码无效`);
  }
  const prefix = String.fromCharCode(...data.subarray(0, 12));
  const signatures = {
    "image/png": prefix.startsWith("\x89PNG\r\n\x1a\n"),
    "image/jpeg": prefix.startsWith("\xff\xd8\xff"),
    "image/webp": prefix.startsWith("RIFF") && prefix.slice(8, 12) === "WEBP",
    "image/gif": /^GIF8[79]a/.test(prefix),
    "image/avif": prefix.slice(4, 12) === "ftypavif" || prefix.slice(4, 12) === "ftypavis"
  };
  if (!signatures[image.mime] || data.byteLength > MAX_THEME_IMAGE_BYTES) throw new Error(`${label}内容无效或超出 300 KB`);
  return image;
}

export function parseSiteThemePack(value: unknown): SiteThemePack {
  const input = requireRecord(value, "主题包格式无效");
  if (input.version !== 1) throw new Error("该主题包版本暂不受支持");
  const { id, name, preset, css } = input;
  if (typeof id !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)) throw new Error("主题标识格式无效");
  if (typeof name !== "string" || !name.trim() || name.length > 60) throw new Error("请输入不超过 60 个字符的主题名称");
  if (preset !== "minimal" && preset !== "editorial") throw new Error("请选择有效的基础主题");
  if (css !== undefined && (typeof css !== "string" || css.length > MAX_THEME_CSS_LENGTH)) throw new Error("自定义 CSS 不能超过 50,000 个字符");
  const tokens = input.tokens === undefined ? undefined : requireRecord(input.tokens, "主题样式格式无效");

  const templates: SitePageTemplates = {};
  if (input.templates !== undefined) {
    const layouts = requireRecord(input.templates, "页面模板格式无效");
    for (const page of SITE_TEMPLATE_PAGES) {
      if (layouts[page] === undefined) continue;
      if (typeof layouts[page] !== "string") throw new Error(`${SITE_TEMPLATE_FIELDS[page].label}模板应为 HTML 文本`);
      templates[page] = layouts[page].trim();
    }
    compileSiteTemplates(templates);
  }

  return {
    version: 1,
    id,
    name: name.trim(),
    preset,
    tokens: tokens && {
      accentColor: optionalColor(tokens.accentColor),
      background: optionalPalette(tokens.background),
      text: optionalPalette(tokens.text),
      fontFamily: optionalFont(tokens.fontFamily),
      contentWidth: optionalInteger(tokens.contentWidth, 560, 1200, "正文宽度"),
      pageGutter: optionalInteger(tokens.pageGutter, 20, 72, "页面间距")
    },
    css,
    templates: Object.keys(templates).length ? templates : undefined,
    logo: optionalImage(input.logo, "站点 Logo"),
    cover: optionalImage(input.cover, "首页封面")
  };
}

export function getSelectedSiteTheme(config: SiteConfig): SiteThemePack | undefined {
  return config.themeId && Array.isArray(config.customThemes)
    ? config.customThemes.find((theme) => theme?.id === config.themeId) : undefined;
}

export function getThemeImagePath(role: "logo" | "cover", image: SiteThemeImage): string {
  return `assets/theme-${role}.${imageExtensions[image.mime]}`;
}

function readableAccentText(hex: string): string {
  const rgb = hex.length === 4 ? [...hex.slice(1)].map((part) => part.repeat(2)) : hex.slice(1).match(/../g)!;
  const channels = rgb.map((part) => {
    const channel = parseInt(part, 16) / 255;
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  });
  return .2126 * channels[0]! + .7152 * channels[1]! + .0722 * channels[2]! > .179 ? "#000" : "#fff";
}

export function buildSiteThemeCss(accentColor?: string, theme?: SiteThemePack): string {
  const tokens = theme?.tokens;
  const accent = tokens?.accentColor || normalizeAccentColor(accentColor);
  const variables: string[] = [];
  if (accent) variables.push(
    `--site-accent: ${accent}`,
    `--site-accent-soft: color-mix(in srgb, ${accent} 12%, transparent)`,
    `--site-accent-fg: ${readableAccentText(accent)}`
  );
  if (tokens?.background) variables.push(
    `--site-bg: light-dark(${tokens.background.light}, ${tokens.background.dark})`,
    "--site-surface: var(--site-bg)",
    "--site-bg-subtle: color-mix(in srgb, var(--site-bg) 94%, var(--site-text))",
    "--site-surface-hover: var(--site-bg-subtle)"
  );
  if (tokens?.text) variables.push(
    `--site-text: light-dark(${tokens.text.light}, ${tokens.text.dark})`,
    "--site-text-secondary: color-mix(in srgb, var(--site-text) 85%, var(--site-bg))",
    "--site-text-muted: color-mix(in srgb, var(--site-text) 74%, var(--site-bg))"
  );
  if (tokens?.fontFamily) variables.push(
    `--site-font-sans: "${tokens.fontFamily}", system-ui, sans-serif`,
    "--site-font-display: var(--site-font-sans)"
  );
  if (tokens?.contentWidth) variables.push(`--site-content-width: ${tokens.contentWidth}px`);
  if (tokens?.pageGutter) variables.push(`--site-page-gutter: clamp(16px, 5vw, ${tokens.pageGutter}px)`);
  return [
    variables.length ? `:root[data-site-theme] { ${variables.join("; ")}; }` : "",
    theme?.css || ""
  ].filter(Boolean).join("\n");
}
