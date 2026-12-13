export type TextEditResult = {
  value: string;
  selectionStart: number;
  selectionEnd: number;
};

export type CalloutVariant = "note" | "tip" | "info" | "warning";

const CALLOUT_TITLES: Record<CalloutVariant, string> = {
  note: "备注",
  tip: "提示",
  info: "说明",
  warning: "注意"
};

export function wrapInlineSyntax(
  raw: string,
  start: number,
  end: number,
  prefix: string,
  suffix: string,
  placeholder: string
): TextEditResult {
  const before = raw.slice(0, start);
  const selected = raw.slice(start, end);
  const after = raw.slice(end);

  if (selected.length > 0) {
    // Unwrap if already wrapped right outside selection
    if (before.endsWith(prefix) && after.startsWith(suffix)) {
      const nextBefore = before.slice(0, before.length - prefix.length);
      const nextAfter = after.slice(suffix.length);
      return {
        value: `${nextBefore}${selected}${nextAfter}`,
        selectionStart: nextBefore.length,
        selectionEnd: nextBefore.length + selected.length
      };
    }
    // Unwrap if selection itself includes the wrappers
    if (
      selected.length > prefix.length + suffix.length &&
      selected.startsWith(prefix) &&
      selected.endsWith(suffix)
    ) {
      const inner = selected.slice(prefix.length, selected.length - suffix.length);
      return {
        value: `${before}${inner}${after}`,
        selectionStart: start,
        selectionEnd: start + inner.length
      };
    }
    const next = `${before}${prefix}${selected}${suffix}${after}`;
    return {
      value: next,
      selectionStart: start + prefix.length,
      selectionEnd: start + prefix.length + selected.length
    };
  }

  const next = `${before}${prefix}${placeholder}${suffix}${after}`;
  return {
    value: next,
    selectionStart: start + prefix.length,
    selectionEnd: start + prefix.length + placeholder.length
  };
}

export function insertLinkSyntax(raw: string, start: number, end: number): TextEditResult {
  const before = raw.slice(0, start);
  const selected = raw.slice(start, end);
  const after = raw.slice(end);

  if (selected.length > 0 && /^https?:\/\/\S+$/i.test(selected.trim())) {
    const label = "链接文字";
    const url = selected.trim();
    const snippet = `[${label}](${url})`;
    return {
      value: `${before}${snippet}${after}`,
      selectionStart: start + 1,
      selectionEnd: start + 1 + label.length
    };
  }

  if (selected.length > 0) {
    const url = "https://";
    const snippet = `[${selected}](${url})`;
    const urlStart = start + selected.length + 3;
    return {
      value: `${before}${snippet}${after}`,
      selectionStart: urlStart,
      selectionEnd: urlStart + url.length
    };
  }

  const label = "链接文字";
  const snippet = `[${label}](https://)`;
  return {
    value: `${before}${snippet}${after}`,
    selectionStart: start + 1,
    selectionEnd: start + 1 + label.length
  };
}

