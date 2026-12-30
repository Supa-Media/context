/**
 * Closing the marks round the caret and opening them again after it, for what
 * goes between that they cannot run across: a new paragraph, or pasted lines.
 */

import type { EditorState, Line, TransactionSpec } from "@codemirror/state";
import { inLiteral } from "../emoji/emojiInline";
import { hiddenMarksIn } from "../livePreview/symbols";
import { linksAt, pastStyles, stylesAt } from "./caretPlace";
import { inCode, wordsStart } from "./lineOpening";

/** The caret and its line, or `null` when words are selected or there are several carets. */
export function caretLine(state: EditorState): { at: number; line: Line; offset: number } | null {
  const { ranges, main } = state.selection;
  if (ranges.length !== 1 || !main.empty) return null;
  const line = state.doc.lineAt(main.head);
  return { at: main.head, line, offset: main.head - line.from };
}

/**
 * Before a line is split: a caret at the end of bold words goes after their
 * marks, one before their first letter goes in front of them, and one inside
 * them closes the marks on this line and opens them on
 * the next, a web link's too. Emphasis cannot cross a paragraph, so `**one` over `two**` was two
 * lines of stars.
 */
export function closedStyles(state: EditorState, spaces: "drop" | "keep" = "drop"): TransactionSpec | null {
  const caret = caretLine(state);
  if (caret === null || state.readOnly || inCode(state, caret.line)) return null;
  const { line } = caret;
  // What was deleted can leave two marks read as one, with the caret in it.
  const mark = [...hiddenMarksIn(state, line.from, line.to)].find((each) => each.from < caret.at && each.to > caret.at);
  let at = pastStyles(state, mark?.to ?? caret.at);
  const wiki = [...line.text.matchAll(/\[\[[^[\]]*\]\]/g)].find((each) => line.from + each.index < at && line.from + each.index + each[0].length > at);
  if (wiki !== undefined && !inLiteral(state, at)) at = line.from + wiki.index + wiki[0].length;
  const around = [...stylesAt(state, at), ...linksAt(state, at)].sort((a, b) => b.from - a.from);
  // Before the first letter of one, or after the last, the line splits outside it.
  for (const each of around) {
    if (state.sliceDoc(each.from, at).trim() === "") at = Math.min(at, each.node.from);
    else if (state.sliceDoc(at, each.to).trim() === "") at = Math.max(at, each.node.to);
  }
  const split = around.filter((each) => each.from < at && each.to > at).reverse();
  if (split.length === 0) return at === caret.at ? null : { selection: { anchor: at } };
  const closes = split.map((each) => state.sliceDoc(each.to, each.node.to)).reverse().join("");
  const opens = split.map((each) => state.sliceDoc(each.node.from, each.from)).join("");
  // A space at the split goes, or stays outside the marks: a mark beside one is not a mark.
  const before = state.sliceDoc(line.from, at);
  const after = state.sliceDoc(at, line.to);
  if (line.number > 1 && before.trim() === state.sliceDoc(line.from, line.from + wordsStart(state, line)).trim()) {
    // The first letter of a line the style ran on to: it closes at the end of the line above.
    const above = state.doc.line(line.number - 1);
    return {
      changes: [{ from: above.from + above.text.trimEnd().length, insert: closes }, { from: at, insert: opens }],
      selection: { anchor: at + closes.length },
    };
  }
  const from = at - (before.length - before.trimEnd().length);
  const to = at + (after.length - after.trimStart().length);
  const [left, right] = spaces === "keep" ? [state.sliceDoc(from, at), state.sliceDoc(at, to)] : ["", ""];
  return { changes: { from, to, insert: closes + left + right + opens }, selection: { anchor: from + closes.length + left.length } };
}
