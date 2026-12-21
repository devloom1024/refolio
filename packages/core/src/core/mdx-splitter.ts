import type { ClientDefinedWidgetData, GalleryImageItem, ImageGalleryLayout, InteractiveData } from "./contracts";
import { pruneUnreferencedAppData, splitDilTopLevelFragment } from "./segments";

export type SplitTarget = "mdx" | "markdown";

export type ExtractedSvgAsset = {
  path: string;
  markup: string;
};

export type ExtractedWidgetAsset = {
  id: string;
  varName: string;
  title: string;
  path: string;
  data: InteractiveData;
};

export type MdxSplitResult = {
  markdown: string;
  usedComponents: string[];
  svgAssets: ExtractedSvgAsset[];
  widgetAssets: ExtractedWidgetAsset[];
};

export type SplitDilOptions = {
  target?: SplitTarget;
  widgetStartIndex?: number;
  extractSvgFiles?: boolean;
  assetPrefix?: string;
};

type VNode = {
  tag: string;
  props: Record<string, unknown>;
  children: VChild[];
  rawChildren?: unknown[];
};

type VChild = VNode | string | number | boolean | null | undefined;

const INTERACTIVE_TAGS = new Set([
  "button",
  "slider",
  "checkbox",
  "radio",
  "radio-group",
  "input",
  "select",
  "segmented-control"
]);

const SVG_CAMEL_KEEP = new Set([
  "viewBox",
  "markerWidth",
  "markerHeight",
  "markerUnits",
  "refX",
  "refY",
  "gradientUnits",
  "gradientTransform",
  "patternUnits",
  "patternTransform",
  "preserveAspectRatio",
  "spreadMethod",
  "clipPathUnits",
  "stdDeviation"
]);

function isVNode(value: unknown): value is VNode {
  return Boolean(value && typeof value === "object" && "tag" in value && "children" in value);
}

function flattenChildren(children: unknown[]): VChild[] {
  const out: VChild[] = [];
  for (const child of children) {
    if (Array.isArray(child)) {
      out.push(...flattenChildren(child));
    } else if (child !== null && child !== undefined && child !== false && child !== true) {
      out.push(child as VChild);
    }
  }
  return out;
}

function toRelativeAssetUrl(src: string, assetPrefix = "./"): string {
  const trimmed = src.trim();
  if (trimmed.startsWith("assets/")) return `${assetPrefix}${trimmed}`;
  return trimmed;
}

function splitSingleBlockBodyReturn(code: string): { preamble: string; expressions: string[] } | null {
  const bodyMatch = /DIL\.render\(__dil\.jsxs?\(\(\)\s*=>\s*\{/.exec(code);
  if (!bodyMatch) return null;

  const bodyStart = bodyMatch.index + bodyMatch[0].length;
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  let inStr: string | null = null;
  let inLineComment = false;
  let inBlockComment = false;
  let esc = false;

  const isIdentChar = (ch: string | undefined) => Boolean(ch && /[A-Za-z0-9_$]/.test(ch));

  for (let i = bodyStart; i < code.length; i += 1) {
    const ch = code[i]!;
    const next = code[i + 1];
    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") { inBlockComment = false; i += 1; }
      continue;
    }
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (ch === "\\") { esc = true; continue; }
      if (ch === inStr) { inStr = null; continue; }
      continue;
    }
    if (ch === "/" && next === "/") { inLineComment = true; i += 1; continue; }
    if (ch === "/" && next === "*") { inBlockComment = true; i += 1; continue; }
    if (ch === "\"" || ch === "'" || ch === "`") { inStr = ch; continue; }

    if (brace === 0 && paren === 0 && bracket === 0) {
      if (ch === "}") return null;
      if (
        code.startsWith("return", i)
        && !isIdentChar(code[i - 1])
        && !isIdentChar(code[i + 6])
      ) {
        const retIdx = i;
        let exprStart = i + 6;
        while (exprStart < code.length && /\s/.test(code[exprStart]!)) exprStart += 1;

        let eParen = 0;
        let eBrace = 0;
        let eBracket = 0;
        let eStr: string | null = null;
        let eLineComment = false;
        let eBlockComment = false;
        let eEsc = false;
        let j = exprStart;
        for (; j < code.length; j += 1) {
          const c = code[j]!;
          const n = code[j + 1];
          if (eLineComment) {
            if (c === "\n") eLineComment = false;
            continue;
          }
          if (eBlockComment) {
            if (c === "*" && n === "/") { eBlockComment = false; j += 1; }
            continue;
          }
          if (eStr) {
            if (eEsc) { eEsc = false; continue; }
            if (c === "\\") { eEsc = true; continue; }
            if (c === eStr) { eStr = null; continue; }
            continue;
          }
          if (c === "/" && n === "/") { eLineComment = true; j += 1; continue; }
          if (c === "/" && n === "*") { eBlockComment = true; j += 1; continue; }
          if (c === "\"" || c === "'" || c === "`") { eStr = c; continue; }
          if (eParen === 0 && eBrace === 0 && eBracket === 0 && (c === ";" || c === "}")) {
            break;
          }
          if (c === "(") eParen += 1;
          else if (c === ")") eParen -= 1;
          else if (c === "{") eBrace += 1;
          else if (c === "}") eBrace -= 1;
          else if (c === "[") eBracket += 1;
          else if (c === "]") eBracket -= 1;
        }
        const expr = code.slice(exprStart, j).trim();
        if (!expr) return null;
        return { preamble: code.slice(bodyStart, retIdx), expressions: [expr] };
      }
    }

    if (ch === "(") paren += 1;
    else if (ch === ")") paren -= 1;
    else if (ch === "{") brace += 1;
    else if (ch === "}") brace -= 1;
    else if (ch === "[") bracket += 1;
    else if (ch === "]") bracket -= 1;
  }

  return null;
}

function splitTopLevelFragment(code: string): { preamble: string; expressions: string[] } | null {
  const split = splitDilTopLevelFragment(code);
  if (split) return { preamble: split.preamble, expressions: split.expressions };
  return splitSingleBlockBodyReturn(code);
}

function stripCodeStringsAndComments(code: string): string {
  const out: string[] = [];
  let inStr: "\"" | "'" | null = null;
  let inLineComment = false;
  let inBlockComment = false;
  let esc = false;
  // Stack of brace depths for active template literal `${ ... }` interpolations; -1 means scanning template text.
  const templateBraceDepths: number[] = [];

  for (let i = 0; i < code.length; i += 1) {
    const ch = code[i]!;
    const next = code[i + 1];

    if (inLineComment) {
      if (ch === "\n") { inLineComment = false; out.push("\n"); }
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") { inBlockComment = false; i += 1; out.push(" "); }
      continue;
    }
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (ch === "\\") { esc = true; continue; }
      if (ch === inStr) { inStr = null; out.push(" "); }
      continue;
    }

    const inTemplateText = templateBraceDepths.length > 0 && templateBraceDepths[templateBraceDepths.length - 1] === -1;
    if (inTemplateText) {
      if (esc) { esc = false; continue; }
      if (ch === "\\") { esc = true; continue; }
      if (ch === "`") {
        templateBraceDepths.pop();
        out.push(" ");
        continue;
      }
      if (ch === "$" && next === "{") {
        templateBraceDepths[templateBraceDepths.length - 1] = 0;
        out.push(" ");
        i += 1;
        continue;
      }
      continue;
    }

    if (ch === "/" && next === "/") { inLineComment = true; i += 1; out.push(" "); continue; }
    if (ch === "/" && next === "*") { inBlockComment = true; i += 1; out.push(" "); continue; }
    if (ch === "\"" || ch === "'") { inStr = ch; out.push(" "); continue; }
    if (ch === "`") { templateBraceDepths.push(-1); out.push(" "); continue; }

    if (templateBraceDepths.length > 0) {
      const top = templateBraceDepths[templateBraceDepths.length - 1]!;
      if (ch === "{") {
        templateBraceDepths[templateBraceDepths.length - 1] = top + 1;
      } else if (ch === "}") {
        if (top === 0) {
          templateBraceDepths[templateBraceDepths.length - 1] = -1;
          out.push(" ");
          continue;
        }
        templateBraceDepths[templateBraceDepths.length - 1] = top - 1;
      }
    }

    out.push(ch);
  }

  return out.join("");
}

function extractReferencedIdentifiers(code: string): Set<string> {
  const stripped = stripCodeStringsAndComments(code);
  const refs = new Set<string>();
  const re = /[A-Za-z_$][A-Za-z0-9_$]*/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(stripped)) !== null) {
    let prev = match.index - 1;
    while (prev >= 0 && /\s/.test(stripped[prev]!)) prev -= 1;
    if (prev >= 0 && stripped[prev] === ".") continue;
    refs.add(match[0]);
  }
  return refs;
}

