/**
 * The blocks a fence can open: what typing ```` ``` ```` offers.
 *
 * Dev, 2026-12-11: "when I type ``` only "form" shows up as one of the
 * options, when I know there are so many other types of blocks that can be
 * added into the page". The fence offer used to be the form starter alone,
 * because it was written for forms (`formComplete.ts`). This is every fence
 * the note editor draws as something other than code, each with a starter
 * that draws as it stands, so picking one shows the block rather than a
 * blank fence somebody then has to learn the grammar of.
 *
 * Only blocks a person writes are here. `mail` is a log the app keeps, and
 * `cast` and `join` belong to a website's homepage (`docs/decisions/websites.md`),
 * so offering them in an ordinary note offers something that means nothing
 * there. `__tests__/fenceBlocks.test.ts` holds that every starter is a block
 * its own parser accepts.
 */

import { FORM_FENCE_LANG } from "../../../../mcp/src/forms.js";
import { LIST_FENCE_LANG } from "../../../../mcp/src/lists/grammar.js";
import { CSV_FENCE_LANG } from "./csvEmbed/fence";
import { MERMAID_TAG } from "./livePreview/diagram";
import { HTML_PREVIEW_TAG } from "./livePreview/htmlPreview";
import { HTML_BLOCK_TAG } from "@context/shared/src/htmlMocks.cjs";

export interface FenceBlock {
  /** The info-string word. */
  readonly lang: string;
  /** What the block is, in a few words, shown beside it in the list. */
  readonly detail: string;
  /** The rest of the opening line after the word, such as ` height=160`. */
  readonly info?: string;
  /** The body written under the opening line, without a closing fence. */
  readonly body: string;
  /** Where in `body` the caret lands; its end when absent. */
  readonly caret?: number;
}

const FORM_BODY = `id: feedback
responses: feedback-responses.md
layout: table
submit: member
edit_own: true
show_responses: false
votes: named
fields:
  - { name: summary, type: line, max: 120, required: true }
  - { name: detail, type: text, max: 2000 }`;

const HTML_BODY = `<div style="font:14px system-ui;padding:16px">
  <b>Hello</b>, this box is drawn from the HTML in this block.
</div>`;

/** In the order they are read: the most written first. */
export const FENCE_BLOCKS: readonly FenceBlock[] = [
  { lang: CSV_FENCE_LANG, detail: "a table from comma-separated rows", body: "name,status\nFirst row,open\nSecond row,done" },
  { lang: FORM_FENCE_LANG, detail: "a form people can fill in", body: FORM_BODY },
  { lang: LIST_FENCE_LANG, detail: "a live list of a folder’s notes", body: "from: ", caret: "from: ".length },
  { lang: MERMAID_TAG, detail: "a diagram: flowchart, sequence, timeline", body: "flowchart LR\n  A[Start] --> B[Finish]" },
  { lang: HTML_PREVIEW_TAG, detail: "a chart or mock drawn from HTML", info: " height=160", body: HTML_BODY },
  { lang: HTML_BLOCK_TAG, detail: "your own HTML and CSS, scripts off", info: " height=160", body: HTML_BODY },
];

/**
 * What picking `block` writes after the backticks, and how far back from the
 * end the caret goes.
 *
 * `close` is the closing fence to add — the same backticks or tildes the
 * opening line used — or `null` for none. A fence typed on a fresh line has none yet,
 * and an unclosed fence turns the rest of the note into code until somebody
 * closes it; a fence being renamed already has its body and closer below, so
 * the caller asks for one only on a fresh line (see `formSpotAt`).
 */
export function fenceStarter(block: FenceBlock, close: string | null): { insert: string; caretBack: number } {
  const opening = `${block.lang}${block.info ?? ""}\n`;
  const tail = close === null ? "" : `\n${close}`;
  const insert = `${opening}${block.body}${tail}`;
  const caretInBody = block.caret ?? block.body.length;
  return { insert, caretBack: block.body.length - caretInBody + tail.length };
}
