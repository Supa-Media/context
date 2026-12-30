/**
 * The keys somebody writing by hand presses without thinking: Enter, Tab,
 * Backspace, Delete and the arrows, where a list, a heading, a quote or a code
 * block makes the plain answer the wrong one.
 *
 * Bound ahead of `@codemirror/lang-markdown`'s own Enter and Backspace, which
 * are written for an editor that shows its source. Here a bullet is drawn and
 * its `- ` is not on screen, so a key that acts on those characters reads as
 * the note coming apart. Anything not decided here falls through to them.
 *
 * Shared by the web editor and the iOS guest, through `editorSetup.ts`.
 */

import { formattedClipboard } from "./clipboard";
import { ChangeSet, EditorSelection, EditorState, Prec, type Extension } from "@codemirror/state";
import { indentLess, indentMore } from "@codemirror/commands";
import { deleteMarkupBackward } from "@codemirror/lang-markdown";
import { keymap, type Command } from "@codemirror/view";
import { hiddenMarksIn, symbolsHidden } from "../livePreview/symbols";
import { caretPlace } from "./caretPlace";
import { keepStyles } from "./keepStyles";
import { blockAt, inCode, itemAt, itemReader, quoteWords, wordsStart } from "./lineOpening";
import { countsUp, itemLine, renumber, shiftItems, type ItemLine } from "./listLines";
import { lineChanges, listText } from "./listText";
import { caretLine } from "./closeStyles";
import { edit, enterAnywhere, leaveQuote, outerQuote, softBreak } from "./enterKeys";

/* ---------------------------------- lists --------------------------------- */

/**
 * Tab and Shift-Tab on list items: one level in or out, children coming along
 * and the numbers put right. Unhandled outside a list, so Tab still moves to
 * the next control there; swallowed in one that cannot move, so it does not,
 * unless the note is only being read.
 */
export function nestItems(inward: boolean): Command {
  return (view) => {
    const { state } = view;
    const { main, ranges } = state.selection;
    if (ranges.length !== 1) return false;
    const from = state.doc.lineAt(main.from);
    const to = state.doc.lineAt(main.to);
    if (!inList(state, main.from) || !inList(state, main.to)) return false;
    // In a block of code under an item, the code moves and the item stays.
    if (state.readOnly) return false;
    if (inCode(state, from) && inCode(state, to)) return (inward ? indentMore : indentLess)(view) || true;
    const { first, lines } = listText(state, from.number);
    const last = Math.min(to.number - first, lines.length - 1);
    // On an item's second line, it is the item that moves.
    let start = from.number - first;
    while (start > 0 && itemLine(lines[start]!) === null) start -= 1;
    const changes = lineChanges(state, first, lines, shiftItems(lines, start, last, inward));
    if (changes.length > 0) {
      const set = ChangeSet.of(changes, state.doc.length);
      edit(view, { changes: set, selection: state.selection.map(set, 1) });
    }
    return true;
  };
}

function inList(state: EditorState, at: number): boolean {
  return itemAt(state, state.doc.lineAt(at)) !== null || blockAt(state, at, ["ListItem"]) !== null;
}

/* --------------------------- Backspace and Delete ------------------------- */

/**
 * Backspace at the start of an item's or a quote's words. A nested item comes
 * out a level; one at the margin becomes ordinary words. It never joins the
 * line above with the marker still in it, which is what deleting the character
 * before a bullet that is drawn as one object used to do.
 *
 * Only while the marker is an object: with Show Markdown on it is characters,
 * and each is there to be deleted. So for the rest of this section and the next.
 */
const unmark: Command = (view) => {
  const { state } = view;
  const caret = caretLine(state);
  if (caret === null || state.readOnly || !symbolsHidden(state)) return false;
  const { line, offset } = caret;
  const item = itemAt(state, line);
  if (item !== null && offset > 0 && offset <= item.wordsFrom && offset >= item.markerFrom) {
    if (item.space !== "") return nestItems(false)(view);
    return edit(view, {
      changes: { from: line.from + item.markerFrom, to: line.from + item.wordsFrom },
      selection: { anchor: line.from + item.markerFrom },
    });
  }
  const quote = quoteWords(state, line);
  if (quote !== null && offset === quote) {
    // Quoted code joins the line above, which is still both.
    if (inCode(state, line)) return edit(view, { changes: { from: line.from - 1, to: caret.at } });
    if (line.text.slice(quote).trim() === "") return leaveQuote(view, line, quote);
    const outer = outerQuote(line.text.slice(0, quote));
    const above = line.number > 1 ? quoteWords(state, state.doc.line(line.number - 1)) : null;
    const insert = (above === null ? "" : outer.trimEnd() + state.lineBreak) + outer;
    return edit(view, { changes: { from: line.from, to: caret.at, insert }, selection: { anchor: line.from + insert.length } });
  }
  return false;
};

