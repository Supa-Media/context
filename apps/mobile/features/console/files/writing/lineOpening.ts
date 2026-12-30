/**
 * What a line opens with that is drawn as something other than text: a bullet,
 * a number, a checkbox, a heading's `#`, a quote's `>`.
 *
 * Asked of the parsed note rather than the characters alone, so a `- ` inside a
 * code block or the front matter is never taken for a list.
 */

import type { EditorState, Line } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { frontmatterRange } from "../livePreview/frontmatter";
import { itemLine, type ItemLine } from "./listLines";

/** How long a key press may wait for the grammar to reach its line. */
const PARSE_MS = 50;

function treeTo(state: EditorState, at: number): Tree {
  return ensureSyntaxTree(state, Math.min(at + 1, state.doc.length), PARSE_MS) ?? syntaxTree(state);
}

function frontEnd(state: EditorState): number {
  if (state.doc.line(1).text.trimEnd() !== "---") return 0;
  return frontmatterRange(state.doc.toString())?.to ?? 0;
}

const nodeNameAt = (state: EditorState, at: number): string => treeTo(state, at).resolveInner(at, 1).name;

const inFrontmatter = (state: EditorState, line: Line): boolean => line.from < frontEnd(state);

/** `itemAt` for many lines of one note: it reads the front matter once, and waits for the grammar once. */
export function itemReader(state: EditorState): (line: Line) => ItemLine | null {
  let front: number | null = null;
  let tree: Tree | null = null;
  let waited = false;
  return (line) => {
    const item = itemLine(line.text);
    if (item === null || line.from < (front ??= frontEnd(state))) return null;
    const at = line.from + item.markerFrom;
    if (tree === null || (tree.length <= at && !waited)) {
      tree = treeTo(state, line.to);
      waited = tree.length <= at;
    }
    return tree.resolveInner(at, 1).name === "ListMark" ? item : null;
  };
}

/** The list item `line` starts, or `null`. */
export function itemAt(state: EditorState, line: Line): ItemLine | null {
  return itemReader(state)(line);
}

/** The nearest of these blocks that `at` is in, or `null`. */
export function blockAt(state: EditorState, at: number, names: readonly string[]): SyntaxNode | null {
  let node: SyntaxNode | null = treeTo(state, at).resolveInner(at, -1);
  while (node !== null && !names.includes(node.name)) node = node.parent;
  return node;
}

/** Whether the line is one of a block of code's own. */
export function inCode(state: EditorState, line: Line): boolean {
  const code = blockAt(state, line.to, ["FencedCode", "CodeBlock"]);
  return code !== null && state.doc.lineAt(code.from).number < line.number;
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

/** Where the line's words start, after the marker of whatever it is: 0 on an ordinary line. */
export function wordsStart(state: EditorState, line: Line): number {
  return itemAt(state, line)?.wordsFrom ?? headingWords(state, line) ?? quoteWords(state, line) ?? 0;
}
