/**
 * What a line opens with that is drawn as something other than text: a bullet,
 * a number, a checkbox, a heading's `#`, a quote's `>`.
 *
 * Asked of the parsed note rather than the characters alone, so a `- ` inside a
 * code block or the front matter is never taken for a list.
 */

import type { EditorState, Line } from "@codemirror/state";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { frontmatterRange } from "../livePreview/frontmatter";
import { itemLine, type ItemLine } from "./listLines";

/** How long a key press may wait for the grammar to reach its line. */
const PARSE_MS = 50;

function nodeNameAt(state: EditorState, at: number): string {
  const tree = ensureSyntaxTree(state, Math.min(at + 1, state.doc.length), PARSE_MS) ?? syntaxTree(state);
  return tree.resolveInner(at, 1).name;
}

function inFrontmatter(state: EditorState, line: Line): boolean {
  if (state.doc.line(1).text.trimEnd() !== "---") return false;
  const front = frontmatterRange(state.doc.toString());
  return front !== null && line.from < front.to;
}

/** The list item `line` starts, or `null`. */
export function itemAt(state: EditorState, line: Line): ItemLine | null {
  const item = itemLine(line.text);
  if (item === null || inFrontmatter(state, line)) return null;
  return nodeNameAt(state, line.from + item.markerFrom) === "ListMark" ? item : null;
}

/** Where a heading's words start in the line, or `null` for a line that is not one. */
export function headingWords(state: EditorState, line: Line): number | null {
  const match = /^ {0,3}#{1,6}[ \t]/.exec(line.text);
  if (match === null || inFrontmatter(state, line)) return null;
  return nodeNameAt(state, line.from + line.text.indexOf("#")) === "HeaderMark" ? match[0].length : null;
}

/** Where a quoted line's words start, or `null` for a line that is not quoted. */
export function quoteWords(state: EditorState, line: Line): number | null {
  const match = /^(?: {0,3}>[ \t]?)+/.exec(line.text);
  if (match === null || inFrontmatter(state, line)) return null;
  return nodeNameAt(state, line.from + line.text.indexOf(">")) === "QuoteMark" ? match[0].length : null;
}