/** Delete at the end of a line brings up the next line's words, not its marker. */
const joinNext: Command = (view) => {
  const { state } = view;
  const caret = caretLine(state);
  if (caret === null || state.readOnly || !symbolsHidden(state)) return false;
  const { line } = caret;
  // The end of a line's last letter is its end, whatever marks close after it.
  let at = caret.at;
  for (const mark of hiddenMarksIn(state, at, line.to)) if (mark.from <= at) at = Math.max(at, mark.to);
  if (at !== line.to || line.number === state.doc.lines || line.text.trim() === "") return false;
  const next = state.doc.line(line.number + 1);
  const words = wordsStart(state, next);
  if (words === 0 && at === caret.at) return false;
  // As a selection of them is deleted, so marks that meet at the join are put right (`keepStyles.ts`).
  view.dispatch({ changes: { from: at, to: next.from + words }, selection: { anchor: at }, scrollIntoView: true, userEvent: "delete.selection" });
  return true;
};

/** Delete to the start of the line, as far as an item's words go. */
const deleteToWords: Command = (view) => {
  const { state } = view;
  const caret = caretLine(state);
  if (caret === null || state.readOnly || !symbolsHidden(state)) return false;
  const { at, line, offset } = caret;
  const item = itemAt(state, line);
  if (item === null) return false;
  if (offset <= item.wordsFrom) return unmark(view);
  const start = view.moveToLineBoundary(state.selection.main, false).head;
  if (start > line.from + item.wordsFrom) return false;
  return edit(view, { changes: { from: line.from + item.wordsFrom, to: at } });
};

/* -------------------------------- the caret ------------------------------- */

/** Left from the start of an item's words goes to the line above, not behind the bullet. */
function leftOfWords(extend: boolean): Command {
  return ({ state, dispatch }) => {
    const { main, ranges } = state.selection;
    if (ranges.length !== 1 || (!extend && !main.empty) || !symbolsHidden(state)) return false;
    const line = state.doc.lineAt(main.head);
    const item = itemAt(state, line);
    if (item === null || main.head !== line.from + item.wordsFrom || line.number === 1) return false;
    const head = line.from - 1;
    dispatch(state.update({ selection: { anchor: extend ? main.anchor : head, head }, scrollIntoView: true, userEvent: "select" }));
    return true;
  };
}

/**
 * A caret put behind an item's bullet, number or checkbox goes to the start of
 * its words: Home, a click on the bullet, an arrow from the line above. Typing
 * behind it turned `- one` into `x- one`, and the item into a paragraph.
 *
 * A selection that began in the words stops there too, so Shift-Home and a
 * letter replaces the words and keeps the bullet. One that comes from another
 * line still takes the whole item.
 */
const caretInWords = EditorState.transactionFilter.of((transaction) => {
  if (transaction.docChanged || transaction.selection === undefined || !transaction.isUserEvent("select")) return transaction;
  const state = transaction.startState;
  if (!symbolsHidden(state)) return transaction;
  let moved = false;
  const ranges = transaction.selection.ranges.map((range) => {
    const line = state.doc.lineAt(range.head);
    const item = itemAt(state, line);
    if (item === null) return range;
    const words = line.from + item.wordsFrom;
    if (range.head >= words) return range;
    if (!range.empty && (range.anchor < words || range.anchor > line.to)) return range;
    moved = true;
    return range.empty ? EditorSelection.cursor(words, 1) : EditorSelection.range(range.anchor, words);
  });
  if (!moved) return transaction;
  return [transaction, { selection: EditorSelection.create(ranges, transaction.selection.mainIndex), sequential: true }];
});

/* ------------------------------ whole-note rules --------------------------- */

/**
 * A numbered list goes on counting when lines leave it or trade places. Only a
 * list that counted before the edit: one numbered some other way was numbered
 * by hand, and is left alone.
 */
