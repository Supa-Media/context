/**
 * HTML written into a note, which a page shows as words: a page's Markdown
 * draws no HTML, so `<iframe …>` is printed for visitors to read. Found with
 * the page's own parser, so code shown on purpose (a code block or a
 * `` `span` ``) and embed code that is drawn are never named.
 */

import { parseNote, type Block, type Inline } from "./markdown";

const TAG =
  /<(?:iframe|script|style|blockquote|div|span|p|a|img|video|audio|source|embed|object|svg|button|form|input|section|article|figure|table|ul|ol|li|h[1-6]|br|hr|center|font|b|i|strong|em)(?:\s[^<>]{0,2000})?\/?>/i;

function runsOf(block: Block): Inline[][] {
  switch (block.kind) {
    case "heading":
    case "paragraph":
    case "quote":
      return [block.content];
    case "bullet":
    case "ordered":
      return block.items;
    case "table":
      return [...block.header, ...block.rows.flat()];
    default:
      return [];
  }
}

/** The start of each tag a visitor would read on the page, at most `most` of them. */
export function rawHtmlShown(markdown: string, most = 3): string[] {
  const shown: string[] = [];
  for (const block of parseNote(markdown).blocks) {
    for (const runs of runsOf(block)) {
      const words = runs.map((run) => (run.kind === "code" ? " " : run.text)).join("");
      const found = TAG.exec(words)?.[0];
      if (found === undefined) continue;
      shown.push(found.length > 90 ? `${found.slice(0, 90)}…` : found);
      if (shown.length >= most) return shown;
    }
  }
  return shown;
}
