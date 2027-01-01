/**
 * HTML written into a note, which a page shows as words: a page's Markdown
 * draws no HTML, so `<iframe …>` is printed for visitors to read. Found with
 * the page's own parser, so code shown on purpose (a code block or a
 * `` `span` ``) and embed code that is drawn are never named.
 */

import { parseNote, type Block, type Inline } from "./markdown";

const TAG = new RegExp(
  `<!--|<(?:${[
    "iframe|script|noscript|style|link|meta|div|span|p|a|img|picture|video|audio|source|embed|object|svg|canvas",
    "section|article|header|footer|main|nav|aside|figure|figcaption|blockquote|details|summary|center|font|h[1-6]|br|hr|pre|code",
    "table|thead|tbody|tr|td|th|ul|ol|li|dl|dt|dd|b|i|u|s|strong|em|small|sup|sub|mark|del|ins|kbd",
    "form|label|input|textarea|select|option|button",
  ].join("|")})(?:\\s[^<>]{0,2000})?/?>`,
  "i",
);
/** Code spans inside bold words and links, which the parser leaves as they were typed. */
const CODE_SPAN = /`[^`\n]+`/g;
/** `\<div>`: a bracket meant to be read. */
const ESCAPED_BRACKET = /\\</g;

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
  if (!TAG.test(markdown)) return shown;
  for (const block of parseNote(markdown.replace(ESCAPED_BRACKET, " ")).blocks) {
    for (const runs of runsOf(block)) {
      const words = runs.map((run) => (run.kind === "code" ? " " : run.text.replace(CODE_SPAN, " "))).join("");
      const found = TAG.exec(words)?.[0];
      if (found === undefined) continue;
      shown.push(found.length > 90 ? `${found.slice(0, 90)}…` : found);
      if (shown.length >= most) return shown;
    }
  }
  return shown;
}