function splitTopLevelStatements(code: string): string[] {
  const stmts: string[] = [];
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  let inStr: string | null = null;
  let esc = false;
  let start = 0;

  for (let i = 0; i < code.length; i += 1) {
    const ch = code[i]!;
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (ch === "\\") { esc = true; continue; }
      if (ch === inStr) { inStr = null; }
      continue;
    }
    if (ch === "\"" || ch === "'" || ch === "`") { inStr = ch; continue; }
    if (ch === "(") paren += 1;
    else if (ch === ")") paren -= 1;
    else if (ch === "{") brace += 1;
    else if (ch === "}") brace -= 1;
    else if (ch === "[") bracket += 1;
    else if (ch === "]") bracket -= 1;
    else if ((ch === ";" || ch === "\n") && paren === 0 && brace === 0 && bracket === 0) {
      const stmt = code.slice(start, i).trim();
      if (stmt) stmts.push(stmt);
      start = i + 1;
    }
  }
  const tail = code.slice(start).trim();
  if (tail) stmts.push(tail);
  return stmts;
}

const MAX_STATE_COUPLED_GAP = 8;

function buildStateCoupledSpans(preamble: string, expressions: string[]): Map<number, number> {
  const spans = new Map<number, number>();
  if (expressions.length < 2 || !preamble.trim()) return spans;

  const varToGroups = new Map<string, Set<string>>();
  const addGroup = (name: string, group: string) => {
    let set = varToGroups.get(name);
    if (!set) {
      set = new Set<string>();
      varToGroups.set(name, set);
    }
    set.add(group);
  };

  const useStateRe = /(?:const|let|var)\s+\[\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:,\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*)?\]\s*=\s*DIL\.useState\b/g;
  let stateMatch: RegExpExecArray | null;
  while ((stateMatch = useStateRe.exec(preamble)) !== null) {
    const stateVar = stateMatch[1]!;
    const setterVar = stateMatch[2];
    addGroup(stateVar, stateVar);
    if (setterVar) addGroup(setterVar, stateVar);
  }
  if (varToGroups.size === 0) return spans;

  const derivedDecls: Array<{ name: string; refs: Set<string> }> = [];
  for (const stmt of splitTopLevelStatements(preamble)) {
    const decl = /^(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*([\s\S]+)$/.exec(stmt);
    if (!decl) continue;
    const name = decl[1]!;
    if (name.startsWith("__dil")) continue;
    derivedDecls.push({ name, refs: extractReferencedIdentifiers(decl[2]!) });
  }

  for (let pass = 0; pass < derivedDecls.length; pass += 1) {
    let changed = false;
    for (const decl of derivedDecls) {
      for (const ref of decl.refs) {
        const refGroups = varToGroups.get(ref);
        if (!refGroups) continue;
        let target = varToGroups.get(decl.name);
        if (!target) {
          target = new Set<string>();
          varToGroups.set(decl.name, target);
        }
        for (const g of refGroups) {
          if (!target.has(g)) {
            target.add(g);
            changed = true;
          }
        }
      }
    }
    if (!changed) break;
  }

  const groupToIndices = new Map<string, number[]>();
  expressions.forEach((expr, idx) => {
    const refs = extractReferencedIdentifiers(expr);
    const exprGroups = new Set<string>();
    for (const ref of refs) {
      const groups = varToGroups.get(ref);
      if (!groups) continue;
      for (const g of groups) exprGroups.add(g);
    }
    for (const g of exprGroups) {
      const list = groupToIndices.get(g);
      if (list) list.push(idx);
      else groupToIndices.set(g, [idx]);
    }
  });

  const rawIntervals: Array<[number, number]> = [];
  for (const indices of groupToIndices.values()) {
    if (indices.length < 2) continue;
    let runStart = indices[0]!;
    let runEnd = indices[0]!;
    for (let k = 1; k < indices.length; k += 1) {
      const cur = indices[k]!;
      if (cur - runEnd <= MAX_STATE_COUPLED_GAP) {
        runEnd = cur;
      } else {
        if (runEnd > runStart) rawIntervals.push([runStart, runEnd]);
        runStart = cur;
        runEnd = cur;
      }
    }
    if (runEnd > runStart) rawIntervals.push([runStart, runEnd]);
  }

  if (rawIntervals.length === 0) return spans;
  rawIntervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  let [curStart, curEnd] = rawIntervals[0]!;
  for (let k = 1; k < rawIntervals.length; k += 1) {
    const [nextStart, nextEnd] = rawIntervals[k]!;
    if (nextStart <= curEnd) {
      if (nextEnd > curEnd) curEnd = nextEnd;
    } else {
      spans.set(curStart, curEnd);
      curStart = nextStart;
      curEnd = nextEnd;
    }
  }
  spans.set(curStart, curEnd);
  return spans;
}

function normalizeTopLevelSlot(slot: unknown): VChild {
  if (Array.isArray(slot)) {
    return {
      tag: "__fragment__",
      props: {},
      children: flattenChildren(slot)
    };
  }
  if (slot === null || slot === undefined || typeof slot === "boolean") {
    return null;
  }
  return slot as VChild;
}

function evaluateDilToVNodes(interactive: InteractiveData, preserveTopLevelSlots = false): VChild[] | null {
  if (!interactive.code) return null;
  const constants = interactive.constants || {};
  const appData = interactive.appData || {};
  let rootFactory: (() => unknown) | null = null;

  const DIL = {
    render(element: unknown) {
      if (typeof element === "function") {
        rootFactory = element as () => unknown;
      } else if (isVNode(element) && typeof (element.props as { __factory?: unknown }).__factory === "function") {
        rootFactory = (element.props as { __factory: () => unknown }).__factory;
      }
    },
    useState<T>(initial: T | (() => T)) {
      const val = typeof initial === "function" ? (initial as () => T)() : initial;
      return [val, () => undefined] as const;
    },
    useMemo<T>(fn: () => T) { return fn(); },
    useEffect() {},
    useCallback<T>(fn: T) { return fn; },
    useRef<T>(initial: T) { return { current: initial }; },
    useConstants() { return constants; },
    useAppData<T = unknown>(selector?: (data: Record<string, unknown>) => T) {
      return typeof selector === "function" ? selector(appData) : appData;
    }
  };

  const makeComp = (name: string) => {
    const fn = (props: Record<string, unknown> | null, ...children: unknown[]): VNode => ({
      tag: name,
      props: props || {},
      children: flattenChildren(children)
    });
    (fn as { __compName?: string }).__compName = name;
    return fn;
  };

  const createVNode = (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]): VNode => {
    if (typeof type === "function") {
      const compName = (type as { __compName?: string }).__compName;
      if (compName) {
        return { tag: compName, props: props || {}, children: flattenChildren(children) };
      }
      return { tag: "__factory__", props: { ...(props || {}), __factory: type }, children: flattenChildren(children) };
    }
    const tag = typeof type === "string" ? type : "__fragment__";
    return {
      tag,
      props: props || {},
      children: flattenChildren(children),
      ...(tag === "__fragment__" ? { rawChildren: children } : {})
    };
  };

  const __dil = {
    Fragment: "__fragment__",
    jsx: createVNode,
    jsxs: createVNode
  };

  const GenUI = { openUrl() {}, issueNewTurn() {} };
  const builtIns = ["Link", "FileCite", "AsyncImage", "AsyncImageGroup", "Cite", "MemoryCite"];
  const extras = (interactive.requiredComponents || []).filter(
    (name) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) && !builtIns.includes(name)
  );

  const paramNames = [
    "DIL", "__dil", "GenUI",
    ...builtIns,
    ...extras,
    "window", "document", "fetch", "XMLHttpRequest", "localStorage", "sessionStorage"
  ];
  const paramValues = [
    DIL, __dil, GenUI,
    ...builtIns.map(makeComp),
    ...extras.map(makeComp),
    undefined, undefined, undefined, undefined, undefined, undefined
  ];

  const runner = new Function(...paramNames, interactive.code);
  runner(...paramValues);
  if (!rootFactory) return null;

  const tree = (rootFactory as () => unknown)();
  if (isVNode(tree) && tree.tag === "__fragment__") {
    if (preserveTopLevelSlots && Array.isArray(tree.rawChildren)) {
      return tree.rawChildren.map(normalizeTopLevelSlot);
    }
    return tree.children;
  }
  if (preserveTopLevelSlots) {
    return [normalizeTopLevelSlot(tree)];
  }
  return tree != null ? [tree as VChild] : [];
}

