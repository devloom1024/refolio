import { describe, expect, it } from "vitest";
import {
  applyHeadingLevel,
  insertLinkSyntax,
  insertOrWrapCallout,
  insertOrWrapCodeBlock,
  insertOrWrapMathBlock,
  insertTableSnippet,
  toggleLinePrefix,
  wrapInlineSyntax
} from "../src/lib/mdx-edit-actions";

describe("mdx-edit-actions", () => {
  it("wraps and unwraps inline syntax and selects placeholder when caret-only", () => {
    const empty = wrapInlineSyntax("hello ", 6, 6, "**", "**", "加粗文本");
    expect(empty.value).toBe("hello **加粗文本**");
    expect(empty.value.slice(empty.selectionStart, empty.selectionEnd)).toBe("加粗文本");

    const wrapped = wrapInlineSyntax("hello world", 6, 11, "**", "**", "加粗文本");
    expect(wrapped.value).toBe("hello **world**");
    expect(wrapped.value.slice(wrapped.selectionStart, wrapped.selectionEnd)).toBe("world");

    const unwrapped = wrapInlineSyntax(wrapped.value, wrapped.selectionStart, wrapped.selectionEnd, "**", "**", "加粗文本");
    expect(unwrapped.value).toBe("hello world");
  });

  it("handles smart URL and text selection in insertLinkSyntax", () => {
    const onUrl = insertLinkSyntax("visit https://example.com now", 6, 25);
    expect(onUrl.value).toBe("visit [链接文字](https://example.com) now");
    expect(onUrl.value.slice(onUrl.selectionStart, onUrl.selectionEnd)).toBe("链接文字");

    const onText = insertLinkSyntax("see Refolio docs", 4, 11);
    expect(onText.value).toBe("see [Refolio](https://) docs");
    expect(onText.value.slice(onText.selectionStart, onText.selectionEnd)).toBe("https://");
  });

  it("applies and toggles headings and line prefixes", () => {
    const h2 = applyHeadingLevel("核心概念", 0, 4, 2);
    expect(h2.value).toBe("## 核心概念");
    const h3 = applyHeadingLevel(h2.value, 0, h2.value.length, 3);
    expect(h3.value).toBe("### 核心概念");
    const plain = applyHeadingLevel(h3.value, 0, h3.value.length, 3);
    expect(plain.value).toBe("核心概念");

    const quoted = toggleLinePrefix("第一行\n第二行", 0, 7, "quote");
    expect(quoted.value).toBe("> 第一行\n> 第二行");
    const unquoted = toggleLinePrefix(quoted.value, 0, quoted.value.length, "quote");
    expect(unquoted.value).toBe("第一行\n第二行");

    const tasks = toggleLinePrefix("步骤一\n步骤二", 0, 7, "task");
    expect(tasks.value).toBe("- [ ] 步骤一\n- [ ] 步骤二");
  });

  it("wraps selection into Callout, CodeBlock, MathBlock and inserts GFM table", () => {
    const callout = insertOrWrapCallout("前言\n重点内容", 3, 7, "warning");
    expect(callout.value).toContain('<Callout type="warning" title="注意">\n\n重点内容\n\n</Callout>');

    const code = insertOrWrapCodeBlock("const x = 1;", 0, 12, "ts");
    expect(code.value).toContain("```ts\nconst x = 1;\n```");

    const math = insertOrWrapMathBlock("V = IR", 0, 6);
    expect(math.value).toContain("$$\nV = IR\n$$");

    const table = insertTableSnippet("介绍", 2, 2);
    expect(table.value).toContain("| 列 1 | 列 2 | 列 3 |");
    expect(table.value).toContain("| --- | --- | --- |");
  });
});
