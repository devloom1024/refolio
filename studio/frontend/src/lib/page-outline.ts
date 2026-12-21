import type { ProjectPage } from "@core/contracts";

export type PageHeadingItem = {
  id: string;
  blockId: string;
  /** Index among rendered h1-h3 elements inside the block, or -1 for block-level title */
  headingIndexInBlock: number;
  level: 1 | 2 | 3;
  depth: 0 | 1 | 2;
  text: string;
};

const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})/;
const ATX_HEADING_RE = /^ {0,3}(#{1,3})[ \t]+(.+?)[ \t]*#*[ \t]*$/;

function cleanHeadingText(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/~~(.*?)~~/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeTitleCompare(text: string): string {
  return text.replace(/\s+/g, "").trim().toLowerCase();
}

export function extractPageHeadings(
  page: ProjectPage | undefined,
  options: { includeHidden?: boolean } = {}
): PageHeadingItem[] {
  if (!page) return [];
  const includeHidden = options.includeHidden ?? false;
  const raw: Array<Omit<PageHeadingItem, "depth">> = [];

  for (const block of page.blocks) {
    if (!includeHidden && block.included === false) continue;
    if (block.kind !== "markdown") continue;

    if (block.title?.trim()) {
      const text = cleanHeadingText(block.title);
      if (text) {
        raw.push({
          id: `${block.id}::title`,
          blockId: block.id,
          headingIndexInBlock: -1,
          level: 2,
          text
        });
      }
    }

    const lines = block.markdown.replace(/\r\n/g, "\n").split("\n");
    let fenceChar: string | null = null;
    let fenceLen = 0;
    let headingIndexInBlock = 0;

    for (const line of lines) {
      const trimmed = line.trim();
      if (fenceChar) {
        const closeRe = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}\\s*$`);
        if (closeRe.test(line)) {
          fenceChar = null;
          fenceLen = 0;
        }
        continue;
      }

      const fenceMatch = FENCE_OPEN_RE.exec(line);
      if (fenceMatch) {
        fenceChar = fenceMatch[1]![0]!;
        fenceLen = fenceMatch[1]!.length;
        continue;
      }

      if (!trimmed.startsWith("#")) continue;
      const match = ATX_HEADING_RE.exec(line);
      if (!match) continue;
      const level = match[1]!.length as 1 | 2 | 3;
      const text = cleanHeadingText(match[2]!);
      if (!text) continue;

      raw.push({
        id: `${block.id}::h${headingIndexInBlock}`,
        blockId: block.id,
        headingIndexInBlock,
        level,
        text
      });
      headingIndexInBlock += 1;
    }
  }

  // Drop a leading H1 that duplicates the page's own title so the TOC starts cleanly at the sections.
  const pageTitleKey = normalizeTitleCompare(page.title || "");
  const filtered = raw.length > 0
    && raw[0]!.level === 1
    && pageTitleKey.length > 0
    && normalizeTitleCompare(raw[0]!.text) === pageTitleKey
    ? raw.slice(1)
    : raw;

  if (filtered.length === 0) return [];

  const minLevel = Math.min(...filtered.map((item) => item.level));
  return filtered.map((item) => ({
    ...item,
    depth: Math.min(2, Math.max(0, item.level - minLevel)) as 0 | 1 | 2
  }));
}