function hasInteractiveDescendant(node: VChild): boolean {
  if (!isVNode(node)) return false;
  if (INTERACTIVE_TAGS.has(node.tag)) return true;
  return node.children.some(hasInteractiveDescendant);
}

function countNodes(node: VChild, predicate: (n: VNode) => boolean): number {
  if (!isVNode(node)) return 0;
  let total = predicate(node) ? 1 : 0;
  for (const child of node.children) total += countNodes(child, predicate);
  return total;
}

function hasVisualBoxStyle(props: Record<string, unknown>): boolean {
  return Boolean(
    props.background
    || props.width
    || props.height
    || props.size
    || props.clip
    || props.radius === "full"
  );
}

function hasVisualBoxDescendant(node: VChild): boolean {
  if (!isVNode(node)) return false;
  if (node.tag === "box" && hasVisualBoxStyle(node.props)) return true;
  return node.children.some(hasVisualBoxDescendant);
}

function hasVisualLayout(root: VNode): boolean {
  if (root.tag === "box" && hasVisualBoxStyle(root.props)) return true;
  if (countNodes(root, (n) => n.tag === "svg") > 1) return true;

  const inspectDescendant = (child: VChild): boolean => {
    if (!isVNode(child)) return false;
    if (child.tag === "grid" || child.tag === "icon") return true;
    if (child.tag === "box" && (hasVisualBoxStyle(child.props) || Boolean(child.props.border))) return true;
    return child.children.some(inspectDescendant);
  };

  return root.children.some(inspectDescendant);
}

function tryRenderBarChartAsMarkdown(node: VNode): string | null {
  const rows: Array<{ label: string; value: string; bold: boolean }> = [];
  const collectRows = (cur: VChild) => {
    if (!isVNode(cur)) return;
    if (cur.tag === "row") {
      const texts = cur.children.filter((c): c is VNode => isVNode(c) && c.tag === "text");
      const hasBarBox = cur.children.some((c) => isVNode(c) && c.tag === "box" && hasVisualLayout(c));
      if (hasBarBox && texts.length >= 2) {
        const label = plainTextOf(texts[0]).trim();
        const value = plainTextOf(texts[texts.length - 1]).trim();
        const bold = texts[0].props.weight === "medium" || texts[0].props.weight === "bold" || texts[0].props.weight === "semibold";
        if (label && value) {
          rows.push({ label, value, bold });
          return;
        }
      }
    }
    for (const child of cur.children) collectRows(child);
  };
  collectRows(node);
  if (rows.length < 2) return null;

  const parts: string[] = [];
  const titleNode = findFirstNode(node, (n) => n.tag === "title");
  if (titleNode) parts.push(`### ${plainTextOf(titleNode).trim()}`);
  const captions = node.children.filter((c): c is VNode => isVNode(c) && c.tag === "caption");
  const firstRowIdx = node.children.findIndex((c) => isVNode(c) && (c.tag === "row" || c.tag === "__fragment__"));
  for (const cap of captions) {
    const capIdx = node.children.indexOf(cap);
    if (firstRowIdx >= 0 && capIdx < firstRowIdx) {
      parts.push(`> ${plainTextOf(cap).trim()}`);
    }
  }
  const esc = (v: string) => v.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
  parts.push([
    "| 项目 | 数值 |",
    "| --- | ---: |",
    ...rows.map((r) => `| ${r.bold ? `**${esc(r.label)}**` : esc(r.label)} | ${esc(r.value)} |`)
  ].join("\n"));
  for (const cap of captions) {
    const capIdx = node.children.indexOf(cap);
    if (firstRowIdx < 0 || capIdx > firstRowIdx) {
      parts.push(`> ${plainTextOf(cap).trim()}`);
    }
  }
  return parts.join("\n\n");
}

function findFirstNode(node: VChild, predicate: (n: VNode) => boolean): VNode | undefined {
  if (!isVNode(node)) return undefined;
  if (predicate(node)) return node;
  for (const child of node.children) {
    const hit = findFirstNode(child, predicate);
    if (hit) return hit;
  }
  return undefined;
}

function plainTextOf(node: VChild): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (!isVNode(node)) return "";
  return node.children.map(plainTextOf).join("");
}

function escapeText(value: string, target: SplitTarget): string {
  return target === "mdx" ? value.replace(/([{}<>])/g, "\\$1") : value;
}

function resolveComponentState(appData: Record<string, unknown> | undefined, props: Record<string, unknown>): Record<string, unknown> | undefined {
  const opGenui = appData?.opGenui && typeof appData.opGenui === "object"
    ? appData.opGenui as Record<string, unknown>
    : undefined;
  const results = opGenui?.componentResults && typeof opGenui.componentResults === "object"
    ? opGenui.componentResults as Record<string, Record<string, unknown>>
    : undefined;
  const id = typeof props.__resolutionId === "string" ? props.__resolutionId : "";
  const entry = id && results ? results[id] : undefined;
  return entry?.state && typeof entry.state === "object" ? entry.state as Record<string, unknown> : undefined;
}

function extractResolvedImages(state?: Record<string, unknown>): Array<{ src: string; title: string; sourceUrl?: string }> {
  const raw = Array.isArray(state?.images) ? state.images : [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => {
      const rawSrc = String(item.content_url || item.original_content_url || item.thumbnail_url || "").trim();
      const src = rawSrc ? toRelativeAssetUrl(rawSrc) : "";
      const title = String(item.title || item.image_search_query || "").trim();
      const sourceUrl = typeof item.url === "string" && /^https?:\/\//i.test(item.url) ? item.url : undefined;
      return { src, title, ...(sourceUrl ? { sourceUrl } : {}) };
    })
    .filter((item) => Boolean(item.src));
}