const keepCounting = EditorState.transactionFilter.of((transaction) => {
  const { startState: before, newDoc } = transaction;
  const lines = transaction.docChanged && newDoc.lines < before.doc.lines && transaction.isUserEvent("delete");
  if (!lines && !transaction.isUserEvent("move.line")) return transaction;
  let from = -1;
  transaction.changes.iterChanges((fromA) => {
    if (from === -1) from = fromA;
  });
  if (from === -1) return transaction;
  const was = nearestList(before, before.doc.lineAt(from).number);
  if (was === null || !countsUp(was.lines)) return transaction;
  const now = nearestList(transaction.state, newDoc.lineAt(Math.min(from, newDoc.length)).number);
  if (now === null) return transaction;
  const opened = itemLine(was.lines[0]!)?.marker ?? "";
  const start = was.first === now.first && opened.length > 1 ? Number(opened.slice(0, -1)) : undefined;
  const changes = lineChanges({ doc: newDoc }, now.first, now.lines, renumber(now.lines, new Set(), { start }));
  return changes.length === 0 ? transaction : [transaction, { changes, sequential: true }];
});

/** The numbered list on this line or the next, or `null`. */
function nearestList(state: EditorState, number: number): { first: number; lines: string[] } | null {
  const { doc } = state;
  const itemOf = itemReader(state);
  for (const at of [number, number + 1]) {
    if (at <= doc.lines && itemOf(doc.line(at)) !== null) {
      const list = listText(state, at);
      return list.lines.some((line) => /^[ \t>]*\d{1,9}[.)][ \t]/.test(line)) ? list : null;
    }
  }
  return null;
}

/**
 * A list pasted into an empty item of the same kind goes on from it, rather
 * than inside it (`- - one`). Read off the paste itself, not the clipboard
 * filter, which also runs for a drop and cannot say where that lands.
 */
const pasteIntoItem = EditorState.transactionFilter.of((transaction) => {
  if (!transaction.isUserEvent("input.paste")) return transaction;
  const state = transaction.startState;
  const caret = caretLine(state);
  if (caret === null) return transaction;
  const { at, line, offset } = caret;
  const item = itemAt(state, line);
  if (item === null || offset !== item.wordsFrom || line.text.length !== item.wordsFrom) return transaction;
  const pasted: string[] = [];
  transaction.changes.iterChanges((from, to, _from, _to, text) => pasted.push(from === at && to === at ? text.toString() : ""));
  if (pasted.length !== 1) return transaction;
  const text = goingOn(pasted[0]!, item);
  if (text === pasted[0]) return transaction;
  return [transaction, { changes: { from: at, to: at + pasted[0]!.length, insert: text }, selection: { anchor: at + text.length }, sequential: true }];
});

function goingOn(text: string, item: ItemLine): string {
  const [first = "", ...rest] = text.split("\n");
  const pasted = itemLine(first);
  if (pasted === null || pasted.quote !== "" || pasted.marker.length > 1 !== item.marker.length > 1) return text;
  const words = first.slice(item.task || !pasted.task ? pasted.wordsFrom : pasted.wordsFrom - 4);
  const under = rest.map((line) => (line.startsWith(pasted.space) && line.trim() !== "" ? item.quote + item.space + line.slice(pasted.space.length) : line));
  return [words, ...under].join("\n");
}

/** Every rule above. Installed before the Markdown language, whose own keys it answers ahead of. */
export function writingKeys(): Extension {
  return [
    Prec.high(
      keymap.of([
        { key: "Enter", run: enterAnywhere, shift: softBreak },
        { key: "Backspace", run: (view) => unmark(view) || deleteMarkupBackward(view) },
        { key: "Ctrl-Backspace", mac: "Alt-Backspace", run: unmark },
        { mac: "Cmd-Backspace", run: deleteToWords },
        { key: "Delete", run: joinNext },
        { key: "Tab", run: nestItems(true), shift: nestItems(false) },
        { key: "ArrowLeft", run: leftOfWords(false), shift: leftOfWords(true) },
        { key: "Ctrl-ArrowLeft", mac: "Alt-ArrowLeft", run: leftOfWords(false), shift: leftOfWords(true) },
      ]),
    ),
    caretInWords,
    caretPlace(),
    // The last one here is asked first: the letters are settled, then the numbers of what is left.
    keepCounting,
    keepStyles(),
    pasteIntoItem,
    formattedClipboard,
  ];
}