export function applyHeadingLevel(raw: string, start: number, end: number, level: 2 | 3 | 4): TextEditResult {
  const lineStart = raw.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
  const lineEndIdx = raw.indexOf("\n", end);
  const lineEnd = lineEndIdx === -1 ? raw.length : lineEndIdx;

  const line = raw.slice(lineStart, lineEnd);
  const targetPrefix = `${"#".repeat(level)} `;
  const existing = /^(#{1,6})\s+/.exec(line);

  let nextLine: string;
  if (existing && existing[1]!.length === level) {
    nextLine = line.slice(existing[0].length);
  } else if (existing) {
    nextLine = `${targetPrefix}${line.slice(existing[0].length)}`;
  } else if (line.trim().length === 0) {
    nextLine = `${targetPrefix}小节标题`;
    const next = `${raw.slice(0, lineStart)}${nextLine}${raw.slice(lineEnd)}`;
    return {
      value: next,
      selectionStart: lineStart + targetPrefix.length,
      selectionEnd: lineStart + nextLine.length
    };
  } else {
    nextLine = `${targetPrefix}${line}`;
  }

  const next = `${raw.slice(0, lineStart)}${nextLine}${raw.slice(lineEnd)}`;
  const caret = lineStart + nextLine.length;
  return { value: next, selectionStart: caret, selectionEnd: caret };
}

export function toggleLinePrefix(
  raw: string,
  start: number,
  end: number,
  kind: "ul" | "ol" | "task" | "quote"
): TextEditResult {
  const lineStart = raw.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
  const lineEndIdx = raw.indexOf("\n", end);
  const lineEnd = lineEndIdx === -1 ? raw.length : lineEndIdx;
  const block = raw.slice(lineStart, lineEnd);
  const lines = block.split("\n");

  const emptyPlaceholder: Record<typeof kind, string> = {
    ul: "- 列表项",
    ol: "1. 列表项",
    task: "- [ ] 待办事项",
    quote: "> 引用内容"
  };

  if (lines.length === 1 && lines[0]!.trim().length === 0) {
    const sample = emptyPlaceholder[kind];
    const prefixLen = sample.indexOf(" ") + 1 + (kind === "task" ? 4 : 0);
    const next = `${raw.slice(0, lineStart)}${sample}${raw.slice(lineEnd)}`;
    return {
      value: next,
      selectionStart: lineStart + prefixLen,
      selectionEnd: lineStart + sample.length
    };
  }

  const matcher: Record<typeof kind, RegExp> = {
    ul: /^-\s+(?!\[[ xX]\])/,
    ol: /^\d+\.\s+/,
    task: /^-\s+\[[ xX]\]\s+/,
    quote: /^>\s?/
  };

  const allPrefixed = lines.every((l) => l.trim().length === 0 || matcher[kind].test(l));
  const nextLines = lines.map((line, idx) => {
    if (line.trim().length === 0) return line;
    if (allPrefixed) return line.replace(matcher[kind], "");
    const stripped = line.replace(/^(?:-\s+\[[ xX]\]\s+|-\s+|\d+\.\s+|>\s?)/, "");
    if (kind === "ul") return `- ${stripped}`;
    if (kind === "ol") return `${idx + 1}. ${stripped}`;
    if (kind === "task") return `- [ ] ${stripped}`;
    return `> ${stripped}`;
  });

  const replaced = nextLines.join("\n");
  return {
    value: `${raw.slice(0, lineStart)}${replaced}${raw.slice(lineEnd)}`,
    selectionStart: lineStart,
    selectionEnd: lineStart + replaced.length
  };
}

export function insertBlockSnippet(
  raw: string,
  start: number,
  end: number,
  snippet: string,
  selectSubstring?: string
): TextEditResult {
  const before = raw.slice(0, start);
  const after = raw.slice(end);
  const lead = before.length === 0 || before.endsWith("\n\n") ? "" : (before.endsWith("\n") ? "\n" : "\n\n");
  const trail = after.startsWith("\n\n") || after.length === 0 ? "\n" : (after.startsWith("\n") ? "\n" : "\n\n");
  const next = `${before}${lead}${snippet}${trail}${after}`;
  const snippetStart = before.length + lead.length;

  if (selectSubstring) {
    const idx = snippet.indexOf(selectSubstring);
    if (idx >= 0) {
      return {
        value: next,
        selectionStart: snippetStart + idx,
        selectionEnd: snippetStart + idx + selectSubstring.length
      };
    }
  }
  const caret = snippetStart + snippet.length;
  return { value: next, selectionStart: caret, selectionEnd: caret };
}

export function insertOrWrapCallout(
  raw: string,
  start: number,
  end: number,
  variant: CalloutVariant = "tip"
): TextEditResult {
  const title = CALLOUT_TITLES[variant];
  const selected = raw.slice(start, end).trim();
  const placeholder = "在这里补充重点说明。";
  const body = selected || placeholder;
  const snippet = `<Callout type="${variant}" title="${title}">\n\n${body}\n\n</Callout>`;
  return insertBlockSnippet(raw, start, end, snippet, selected ? undefined : placeholder);
}

export function insertOrWrapCodeBlock(raw: string, start: number, end: number, language = "ts"): TextEditResult {
  const selected = raw.slice(start, end);
  if (selected.trim().length > 0) {
    const snippet = `\`\`\`${language}\n${selected.replace(/\n$/, "")}\n\`\`\``;
    return insertBlockSnippet(raw, start, end, snippet, language);
  }
  const placeholder = "// code";
  const snippet = `\`\`\`${language} title="example.${language}"\n${placeholder}\n\`\`\``;
  return insertBlockSnippet(raw, start, end, snippet, placeholder);
}

export function insertOrWrapMathBlock(raw: string, start: number, end: number): TextEditResult {
  const selected = raw.slice(start, end).trim();
  const placeholder = "E = mc^2";
  const body = selected || placeholder;
  const snippet = `$$\n${body}\n$$`;
  return insertBlockSnippet(raw, start, end, snippet, selected ? undefined : placeholder);
}

export function insertTableSnippet(raw: string, start: number, end: number): TextEditResult {
  const snippet = [
    "| 列 1 | 列 2 | 列 3 |",
    "| --- | --- | --- |",
    "| 内容 | 内容 | 内容 |",
    "| 内容 | 内容 | 内容 |"
  ].join("\n");
  return insertBlockSnippet(raw, start, end, snippet, "列 1");
}

export function insertGallerySnippet(raw: string, start: number, end: number): TextEditResult {
  const snippet = `<ImageGallery layout="bento" caption="图集说明">\n  <Image src="../../assets/placeholder.png" alt="图片 1" />\n</ImageGallery>`;
  return insertBlockSnippet(raw, start, end, snippet, "图集说明");
}

export function insertFigureSnippet(raw: string, start: number, end: number): TextEditResult {
  const snippet = `<Figure src="../../assets/placeholder.png" alt="图片说明" caption="图注说明" />`;
  return insertBlockSnippet(raw, start, end, snippet, "图注说明");
}