function serializeSvgAttr(name: string): string {
  if (SVG_CAMEL_KEEP.has(name)) return name;
  return name.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function serializeSvgNode(node: VChild, isRoot = false): string {
  if (typeof node === "string" || typeof node === "number") return escapeXml(String(node));
  if (!isVNode(node)) return "";
  if (node.tag === "__fragment__") return node.children.map((c) => serializeSvgNode(c, false)).join("");

  const attrs: string[] = [];
  if (isRoot && !("xmlns" in node.props)) {
    attrs.push('xmlns="http://www.w3.org/2000/svg"');
  }
  for (const [key, val] of Object.entries(node.props)) {
    if (key === "key" || key === "className" || key === "style" || val == null || typeof val === "function" || typeof val === "object") continue;
    const attrName = serializeSvgAttr(key);
    attrs.push(`${attrName}="${escapeXml(String(val))}"`);
  }
  const attrStr = attrs.length ? ` ${attrs.join(" ")}` : "";
  const themeStyle = isRoot
    ? "<style>svg{color:#0d0d0d;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif}@media(prefers-color-scheme:dark){svg{color:#ededed}}</style>"
    : "";
  const inner = themeStyle + node.children.map((c) => serializeSvgNode(c, false)).join("");
  if (!inner) return `<${node.tag}${attrStr}/>`;
  return `<${node.tag}${attrStr}>${inner}</${node.tag}>`;
}

function formatFencedCodeBlock(content: string, language?: string): string {
  const longestFence = Math.max(0, ...(content.match(/`+/g) || []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longestFence + 1));
  const lang = (language || "").trim();
  return `${fence}${lang}\n${content}\n${fence}`;
}

function renderClientDefinedWidgetMarkdown(
  props: Record<string, unknown>,
  clientDefinedWidgets?: Record<string, ClientDefinedWidgetData>
): string {
  const invocationId = typeof props.invocationId === "string" ? props.invocationId : "";
  const widget = invocationId ? clientDefinedWidgets?.[invocationId] : undefined;
  if (!widget) return "";
  if (typeof widget.content === "string") {
    return formatFencedCodeBlock(widget.content, widget.language);
  }
  const fallback = widget.matchedText?.trim() || "";
  return fallback ? formatFencedCodeBlock(fallback, widget.language) : "";
}

function renderInlineMarkdown(
  node: VChild,
  appData: Record<string, unknown> | undefined,
  usedComponents: Set<string>,
  target: SplitTarget
): string {
  if (typeof node === "string" || typeof node === "number") return escapeText(String(node), target);
  if (!isVNode(node)) return "";

  switch (node.tag) {
    case "__fragment__":
      return node.children.map((c) => renderInlineMarkdown(c, appData, usedComponents, target)).join("");
    case "bold": {
      const inner = node.children.map((c) => renderInlineMarkdown(c, appData, usedComponents, target)).join("").trim();
      return inner ? `**${inner}**` : "";
    }
    case "italic": {
      const inner = node.children.map((c) => renderInlineMarkdown(c, appData, usedComponents, target)).join("").trim();
      return inner ? `*${inner}*` : "";
    }
    case "code": {
      const raw = plainTextOf(node);
      return raw ? `\`${raw.replace(/`/g, "\\`")}\`` : "";
    }
    case "math": {
      const raw = typeof node.props.value === "string" ? node.props.value : plainTextOf(node);
      if (target === "markdown") return `$${raw.trim()}$`;
      usedComponents.add("Formula");
      return `<Formula value={${JSON.stringify(raw)}} display="inline" />`;
    }
    case "FileCite": {
      const state = resolveComponentState(appData, node.props);
      const payload = state?.file_action_payload && typeof state.file_action_payload === "object"
        ? state.file_action_payload as Record<string, unknown>
        : undefined;
      const name = String(state?.file_name || payload?.file_name || node.props.ref_id || "参考文件");
      const pStart = payload?.page_range_start;
      const pEnd = payload?.page_range_end;
      const pages = pStart != null ? (pEnd != null && pEnd !== pStart ? `${pStart}-${pEnd}` : String(pStart)) : "";
      if (target === "markdown") {
        return `\`📄 ${name}${pages ? ` P.${pages}` : ""}\``;
      }
      usedComponents.add("FileCite");
      return pages
        ? `<FileCite name={${JSON.stringify(name)}} pages={${JSON.stringify(pages)}} />`
        : `<FileCite name={${JSON.stringify(name)}} />`;
    }
    case "Link": {
      const state = resolveComponentState(appData, node.props);
      const url = String(state?.url || node.props.url || "");
      const childText = node.children
        .map((c) => renderInlineMarkdown(c, appData, usedComponents, target))
        .join("")
        .trim();
      const title = childText || String(node.props.title || state?.title || url || "链接");
      if (/^https?:\/\//i.test(url)) {
        return `[${title.replace(/[\[\]]/g, "\\$&")}](${url})`;
      }
      return `\`${title}\``;
    }
    case "Cite": {
      const state = resolveComponentState(appData, node.props);
      const rawItems = Array.isArray(state?.items) ? state.items : [];
      const links = rawItems
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => ({
          url: String(item.url || ""),
          label: String(item.source_label || item.source_name || item.domain || item.title || "").trim()
        }))
        .filter((item) => Boolean(item.label && /^https?:\/\//i.test(item.url)));
      if (!links.length) return "";
      const first = links[0];
      const suffix = links.length > 1 ? ` +${links.length - 1}` : "";
      return ` ([${first.label.replace(/[\[\]]/g, "\\$&")}${suffix}](${first.url}))`;
    }
    case "MemoryCite":
    case "icon":
      return "";
    default:
      return node.children.map((c) => renderInlineMarkdown(c, appData, usedComponents, target)).join("");
  }
}

function renderStaticBlockMarkdown(
  node: VChild,
  appData: Record<string, unknown> | undefined,
  usedComponents: Set<string>,
  target: SplitTarget,
  clientDefinedWidgets?: Record<string, ClientDefinedWidgetData>
): string {
  if (typeof node === "string" || typeof node === "number") {
    return escapeText(String(node), target).trim();
  }
  if (!isVNode(node)) return "";

  switch (node.tag) {
    case "__fragment__":
      return node.children.map((c) => renderStaticBlockMarkdown(c, appData, usedComponents, target, clientDefinedWidgets)).filter(Boolean).join("\n\n");
    case "title": {
      const size = String(node.props.size || "md");
      const hashes = size === "2xl" || size === "xl" ? "#" : size === "lg" ? "##" : "###";
      const text = node.children.map((c) => renderInlineMarkdown(c, appData, usedComponents, target)).join("").trim();
      return text ? `${hashes} ${text}` : "";
    }
    case "caption": {
      const text = node.children.map((c) => renderInlineMarkdown(c, appData, usedComponents, target)).join("").trim();
      return text ? `> ${text}` : "";
    }
    case "text": {
      return node.children.map((c) => renderInlineMarkdown(c, appData, usedComponents, target)).join("").trim();
    }
    case "divider":
      return "---";
    case "code-block": {
      const raw = plainTextOf(node);
      return formatFencedCodeBlock(raw, typeof node.props.language === "string" ? node.props.language : undefined);
    }
    case "__chatgptClientDefinedWidget":
      return renderClientDefinedWidgetMarkdown(node.props, clientDefinedWidgets);
    case "math": {
      const raw = typeof node.props.value === "string" ? node.props.value : plainTextOf(node);
      if (target === "markdown") {
        return node.props.block ? `$$\n${raw.trim()}\n$$` : `$${raw.trim()}$`;
      }
      usedComponents.add("Formula");
      return `<Formula value={${JSON.stringify(raw)}} display=${JSON.stringify(node.props.block ? "block" : "inline")} />`;
    }
    case "list": {
      const ordered = node.props.marker === "number" || node.props.marker === "decimal" || node.props.ordered === true;
      return node.children
        .filter((c): c is VNode => isVNode(c) && c.tag === "list-item")
        .map((item, idx) => {
          const line = item.children.map((c) => renderInlineMarkdown(c, appData, usedComponents, target)).join("").trim();
          return line ? `${ordered ? `${idx + 1}.` : "-"} ${line}` : "";
        })
        .filter(Boolean)
        .join("\n");
    }
    case "table": {
      const rows = node.children.filter((c): c is VNode => isVNode(c) && c.tag === "table-row");
      if (!rows.length) return "";
      const matrix = rows.map((row) =>
        row.children
          .filter((c): c is VNode => isVNode(c) && c.tag === "table-cell")
          .map((cell) =>
            cell.children
              .map((c) => renderInlineMarkdown(c, appData, usedComponents, target))
              .join("")
              .replace(/\r?\n/g, " ")
              .replace(/\|/g, "\\|")
              .trim()
          )
      );
      if (!matrix.length || !matrix[0]?.length) return "";
      const colCount = Math.max(...matrix.map((r) => r.length));
      const padRow = (r: string[]) => Array.from({ length: colCount }, (_, idx) => r[idx] || "");
      const header = padRow(matrix[0]);
      const sep = Array.from({ length: colCount }, () => "---");
      const body = matrix.slice(1).map(padRow);
      return [
        `| ${header.join(" | ")} |`,
        `| ${sep.join(" | ")} |`,
        ...body.map((r) => `| ${r.join(" | ")} |`)
      ].join("\n");
    }
    case "AsyncImage": {
      const state = resolveComponentState(appData, node.props);
      const imgs = extractResolvedImages(state);
      const first = imgs[0];
      if (!first) return "";
      const alt = (first.title || String(node.props.query || "")).replace(/[\[\]\r\n]/g, " ").trim();
      return `![${alt}](${first.src})`;
    }
    case "AsyncImageGroup": {
      const state = resolveComponentState(appData, node.props);
      const imgs = extractResolvedImages(state);
      if (!imgs.length) return "";
      if (target === "markdown") {
        return imgs
          .map((img, idx) => `![${(img.title || `图片 ${idx + 1}`).replace(/[\[\]\r\n]/g, " ").trim()}](${img.src})`)
          .join("\n\n");
      }
      const layout = String(state?.layout || node.props.layout || "bento");
      usedComponents.add("ImageGallery");
      return `<ImageGallery layout={${JSON.stringify(layout)}} images={${JSON.stringify(imgs)}} />`;
    }
    case "FileCite":
    case "Link":
    case "Cite":
    case "MemoryCite":
      return renderInlineMarkdown(node, appData, usedComponents, target);
    case "box":
    case "col":
    case "row": {
      const inner = node.children.map((c) => renderStaticBlockMarkdown(c, appData, usedComponents, target, clientDefinedWidgets)).filter(Boolean).join("\n\n");
      if (!inner) return "";
      if (node.tag === "box" && node.props.border) {
        return inner.split("\n").map((line) => (line.trim() ? `> ${line}` : ">")).join("\n");
      }
      return inner;
    }
    default:
      return node.children.map((c) => renderStaticBlockMarkdown(c, appData, usedComponents, target, clientDefinedWidgets)).filter(Boolean).join("\n\n");
  }
}

function renderInteractiveCardAsObsidianCallout(
  node: VNode,
  appData: Record<string, unknown> | undefined,
  svgAssets: ExtractedSvgAsset[],
  safePrefix: string,
  extractSvgFiles: boolean,
  clientDefinedWidgets?: Record<string, ClientDefinedWidgetData>
): string {
  const titleNode = findFirstNode(node, (n) => n.tag === "title");
  const title = titleNode ? plainTextOf(titleNode).trim() : "交互实验";
  const lines: string[] = [];

  const collectLines = (current: VChild) => {
    if (!isVNode(current)) return;
    if (current === titleNode) return;
    if (current.tag === "svg") {
      if (extractSvgFiles) {
        const svgNum = svgAssets.length + 1;
        const svgPath = `assets/svg/${safePrefix}-diagram-${svgNum}.svg`;
        svgAssets.push({ path: svgPath, markup: serializeSvgNode(current, true) });
        lines.push(`![${title}](./${svgPath})`);
      }
      return;
    }
    if (current.tag === "title") {
      const t = plainTextOf(current).trim();
      if (t) lines.push(`**${t}**`);
      return;
    }
    if (current.tag === "text" || current.tag === "caption") {
      const t = renderInlineMarkdown(current, appData, new Set(), "markdown").trim();
      if (t) lines.push(t);
      return;
    }
    if (current.tag === "table" || current.tag === "list" || current.tag === "code-block" || current.tag === "__chatgptClientDefinedWidget" || current.tag === "math" || current.tag === "AsyncImage" || current.tag === "AsyncImageGroup") {
      const block = renderStaticBlockMarkdown(current, appData, new Set(), "markdown", clientDefinedWidgets);
      if (block) lines.push(block);
      return;
    }
    if (current.tag === "button" || current.tag === "radio" || current.tag === "checkbox") {
      const label = String(current.props.label || plainTextOf(current) || "").trim();
      if (label) lines.push(`- ${label}`);
      return;
    }
    if (current.tag === "slider") {
      const label = String(current.props.label || "参数调节").trim();
      const val = current.props.value ?? "";
      const min = current.props.min ?? "";
      const max = current.props.max ?? "";
      const range = min !== "" && max !== "" ? ` (${min} ~ ${max})` : "";
      lines.push(`- 滑块：${label}${val !== "" ? ` = ${val}` : ""}${range}`);
      return;
    }
    for (const child of current.children) collectLines(child);
  };

  for (const child of node.children) collectLines(child);

  const uniqueLines = lines.filter((line, idx) => line && line !== lines[idx - 1]);
  const body = uniqueLines.length ? uniqueLines.join("\n\n") : "（此部分为交互演示模块，导出 HTML 或 MDX 资源包可交互体验）";
  const quotedBody = body.split("\n").map((line) => (line.trim() ? `> ${line}` : ">")).join("\n");
  return `> [!note] ${title}\n>\n${quotedBody}`;
}

function tryRenderImageGrid(
  gridNode: VNode,
  appData: Record<string, unknown> | undefined,
  usedComponents: Set<string>,
  target: SplitTarget
): string | null {
  const gridItems = gridNode.children.filter((c): c is VNode => isVNode(c) && c.tag === "grid-item");
  if (!gridItems.length) return null;
  const parsedItems: Array<{ src: string; title?: string; caption?: string; aspectRatio?: string }> = [];

  for (const item of gridItems) {
    const imgNode = findFirstNode(item, (n) => n.tag === "AsyncImage");
    if (!imgNode) return null;
    const state = resolveComponentState(appData, imgNode.props);
    const first = extractResolvedImages(state)[0];
    if (!first) return null;
    const textNode = findFirstNode(item, (n) => n.tag === "text" || n.tag === "title");
    const captionNode = findFirstNode(item, (n) => n.tag === "caption");
    const aspectRatio = String(imgNode.props.aspectRatio || state?.frame_aspect_ratio || "4:3");
    parsedItems.push({
      src: first.src,
      ...(textNode ? { title: plainTextOf(textNode).trim() } : {}),
      ...(captionNode ? { caption: plainTextOf(captionNode).trim() } : {}),
      aspectRatio
    });
  }

  if (target === "markdown") {
    const escCell = (value: string) => value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
    const hasCaptions = parsedItems.some((item) => Boolean(item.caption));
    const header = hasCaptions ? "| 图示 | 名称 | 说明 |" : "| 图示 | 名称 |";
    const sep = hasCaptions ? "| --- | --- | --- |" : "| --- | --- |";
    const rows = parsedItems.map((item) => {
      const alt = (item.title || "").replace(/[\[\]\r\n]/g, " ").trim();
      const imgMd = `![${alt}](${item.src})`;
      const titleMd = item.title ? `**${escCell(item.title)}**` : "";
      return hasCaptions
        ? `| ${imgMd} | ${titleMd} | ${escCell(item.caption || "")} |`
        : `| ${imgMd} | ${titleMd} |`;
    });
    return [header, sep, ...rows].join("\n");
  }

  const columns = typeof gridNode.props.columns === "number" ? gridNode.props.columns : 3;
  usedComponents.add("ImageGrid");
  return `<ImageGrid columns={${columns}} items={${JSON.stringify(parsedItems)}} />`;
}

function pruneConstantsForExpression(
  preamble: string,
  expr: string,
  constants: Record<string, unknown> | undefined
): Record<string, unknown> {
  if (!constants) return {};
  const combined = `${preamble}\n${expr}`;
  const refs = new Set<string>();
  const matches = combined.matchAll(/__dilConstants\["([^"]+)"\]/g);
  for (const m of matches) {
    if (m[1]) refs.add(m[1]);
  }
  const subset: Record<string, unknown> = {};
  for (const key of refs) {
    if (key in constants) subset[key] = constants[key];
  }
  return subset;
}

function buildWidgetCode(preamble: string, exprs: string | string[]): string {
  const list = Array.isArray(exprs) ? exprs : [exprs];
  const retExpr = list.length === 1
    ? `(${list[0]!})`
    : `__dil.jsx(__dil.Fragment,null,${list.join(",")})`;
  return `function __dilSafe(evaluate,failureValue){try{return evaluate()}catch{return failureValue}}\n\nDIL.render(__dil.jsx(()=>{${preamble}\nreturn ${retExpr};}));`;
}

function pruneClientDefinedWidgets(
  widgetCode: string,
  widgetConstants: Record<string, unknown>,
  clientDefinedWidgets?: Record<string, ClientDefinedWidgetData>
): Record<string, ClientDefinedWidgetData> | undefined {
  if (!clientDefinedWidgets) return undefined;
  const constStrings = Object.values(widgetConstants).filter((v): v is string => typeof v === "string");
  const subset: Record<string, ClientDefinedWidgetData> = {};
  let hasAny = false;
  for (const [id, widget] of Object.entries(clientDefinedWidgets)) {
    if (widgetCode.includes(id) || constStrings.some((str) => str.includes(id))) {
      subset[id] = widget;
      hasAny = true;
    }
  }
  return hasAny ? subset : undefined;
}

function extractWidgetTitle(nodes: VChild[], fallback: string): string {
  for (const node of nodes) {
    const titleNode = findFirstNode(node, (n) => n.tag === "title");
    const title = titleNode ? plainTextOf(titleNode).trim() : "";
    if (title) return title;
  }
  for (const node of nodes) {
    const buttonNode = findFirstNode(node, (n) => n.tag === "button");
    const label = buttonNode
      ? String(buttonNode.props.label || plainTextOf(buttonNode) || "").trim()
      : "";
    if (label) return label;
  }
  return fallback;
}

function normalizeInteractiveImageUrls(
  appData: Record<string, unknown> | undefined,
  assetPrefix = "./"
): Record<string, unknown> | undefined {
  if (!appData) return undefined;
  const cloned = structuredClone(appData);
  const opGenui = cloned.opGenui && typeof cloned.opGenui === "object"
    ? cloned.opGenui as Record<string, unknown>
    : undefined;
  const results = opGenui?.componentResults && typeof opGenui.componentResults === "object"
    ? opGenui.componentResults as Record<string, unknown>
    : undefined;
  if (results) {
    for (const entry of Object.values(results)) {
      const state = entry && typeof entry === "object" ? (entry as Record<string, unknown>).state : undefined;
      const images = state && typeof state === "object" ? (state as Record<string, unknown>).images : undefined;
      if (!Array.isArray(images)) continue;
      for (const item of images) {
        if (!item || typeof item !== "object") continue;
        const img = item as Record<string, unknown>;
        if (typeof img.content_url === "string") img.content_url = toRelativeAssetUrl(img.content_url, assetPrefix);
        if (typeof img.thumbnail_url === "string") img.thumbnail_url = toRelativeAssetUrl(img.thumbnail_url, assetPrefix);
      }
    }
  }
  return cloned;
}

export function splitDilToIdiomaticMdx(
  messageId: string,
  interactive: InteractiveData,
  options: SplitDilOptions = {}
): MdxSplitResult | null {
  const target: SplitTarget = options.target || "mdx";
  const widgetStartIndex = options.widgetStartIndex ?? 1;
  const extractSvgFiles = options.extractSvgFiles ?? true;
  const assetPrefix = options.assetPrefix ?? "./";

  if (!interactive.code) return null;
  const split = splitTopLevelFragment(interactive.code);
  if (!split) return null;

  let vnodes: VChild[] | null = null;
  try {
    vnodes = evaluateDilToVNodes(interactive, true);
  } catch {
    return null;
  }
  if (!vnodes || vnodes.length !== split.expressions.length) return null;

  const coupledSpans = buildStateCoupledSpans(split.preamble, split.expressions);
  const safePrefix = messageId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 16);
  const usedComponents = new Set<string>();
  const svgAssets: ExtractedSvgAsset[] = [];
  const widgetAssets: ExtractedWidgetAsset[] = [];
  const chunks: string[] = [];

  for (let i = 0; i < vnodes.length; i += 1) {
    const spanEnd = coupledSpans.get(i);
    if (spanEnd !== undefined && spanEnd > i) {
      const groupNodes = vnodes.slice(i, spanEnd + 1);
      const groupExprs = split.expressions.slice(i, spanEnd + 1);
      if (target === "markdown") {
        const virtualGroup: VNode = {
          tag: "__fragment__",
          props: {},
          children: groupNodes.filter((n): n is VNode => isVNode(n))
        };
        if (virtualGroup.children.length > 0) {
          chunks.push(renderInteractiveCardAsObsidianCallout(virtualGroup, interactive.appData, svgAssets, safePrefix, extractSvgFiles, interactive.clientDefinedWidgets));
        }
      } else {
        const localNum = widgetAssets.length + 1;
        const globalNum = widgetStartIndex + widgetAssets.length;
        const widgetId = `${safePrefix}-widget-${localNum}`;
        const widgetPath = `assets/widgets/${widgetId}.js`;
        const varName = `widget${globalNum}`;
        const title = extractWidgetTitle(groupNodes, `交互组件 ${localNum}`);
        const widgetCode = buildWidgetCode(split.preamble, groupExprs);
        const widgetConstants = pruneConstantsForExpression(split.preamble, groupExprs.join("\n"), interactive.constants);
        const normalizedAppData = normalizeInteractiveImageUrls(
          pruneUnreferencedAppData(interactive.appData, widgetCode, widgetConstants),
          assetPrefix
        );
        const widgetClientWidgets = pruneClientDefinedWidgets(widgetCode, widgetConstants, interactive.clientDefinedWidgets);
        const widgetData: InteractiveData = {
          kind: "dil",
          code: widgetCode,
          constants: widgetConstants,
          ...(interactive.requiredComponents?.length ? { requiredComponents: interactive.requiredComponents } : {}),
          ...(normalizedAppData ? { appData: normalizedAppData } : {}),
          ...(widgetClientWidgets ? { clientDefinedWidgets: widgetClientWidgets } : {})
        };
        widgetAssets.push({ id: widgetId, varName, title, path: widgetPath, data: widgetData });
        usedComponents.add("InteractiveWidget");
        chunks.push(`<InteractiveWidget id={${JSON.stringify(widgetId)}} title={${JSON.stringify(title)}} data={${varName}} />`);
      }
      i = spanEnd;
      continue;
    }

    const node = vnodes[i];
    const expr = split.expressions[i];
    if (!node || !expr) continue;

    if (isVNode(node) && node.tag === "__chatgptClientDefinedWidget" && target === "mdx") {
      const invocationId = typeof node.props.invocationId === "string" ? node.props.invocationId : "";
      const widget = invocationId ? interactive.clientDefinedWidgets?.[invocationId] : undefined;
      if (widget && typeof widget.content !== "string") {
        const localNum = widgetAssets.length + 1;
        const globalNum = widgetStartIndex + widgetAssets.length;
        const widgetId = `${safePrefix}-widget-${localNum}`;
        const widgetPath = `assets/widgets/${widgetId}.js`;
        const varName = `widget${globalNum}`;
        const title = widget.category === "visualization" ? `可视化图表 ${localNum}` : `交互组件 ${localNum}`;
        const widgetCode = buildWidgetCode(split.preamble, expr);
        const widgetConstants = pruneConstantsForExpression(split.preamble, expr, interactive.constants);
        const normalizedAppData = normalizeInteractiveImageUrls(
          pruneUnreferencedAppData(interactive.appData, widgetCode, widgetConstants),
          assetPrefix
        );
        const widgetData: InteractiveData = {
          kind: "dil",
          code: widgetCode,
          constants: widgetConstants,
          ...(interactive.requiredComponents?.length ? { requiredComponents: interactive.requiredComponents } : {}),
          ...(normalizedAppData ? { appData: normalizedAppData } : {}),
          clientDefinedWidgets: { [invocationId]: widget }
        };
        widgetAssets.push({ id: widgetId, varName, title, path: widgetPath, data: widgetData });
        usedComponents.add("InteractiveWidget");
        chunks.push(`<InteractiveWidget id={${JSON.stringify(widgetId)}} title={${JSON.stringify(title)}} data={${varName}} />`);
        continue;
      }
    }

    if (isVNode(node) && node.tag === "grid" && !hasInteractiveDescendant(node)) {
      const gridMd = tryRenderImageGrid(node, interactive.appData, usedComponents, target);
      if (gridMd) {
        chunks.push(gridMd);
        continue;
      }
    }

    const isInteractive = hasInteractiveDescendant(node);
    const isContainer = isVNode(node) && (node.tag === "card" || node.tag === "box" || node.tag === "grid");
    const svgCount = countNodes(node, (n) => n.tag === "svg");
    const isVisualContainer = (isContainer && (node.tag === "grid" || hasVisualLayout(node)))
      || (isVNode(node) && node.tag === "row" && hasVisualBoxDescendant(node));

    if (isInteractive || isVisualContainer) {
      if (target === "markdown") {
        if (isVNode(node)) {
          const barChartMd = !isInteractive ? tryRenderBarChartAsMarkdown(node) : null;
          chunks.push(barChartMd || renderInteractiveCardAsObsidianCallout(node, interactive.appData, svgAssets, safePrefix, extractSvgFiles, interactive.clientDefinedWidgets));
        }
        continue;
      }
      const localNum = widgetAssets.length + 1;
      const globalNum = widgetStartIndex + widgetAssets.length;
      const widgetId = `${safePrefix}-widget-${localNum}`;
      const widgetPath = `assets/widgets/${widgetId}.js`;
      const varName = `widget${globalNum}`;
      const title = extractWidgetTitle([node], isInteractive ? `交互组件 ${localNum}` : `可视化图表 ${localNum}`);
      const widgetCode = buildWidgetCode(split.preamble, expr);
      const widgetConstants = pruneConstantsForExpression(split.preamble, expr, interactive.constants);
      const normalizedAppData = normalizeInteractiveImageUrls(
        pruneUnreferencedAppData(interactive.appData, widgetCode, widgetConstants),
        assetPrefix
      );
      const widgetClientWidgets = pruneClientDefinedWidgets(widgetCode, widgetConstants, interactive.clientDefinedWidgets);
      const widgetData: InteractiveData = {
        kind: "dil",
        code: widgetCode,
        constants: widgetConstants,
        ...(interactive.requiredComponents?.length ? { requiredComponents: interactive.requiredComponents } : {}),
        ...(normalizedAppData ? { appData: normalizedAppData } : {}),
        ...(widgetClientWidgets ? { clientDefinedWidgets: widgetClientWidgets } : {})
      };
      widgetAssets.push({ id: widgetId, varName, title, path: widgetPath, data: widgetData });
      usedComponents.add("InteractiveWidget");
      chunks.push(`<InteractiveWidget id={${JSON.stringify(widgetId)}} title={${JSON.stringify(title)}} data={${varName}} />`);
      continue;
    }

    if (isContainer && svgCount === 1) {
      const svgNode = findFirstNode(node, (n) => n.tag === "svg");
      if (svgNode) {
        const captionNode = findFirstNode(node, (n) => n.tag === "caption");
        const titleNode = findFirstNode(node, (n) => n.tag === "title");
        const alt = (captionNode ? plainTextOf(captionNode) : titleNode ? plainTextOf(titleNode) : `示意图 ${svgAssets.length + 1}`)
          .replace(/[\[\]\r\n]/g, " ")
          .trim();
        const extraLines: string[] = [];
        if (titleNode && captionNode) {
          extraLines.push(`### ${plainTextOf(titleNode).trim()}`);
        }
        if (extractSvgFiles) {
          const svgNum = svgAssets.length + 1;
          const svgPath = `assets/svg/${safePrefix}-diagram-${svgNum}.svg`;
          const markup = serializeSvgNode(svgNode, true);
          svgAssets.push({ path: svgPath, markup });
          extraLines.push(`![${alt}](./${svgPath})`);
        } else {
          extraLines.push(`> *${alt}*`);
        }
        chunks.push(extraLines.join("\n\n"));
        continue;
      }
    }

    if (isVNode(node) && node.tag === "card") {
      const cardMd = node.children
        .map((c) => renderStaticBlockMarkdown(c, interactive.appData, usedComponents, target, interactive.clientDefinedWidgets))
        .filter(Boolean)
        .join("\n\n");
      if (cardMd) {
        chunks.push(cardMd.split("\n").map((line) => (line.trim() ? `> ${line}` : ">")).join("\n"));
      }
      continue;
    }

    const md = renderStaticBlockMarkdown(node, interactive.appData, usedComponents, target, interactive.clientDefinedWidgets);
    if (md) chunks.push(md);
  }

  let markdown = chunks.join("\n\n");
  if (assetPrefix !== "./") {
    markdown = markdown.split("./assets/").join(`${assetPrefix}assets/`);
  }

  return {
    markdown,
    usedComponents: Array.from(usedComponents),
    svgAssets,
    widgetAssets
  };
}

