import type { SitePageTemplates, SiteTemplatePage } from "@core/contracts";
import { defaultTreeAdapter, html, parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import { escapeHtml } from "./slug";

export const MAX_SITE_TEMPLATE_LENGTH = 16_000;
export const SITE_TEMPLATE_PAGES = ["home", "project", "article"] as const;

const indexSlots = ["heading", "navigation", "content"] as const;
const articleContentSlots = ["breadcrumbs", "heading", "content", "attribution", "pager"] as const;
const articleSlots = ["course", ...articleContentSlots, "outline"] as const;
type Slot = (typeof indexSlots)[number] | (typeof articleSlots)[number];

export const SITE_TEMPLATE_FIELDS = {
  home: { label: "站点首页", slots: indexSlots },
  project: { label: "项目目录", slots: indexSlots },
  article: { label: "阅读页", slots: articleSlots }
} as const;

export const SITE_TEMPLATE_STARTERS = {
  home: `<main class="site-home-main">
  {{heading}}
  {{navigation}}
  {{content}}
</main>`,
  project: `<main class="site-home-main site-course-home">
  <div class="site-course-main">
    {{navigation}}
    {{heading}}
    {{content}}
  </div>
</main>`,
  article: `<div class="site-reader-shell">
  {{course}}
  <main class="site-article-wrap">
    <article class="site-article">
      {{breadcrumbs}}
      {{heading}}
      {{content}}
      {{attribution}}
      {{pager}}
    </article>
  </main>
  {{outline}}
</div>`
} satisfies Record<SiteTemplatePage, string>;

type Part = string | { slot: Slot };
export type CompiledSiteTemplate = (slots: Partial<Record<Slot, string>>) => string;
export type CompiledSiteTemplates = Partial<Record<SiteTemplatePage, CompiledSiteTemplate>>;

const flowContainers = new Set(["main", "div", "section", "article", "aside", "nav", "header", "footer", "blockquote", "li"]);
const elements = new Set([...flowContainers, "ul", "ol", "h2", "h3", "p", "span", "strong", "em", "small", "br", "hr"]);
const attributes = new Set(["class", "aria-label"]);
const voidElements = new Set(["br", "hr"]);

export function compileSiteTemplate(page: SiteTemplatePage, source: string): CompiledSiteTemplate {
  const { label, slots } = SITE_TEMPLATE_FIELDS[page];
  const allowed = new Set<Slot>(slots);
  const insideMain = new Set<Slot>(page === "article" ? articleContentSlots : indexSlots);
  const found = new Set<Slot>();
  const parts: Part[] = [];
  let mainCount = 0;

  function fail(message: string, line?: number): never {
    throw new Error(`${label}模板${line ? `第 ${line} 行` : ""}：${message}`);
  }

  if (source.length > MAX_SITE_TEMPLATE_LENGTH) fail(`最多 ${MAX_SITE_TEMPLATE_LENGTH} 个字符`);
  const fragment = parseFragment(source, {
    sourceCodeLocationInfo: true,
    onParseError: (error) => fail("HTML 格式不正确，请检查标签和属性", error.startLine)
  });

  function appendText(value: string, line: number | undefined, context: { inMain: boolean; acceptsBlocks: boolean }) {
    let offset = 0;
    function literal(text: string) {
      if (text.includes("{{") || text.includes("}}")) fail("占位符格式应为 {{名称}}", line);
      if (text) parts.push(escapeHtml(text));
    }
    for (const match of value.matchAll(/\{\{\s*([a-z][a-z-]*)\s*\}\}/g)) {
      literal(value.slice(offset, match.index));
      const slot = match[1] as Slot;
      if (!allowed.has(slot)) fail(`不支持占位符 ${match[0]}`, line);
      if (!context.acceptsBlocks) fail(`${match[0]} 需要放在块级容器中`, line);
      if (found.has(slot)) fail(`${match[0]} 只能出现一次`, line);
      if (insideMain.has(slot) !== context.inMain) {
        fail(`${match[0]} 需要放在 <main> ${insideMain.has(slot) ? "内" : "外"}`, line);
      }
      found.add(slot);
      parts.push({ slot });
      offset = match.index + match[0].length;
    }
    literal(value.slice(offset));
  }

  function visit(node: DefaultTreeAdapterTypes.ChildNode, context: {
    inMain: boolean;
    acceptsBlocks: boolean;
    allowsMain: boolean;
  }) {
    const line = node.sourceCodeLocation?.startLine;
    if (defaultTreeAdapter.isTextNode(node)) {
      appendText(node.value, line, context);
      return;
    }
    if (defaultTreeAdapter.isCommentNode(node)) return;
    if (!defaultTreeAdapter.isElementNode(node) || node.namespaceURI !== html.NS.HTML || !elements.has(node.tagName)) {
      fail(`不支持 <${node.nodeName}> 标签`, line);
    }

    const tag = node.tagName;
    const isVoid = voidElements.has(tag);
    if (!isVoid && !node.sourceCodeLocation?.endTag) fail(`缺少 </${tag}> 闭合标签`, line);
    if (tag === "main") {
      if (!context.allowsMain) fail("<main> 可放在模板顶层或 <div> 内", line);
      mainCount++;
    }
    const attrs = node.attrs.map((attr) => {
      if (!attributes.has(attr.name) || attr.namespace) fail(`不支持 ${attr.name} 属性`, line);
      if (attr.value.includes("{{")) fail("占位符需要放在标签内容中", line);
      return ` ${attr.name}="${escapeHtml(attr.value)}"`;
    });
    parts.push(`<${tag}${attrs.join("")}>`);
    if (isVoid) return;
    for (const child of node.childNodes) {
      visit(child, {
        inMain: context.inMain || tag === "main",
        acceptsBlocks: (context.acceptsBlocks && flowContainers.has(tag)) || tag === "li",
        allowsMain: context.allowsMain && tag === "div"
      });
    }
    parts.push(`</${tag}>`);
  }

  for (const node of fragment.childNodes) visit(node, { inMain: false, acceptsBlocks: true, allowsMain: true });
  if (mainCount !== 1) fail("需要且只能包含一个 <main>");
  const missing = slots.filter((slot) => !found.has(slot));
  if (missing.length) fail(`缺少 ${missing.map((slot) => `{{${slot}}}`).join("、")}`);
  return (content) => parts.map((part) => typeof part === "string" ? part : content[part.slot] ?? "").join("");
}

export function compileSiteTemplates(templates?: SitePageTemplates): CompiledSiteTemplates {
  const result: CompiledSiteTemplates = {};
  for (const page of SITE_TEMPLATE_PAGES) {
    const source = templates?.[page];
    if (source !== undefined) result[page] = compileSiteTemplate(page, source);
  }
  return result;
}
