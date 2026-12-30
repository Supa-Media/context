/**
 * Which side of a hidden mark a caret is on, when both look the same.
 *
 * With Show Markdown off, `[[Plan]]` is drawn "Plan", and the places before
 * and after its `]]` are one place on screen. The caret went to the inside one
 * for End, an arrow or a click past the end, so everything typed after a link
 * became part of the link (Dev2, 2026-12-30). Here one rule picks:
 *
 *  - **A link ends where its words end.** The caret goes outside it, at either
 *    end. Going into it to change its name is a step inside, or Backspace.
 *  - **Other formatting goes on at its end and not before its start**, as in
 *    every word processor: a letter added to a bold word is bold. But a space
 *    or a comma typed on coming back to one is after it, so the sentence that
 *    follows is not bold too.
 *  - **After a heading's `#` or a quote's `>`**, never in front of it.
 *
 * And an arrow moves by what is on screen: a hidden mark is not a stop, so one
 * press is always one letter.
 */

import { EditorSelection, EditorState, StateField, findClusterBreak, type Extension } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { hiddenMarksIn, symbolsHidden } from "../livePreview/symbols";

interface Spot {
  /** The first and last place in the text that are this place on screen. */
  readonly from: number;
  readonly to: number;
  /** The one a caret takes. */
  readonly caret: number;
}

const LINE_MARKS = /^[ \t]*(?:(?:#{1,6}(?=[ \t])|>)[ \t]*)+/;

export function spotAt(state: EditorState, at: number): Spot {
  const line = state.doc.lineAt(at);
  const marks = [...hiddenMarksIn(state, line.from, line.to)].filter((mark) => mark.from >= line.from && mark.to <= line.to);
  let from = at;
  let to = at;
  for (let grew = true; grew; ) {
    grew = false;
    for (const mark of marks) {
      if (mark.from > to || mark.to < from || (mark.from >= from && mark.to <= to)) continue;
      from = Math.min(from, mark.from);
      to = Math.max(to, mark.to);
      grew = true;
    }
  }
  if (from === to) return { from, to, caret: at };
  const opening = line.from + (LINE_MARKS.exec(line.text)?.[0].length ?? 0);
  let caret = Math.max(from, Math.min(to, opening));
  let inAddress = false;
  for (const mark of marks.filter((each) => each.from >= caret && each.to <= to).sort((a, b) => a.from - b.from)) {
    const text = state.sliceDoc(mark.from, mark.to);
    if (!inAddress && !text.startsWith("]")) continue;
    caret = mark.to;
    // `](address)` is several marks; the last one is its `)`.
    inAddress = inAddress ? text !== ")" : text === "]" && /[([]/.test(state.sliceDoc(mark.to, mark.to + 1));
  }
  return { from, to, caret };
}

/** The next place on screen from `spot`, one letter on or back, or `null` at the note's end. */
function beyond(state: EditorState, spot: Spot, forward: boolean): number | null {
  const at = forward ? spot.to : spot.from;
  const line = state.doc.lineAt(at);
  if (at === (forward ? line.to : line.from)) {
    const next = forward ? at + 1 : at - 1;
    return next < 0 || next > state.doc.length ? null : next;
  }
  return line.from + findClusterBreak(line.text, at - line.from, forward);
}

const place = EditorState.transactionFilter.of((transaction) => {
  const { startState: state, selection } = transaction;
  if (transaction.docChanged || selection === undefined || selection.ranges.length !== 1) return transaction;
  if (!transaction.isUserEvent("select") || !symbolsHidden(state)) return transaction;
  const range = selection.main;
  const was = state.selection.main;
  let spot = spotAt(state, range.head);
  let head = range.empty ? spot.caret : range.head;
  const arrow = !transaction.isUserEvent("select.pointer") && range.head !== was.head;
  if (arrow && was.head >= spot.from && was.head <= spot.to) {
    const forward = range.head > was.head;
    if (!range.empty || head === was.head || head > was.head !== forward) {
      const next = beyond(state, spot, forward);
      if (next === null) return transaction;
      spot = spotAt(state, next);
      head = range.empty ? spot.caret : next;
    }
  }
  if (head === range.head) return transaction;
  return [transaction, { selection: EditorSelection.single(range.empty ? head : range.anchor, head), sequential: true }];
});

const STYLES = new Set(["StrongEmphasis", "Emphasis", "Strikethrough", "Highlight", "Underline", "InlineCode"]);

/** The styles a caret is in, outermost first, each with where its words start and end. */
export function stylesAt(state: EditorState, at: number): { node: SyntaxNode; from: number; to: number }[] {
  const out: { node: SyntaxNode; from: number; to: number }[] = [];
  const seen = new Set<number>();
  for (const side of [-1, 1] as const) {
    for (let node: SyntaxNode | null = syntaxTree(state).resolveInner(at, side); node !== null; node = node.parent) {
      const { firstChild: open, lastChild: close } = node;
      if (!STYLES.has(node.name) || open === null || close === null || seen.has(node.from)) continue;
      if (at < open.to || at > close.from) continue;
      seen.add(node.from);
      out.push({ node, from: open.to, to: close.from });
    }
  }
  return out.sort((a, b) => a.node.from - b.node.from);
}

/** The web link whose words a caret is among, as `stylesAt` gives a style. */
export function linksAt(state: EditorState, at: number): { node: SyntaxNode; from: number; to: number }[] {
  for (let node: SyntaxNode | null = syntaxTree(state).resolveInner(at, -1); node !== null; node = node.parent) {
    if (node.name !== "Link" || node.getChild("URL") === null) continue;
    const [open, close] = node.getChildren("LinkMark");
    if (open !== undefined && close !== undefined && at >= open.to && at <= close.from) return [{ node, from: open.to, to: close.from }];
  }
  return [];
}

/** After every style whose words end at the caret, only hidden marks between. */
export function pastStyles(state: EditorState, at: number): number {
  const { to } = spotAt(state, at);
  return stylesAt(state, at).reduce((end, style) => (style.node.to <= to ? Math.max(end, style.node.to) : end), at);
}

/** Whether the caret was put where it is, rather than left there by typing. */
const arrived = StateField.define<boolean>({
  create: () => true,
  update: (value, transaction) => (transaction.docChanged ? false : transaction.selection !== undefined ? transaction.isUserEvent("select") : value),
});

const spaceAfter = EditorView.inputHandler.of((view, from, to, text) => {
  const { state } = view;
  if (from !== to || !/^[\s.,;:!?)]$/.test(text) || state.readOnly || state.selection.ranges.length !== 1) return false;
  if (!symbolsHidden(state) || state.field(arrived, false) !== true) return false;
  const past = pastStyles(state, from);
  if (past === from) return false;
  view.dispatch({ changes: { from: past, insert: text }, selection: { anchor: past + text.length }, scrollIntoView: true, userEvent: "input.type" });
  return true;
});

export function caretPlace(): Extension {
  return [arrived, place, spaceAfter];
}