export function splitDilToMarkdown(
  messageId: string,
  interactive: InteractiveData,
  options: Omit<SplitDilOptions, "target"> = {}
): MdxSplitResult | null {
  return splitDilToIdiomaticMdx(messageId, interactive, { ...options, target: "markdown" });
}

export type AtomicBlockPayload =
  | { kind: "markdown"; title?: string; markdown: string }
  | { kind: "code"; language?: string; code: string; filename?: string }
  | { kind: "formula"; latex: string; display?: "block" }
  | { kind: "table"; headers: string[]; rows: string[][] }
  | { kind: "callout"; variant?: "note" | "tip" | "info" | "warning"; title?: string; markdown: string }
  | { kind: "image"; src: string; assetHash?: string; alt: string; caption?: string }
  | { kind: "image-gallery"; layout: ImageGalleryLayout; images: GalleryImageItem[]; caption?: string }
  | { kind: "svg"; markup: string; assetHash?: string; title?: string; caption?: string }
  | { kind: "dil-widget"; title?: string; caption?: string; interactive: InteractiveData };

export type DecomposedDilSegment = {
  segmentIndex: number;
  payload: AtomicBlockPayload;
};

function extractStructuredTable(
  node: VNode,
  appData: Record<string, unknown> | undefined
): { headers: string[]; rows: string[][] } | null {
  const rows = node.children.filter((c): c is VNode => isVNode(c) && c.tag === "table-row");
  if (!rows.length) return null;
  const used = new Set<string>();
  const matrix = rows.map((row) =>
    row.children
      .filter((c): c is VNode => isVNode(c) && c.tag === "table-cell")
      .map((cell) =>
        cell.children
          .map((c) => renderInlineMarkdown(c, appData, used, "markdown"))
          .join("")
          .replace(/\r?\n/g, " ")
          .trim()
      )
  );
  if (!matrix.length || !matrix[0]?.length) return null;
  const colCount = Math.max(...matrix.map((r) => r.length));
  const pad = (r: string[]) => Array.from({ length: colCount }, (_, idx) => r[idx] || "");
  return {
    headers: pad(matrix[0]!),
    rows: matrix.slice(1).map(pad)
  };
}

