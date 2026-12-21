import { encodePathHref } from "./slug";
import type { SiteSearchEntry } from "./types";

type SiteSearchMatch = {
  entry: SiteSearchEntry;
  href: string;
  heading?: string;
  excerpt: string;
};

function normalize(value: string): string {
  return value.normalize("NFKC").toLowerCase();
}

function makeExcerpt(text: string, terms: string[]): string {
  const normalized = normalize(text);
  const hit = terms.map((term) => normalized.indexOf(term)).filter((index) => index >= 0);
  const start = Math.max(0, (hit.length ? Math.min(...hit) : 0) - 32);
  const end = start + 145;
  return `${start ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}

export function findSiteSearchMatches(query: string, entries: SiteSearchEntry[]): SiteSearchMatch[] {
  const terms = normalize(query.trim()).split(/\s+/).filter(Boolean);
  if (!terms.length) return entries.slice(0, 12).map((entry) => ({
    entry, href: encodePathHref(entry.href), excerpt: entry.excerpt
  }));

  const matches: Array<SiteSearchMatch & { rank: number }> = [];
  for (const entry of entries) {
    const title = normalize(entry.title);
    const text = normalize(entry.text);
    const metadata = normalize([entry.projectTitle, entry.sectionTitle, ...entry.tags].join(" "));
    const href = encodePathHref(entry.href);
    const headings = entry.headings.filter((heading) => {
      const label = normalize(heading.text);
      return terms.every((term) => label.includes(term));
    });
    const titleMatch = terms.every((term) => title.includes(term));
    if (titleMatch) matches.push({ entry, href, excerpt: entry.excerpt, rank: 0 });
    for (const heading of headings) matches.push({
      entry, href: `${href}#${encodeURIComponent(heading.id)}`, heading: heading.text, excerpt: "", rank: 1
    });
    if (!titleMatch && !headings.length && terms.every((term) => (
      title.includes(term) || text.includes(term) || metadata.includes(term)
    ))) matches.push({ entry, href, excerpt: makeExcerpt(entry.text, terms), rank: 2 });
  }
  return matches.sort((a, b) => a.rank - b.rank).slice(0, 20);
}