function normalizeAssetKey(src: string): string {
  return src.trim().replace(/^\.\.?\//, "");
}

function lookupAssetHash(src: string, assetHashByPath?: Map<string, string>): string | undefined {
  if (!assetHashByPath) return undefined;
  return assetHashByPath.get(src.trim()) || assetHashByPath.get(normalizeAssetKey(src));
}

export function decomposeDilToAtomicBlocks(
  interactive: InteractiveData,
  options: {
    assetHashByPath?: Map<string, string>;
    fallbackTitle?: string;
  } = {}
): DecomposedDilSegment[] | null {
  if (!interactive.code) return null;
  const split = splitTopLevelFragment(interactive.code);
  if (!split) return null;

  let vnodes: VChild[] | null = null;
  try {
    vnodes = evaluateDilToVNodes(interactive, true);
  } catch {
    return null;
  }
  if (!vnodes || vnodes.length !== split.expressions.length) return null;

  const coupledSpans = buildStateCoupledSpans(split.preamble, split.expressions);
  const segments: DecomposedDilSegment[] = [];
  let widgetCounter = 0;

  for (let i = 0; i < vnodes.length; i += 1) {
    const spanEnd = coupledSpans.get(i);
    if (spanEnd !== undefined && spanEnd > i) {
      const groupNodes = vnodes.slice(i, spanEnd + 1);
      const groupExprs = split.expressions.slice(i, spanEnd + 1);
      widgetCounter += 1;
      const title = extractWidgetTitle(groupNodes, `交互组件 ${widgetCounter}`);
      const widgetCode = buildWidgetCode(split.preamble, groupExprs);
      const widgetConstants = pruneConstantsForExpression(split.preamble, groupExprs.join("\n"), interactive.constants);
      const widgetAppData = pruneUnreferencedAppData(interactive.appData, widgetCode, widgetConstants);
      const widgetClientWidgets = pruneClientDefinedWidgets(widgetCode, widgetConstants, interactive.clientDefinedWidgets);
      const widgetInteractive: InteractiveData = {
        kind: "dil",
        code: widgetCode,
        constants: widgetConstants,
        ...(interactive.requiredComponents?.length ? { requiredComponents: [...interactive.requiredComponents] } : {}),
        ...(widgetAppData ? { appData: widgetAppData } : {}),
        ...(widgetClientWidgets ? { clientDefinedWidgets: widgetClientWidgets } : {})
      };
      segments.push({
        segmentIndex: i,
        payload: {
          kind: "dil-widget",
          title,
          interactive: widgetInteractive
        }
      });
      i = spanEnd;
      continue;
    }

    const node = vnodes[i];
    const expr = split.expressions[i];
    if (!node || !expr) continue;

    // 1. Direct code block or ChatGPT client-defined widget
    if (isVNode(node) && node.tag === "code-block") {
      const code = plainTextOf(node);
      const language = typeof node.props.language === "string" ? node.props.language : undefined;
      if (code.trim()) {
        segments.push({
          segmentIndex: i,
          payload: { kind: "code", code, ...(language ? { language } : {}) }
        });
      }
      continue;
    }
    if (isVNode(node) && node.tag === "__chatgptClientDefinedWidget") {
      const invocationId = typeof node.props.invocationId === "string" ? node.props.invocationId : "";
      const widget = invocationId ? interactive.clientDefinedWidgets?.[invocationId] : undefined;
      if (widget && typeof widget.content === "string") {
        segments.push({
          segmentIndex: i,
          payload: {
            kind: "code",
            code: widget.content,
            ...(widget.language ? { language: widget.language } : {})
          }
        });
        continue;
      }
      if (widget) {
        widgetCounter += 1;
        const widgetCode = buildWidgetCode(split.preamble, expr);
        const widgetConstants = pruneConstantsForExpression(split.preamble, expr, interactive.constants);
        const widgetAppData = pruneUnreferencedAppData(interactive.appData, widgetCode, widgetConstants);
        const widgetInteractive: InteractiveData = {
          kind: "dil",
          code: widgetCode,
          constants: widgetConstants,
          ...(interactive.requiredComponents?.length ? { requiredComponents: [...interactive.requiredComponents] } : {}),
          ...(widgetAppData ? { appData: widgetAppData } : {}),
          clientDefinedWidgets: { [invocationId]: widget }
        };
        segments.push({
          segmentIndex: i,
          payload: {
            kind: "dil-widget",
            title: widget.category === "visualization" ? `可视化图表 ${widgetCounter}` : `交互组件 ${widgetCounter}`,
            interactive: widgetInteractive
          }
        });
        continue;
      }
    }

    // 2. Block math
    if (isVNode(node) && node.tag === "math" && node.props.block) {
      const latex = (typeof node.props.value === "string" ? node.props.value : plainTextOf(node)).trim();
      if (latex) {
        segments.push({
          segmentIndex: i,
          payload: { kind: "formula", latex, display: "block" }
        });
      }
      continue;
    }

    // 3. Structured table
    if (isVNode(node) && node.tag === "table") {
      const tbl = extractStructuredTable(node, interactive.appData);
      if (tbl) {
        segments.push({
          segmentIndex: i,
          payload: { kind: "table", headers: tbl.headers, rows: tbl.rows }
        });
        continue;
      }
    }

    // 4. Single AsyncImage
    if (isVNode(node) && node.tag === "AsyncImage") {
      const state = resolveComponentState(interactive.appData, node.props);
      const first = extractResolvedImages(state)[0];
      if (first) {
        const alt = (first.title || String(node.props.query || "")).replace(/[\[\]\r\n]/g, " ").trim();
        const assetHash = lookupAssetHash(first.src, options.assetHashByPath);
        segments.push({
          segmentIndex: i,
          payload: {
            kind: "image",
            src: normalizeAssetKey(first.src).startsWith("assets/") ? normalizeAssetKey(first.src) : first.src,
            ...(assetHash ? { assetHash } : {}),
            alt
          }
        });
        continue;
      }
    }

    // 4.5 Multi-image AsyncImageGroup -> first-class editable image-gallery block (preserves Bento/Grid + Lightbox!)
    if (isVNode(node) && node.tag === "AsyncImageGroup") {
      const state = resolveComponentState(interactive.appData, node.props);
      const resolved = extractResolvedImages(state);
      if (resolved.length > 0) {
        const rawLayout = String(state?.layout || node.props.layout || "bento").toLowerCase();
        const layout: ImageGalleryLayout = rawLayout === "grid" || rawLayout === "pair"
          ? "grid"
          : rawLayout === "stack"
            ? "stack"
            : "bento";
        const images: GalleryImageItem[] = resolved.map((img, idx) => {
          const norm = normalizeAssetKey(img.src);
          const src = norm.startsWith("assets/") ? norm : img.src;
          const assetHash = lookupAssetHash(img.src, options.assetHashByPath);
          const alt = (img.title || `图片 ${idx + 1}`).replace(/[\[\]\r\n]/g, " ").trim();
          return {
            src,
            ...(assetHash ? { assetHash } : {}),
            alt,
            ...(img.sourceUrl ? { sourceUrl: img.sourceUrl } : {})
          };
        });
        if (images.length === 1) {
          const only = images[0]!;
          segments.push({
            segmentIndex: i,
            payload: {
              kind: "image",
              src: only.src,
              ...(only.assetHash ? { assetHash: only.assetHash } : {}),
              alt: only.alt
            }
          });
        } else {
          segments.push({
            segmentIndex: i,
            payload: {
              kind: "image-gallery",
              layout,
              images
            }
          });
        }
        continue;
      }
    }

    // 5. Direct SVG
    if (isVNode(node) && node.tag === "svg") {
      segments.push({
        segmentIndex: i,
        payload: { kind: "svg", markup: serializeSvgNode(node, true) }
      });
      continue;
    }

    const isInteractive = hasInteractiveDescendant(node);
    const isContainer = isVNode(node) && (node.tag === "card" || node.tag === "box" || node.tag === "grid");
    const svgCount = countNodes(node, (n) => n.tag === "svg");
    const isVisualContainer = (isContainer && (node.tag === "grid" || hasVisualLayout(node)))
      || (isVNode(node) && node.tag === "row" && hasVisualBoxDescendant(node));

    // 6. Interactive or complex visual DIL card -> self-contained dil-widget block (intact)
    if (isInteractive || isVisualContainer) {
      widgetCounter += 1;
      const title = extractWidgetTitle([node], isInteractive ? `交互组件 ${widgetCounter}` : `可视化卡片 ${widgetCounter}`);
      const widgetCode = buildWidgetCode(split.preamble, expr);
      const widgetConstants = pruneConstantsForExpression(split.preamble, expr, interactive.constants);
      const widgetAppData = pruneUnreferencedAppData(interactive.appData, widgetCode, widgetConstants);
      const widgetClientWidgets = pruneClientDefinedWidgets(widgetCode, widgetConstants, interactive.clientDefinedWidgets);
      const widgetInteractive: InteractiveData = {
        kind: "dil",
        code: widgetCode,
        constants: widgetConstants,
        ...(interactive.requiredComponents?.length ? { requiredComponents: [...interactive.requiredComponents] } : {}),
        ...(widgetAppData ? { appData: widgetAppData } : {}),
        ...(widgetClientWidgets ? { clientDefinedWidgets: widgetClientWidgets } : {})
      };
      segments.push({
        segmentIndex: i,
        payload: {
          kind: "dil-widget",
          title,
          interactive: widgetInteractive
        }
      });
      continue;
    }

    // 7. Container with a single SVG diagram -> editable SVG block
    if (isContainer && svgCount === 1) {
      const svgNode = findFirstNode(node, (n) => n.tag === "svg");
      if (svgNode) {
        const titleNode = findFirstNode(node, (n) => n.tag === "title");
        const captionNode = findFirstNode(node, (n) => n.tag === "caption");
        const title = titleNode ? plainTextOf(titleNode).trim() : undefined;
        const caption = captionNode ? plainTextOf(captionNode).trim() : undefined;
        segments.push({
          segmentIndex: i,
          payload: {
            kind: "svg",
            markup: serializeSvgNode(svgNode, true),
            ...(title ? { title } : {}),
            ...(caption ? { caption } : {})
          }
        });
        continue;
      }
    }

    // 8. Static card -> editable Callout block
    if (isVNode(node) && node.tag === "card") {
      const used = new Set<string>();
      const titleNode = node.children.find((c): c is VNode => isVNode(c) && c.tag === "title");
      const title = titleNode ? plainTextOf(titleNode).trim() : undefined;
      const bodyChildren = titleNode ? node.children.filter((c) => c !== titleNode) : node.children;
      const bodyMd = bodyChildren
        .map((c) => renderStaticBlockMarkdown(c, interactive.appData, used, "markdown", interactive.clientDefinedWidgets))
        .filter(Boolean)
        .join("\n\n")
        .trim();
      if (title || bodyMd) {
        segments.push({
          segmentIndex: i,
          payload: {
            kind: "callout",
            variant: "note",
            ...(title ? { title } : {}),
            markdown: bodyMd || title || ""
          }
        });
      }
      continue;
    }

    // 9. Static markdown (headings, paragraphs, lists, dividers, captions, etc.)
    const used = new Set<string>();
    const md = renderStaticBlockMarkdown(node, interactive.appData, used, "markdown", interactive.clientDefinedWidgets).trim();
    if (md) {
      segments.push({
        segmentIndex: i,
        payload: { kind: "markdown", markdown: md }
      });
    }
  }

  return segments.length > 0 ? segments : null;
}

export function flattenDilWidgetToStaticBlocks(
  interactive: InteractiveData,
  options: { title?: string } = {}
): AtomicBlockPayload[] {
  const out: AtomicBlockPayload[] = [];
  let vnodes: VChild[] | null = null;
  try {
    vnodes = evaluateDilToVNodes(interactive);
  } catch {
    vnodes = null;
  }

  if (vnodes && vnodes.length > 0) {
    const svgAssets: ExtractedSvgAsset[] = [];
    for (const node of vnodes) {
      if (!isVNode(node)) {
        const txt = plainTextOf(node).trim();
        if (txt) out.push({ kind: "markdown", markdown: txt });
        continue;
      }
      const barMd = !hasInteractiveDescendant(node) ? tryRenderBarChartAsMarkdown(node) : null;
      if (barMd) {
        out.push({ kind: "markdown", markdown: barMd });
        continue;
      }
      const svgCount = countNodes(node, (n) => n.tag === "svg");
      if (svgCount === 1) {
        const svgNode = findFirstNode(node, (n) => n.tag === "svg");
        const titleNode = findFirstNode(node, (n) => n.tag === "title");
        const captionNode = findFirstNode(node, (n) => n.tag === "caption");
        if (svgNode) {
          out.push({
            kind: "svg",
            markup: serializeSvgNode(svgNode, true),
            ...(titleNode ? { title: plainTextOf(titleNode).trim() } : options.title ? { title: options.title } : {}),
            ...(captionNode ? { caption: plainTextOf(captionNode).trim() } : {})
          });
          continue;
        }
      }
      const calloutText = renderInteractiveCardAsObsidianCallout(
        node,
        interactive.appData,
        svgAssets,
        "widget",
        false,
        interactive.clientDefinedWidgets
      );
      const cleaned = calloutText
        .replace(/^>\s*\[!\w+\]\s*[^\n]*\n?/, "")
        .replace(/^>\s?/gm, "")
        .trim();
      const titleNode = findFirstNode(node, (n) => n.tag === "title");
      const title = titleNode ? plainTextOf(titleNode).trim() : options.title;
      out.push({
        kind: "callout",
        variant: "note",
        ...(title ? { title } : {}),
        markdown: cleaned || "（由交互组件转换）"
      });
    }
  }

  if (out.length === 0) {
    out.push({
      kind: "callout",
      variant: "note",
      ...(options.title ? { title: options.title } : {}),
      markdown: interactive.fallbackMarkdown?.trim() || "（由交互组件转换）"
    });
  }

  return out;
}
