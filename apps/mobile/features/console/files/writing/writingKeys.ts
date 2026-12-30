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

import {
  ChangeSet,
  EditorSelection,
  EditorState,
  Prec,
  type Extension,
  type Line,
  type Text,
  type TransactionSpec,
} from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import { deleteMarkupBackward, insertNewlineContinueMarkupCommand } from "@codemirror/lang-markdown";
import { EditorView, keymap, type Command } from "@codemirror/view";
import { frontmatterRange } from "../livePreview/frontmatter";
import { headingWords, itemAt, quoteWords } from "./lineOpening";
import { columns, countsUp, itemLine, renumber, shiftItems, type ItemLine } from "./listLines";
import { lineChanges, listText } from "./listText";

/** The caret and its line, or `null` when words are selected or there are several carets. */
function caretLine(state: EditorState): { at: number; line: Line; offset: number } | null {
  const { ranges, main } = state.selection;
  if (ranges.length !== 1 || !main.empty) return null;
  const line = state.doc.lineAt(main.head);
  return { at: main.head, line, offset: main.head - line.from };
}

/*
  `input` rather than `delete` for every edit here: `symbols.ts` reads a
  `delete` beside the caret as one letter being removed and moves it onto the
  nearest letter on screen, which is right for a letter and not for a bullet.
*/
function edit(view: EditorView, spec: TransactionSpec): true {
  view.dispatch({ ...spec, scrollIntoView: true, userEvent: "input" });
  return true;
}

/* ---------------------------------- lists --------------------------------- */

/**
 * Tab and Shift-Tab on list items: one level in or out, children coming along
 * and the numbers put right. Unhandled outside a list, so Tab still moves to
 * the next control there; swallowed in one that cannot move, so it does not.
 */
export function nestItems(inward: boolean): Command {
  return (view) => {
    const { state } = view;
    const { main, ranges } = state.selection;
    if (ranges.length !== 1) return false;
    const from = state.doc.lineAt(main.from);
    const to = state.doc.lineAt(main.to);
    if (!inList(state, main.from) || !inList(state, main.to)) return false;
    if (state.readOnly) return true;
    const { first, lines } = listText(state.doc, from.number);
    const last = Math.min(to.number - first, lines.length - 1);
    // On an item's second line, it is the item that moves.
    let start = from.number - first;
    while (start > 0 && itemLine(lines[start]!) === null) start -= 1;
    const changes = lineChanges(state.doc, first, lines, shiftItems(lines, start, last, inward));
    if (changes.length > 0) {
      const set = ChangeSet.of(changes, state.doc.length);
      edit(view, { changes: set, selection: state.selection.map(set, 1) });
    }
    return true;
  };
}

function inList(state: EditorState, at: number): boolean {
  if (itemAt(state, state.doc.lineAt(at)) !== null) return true;
  for (let node: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null = syntaxTree(state).resolveInner(at, -1); node !== null; node = node.parent) {
    if (node.name === "ListItem") return true;
  }
  return false;
}

/** The next item's opening, for a line that goes on from `item`. */
function nextOpening(item: ItemLine): string {
  const marker = item.marker.length > 1 ? `${Number(item.marker.slice(0, -1)) + 1}${item.marker.slice(-1)}` : item.marker;
  return `${item.quote}${item.space}${marker} ${item.task ? "[ ] " : ""}`;
}

/** The item whose further line this is, with no blank line between, or `null`. */
function itemAbove(state: EditorState, line: Line): ItemLine | null {
  if (line.text.trim() === "" || !/^[ \t]/.test(line.text)) return null;
  for (let number = line.number - 1; number >= 1; number -= 1) {
    const above = state.doc.line(number);
    if (above.text.trim() === "") return null;
    const item = itemAt(state, above);
    if (item === null) continue;
    const words = columns(/^[ \t]*/.exec(line.text)![0]);
    return item.quote === "" && words > columns(item.space) ? item : null;
  }
  return null;
}

/* ---------------------------------- Enter --------------------------------- */

/** Never makes a tight list loose: a second Enter ends it, however short it is. */
const continueMarkup = insertNewlineContinueMarkupCommand({ nonTightLists: false });

const enter: Command = (view) => {
  const { state } = view;
  if (state.readOnly) return false;
  const caret = caretLine(state);
  if (caret === null) return continueMarkup(view);
  const { at, line, offset } = caret;
  const { lineBreak } = state;

  // At the start of a heading's words, the heading goes down a line whole.
  const heading = headingWords(state, line);
  if (heading !== null && offset <= heading && line.text.slice(heading).trim() !== "") {
    if (!hasTextAbove(state, line)) return false;
    return edit(view, { changes: { from: line.from, insert: lineBreak }, selection: { anchor: at + lineBreak.length } });
  }

  const item = itemAt(state, line);
  if (item !== null) {
    // At the start of an item's words, an empty item opens above it.
    if (offset === item.wordsFrom && line.text.slice(offset).trim() !== "") {
      const opening = line.text.slice(0, item.wordsFrom).replace(/\[[xX]\]/, "[ ]");
      const { first, lines } = listText(state.doc, line.number);
      const index = line.number - first;
      const now = renumber([...lines.slice(0, index), opening, nextOpening(item) + line.text.slice(offset), ...lines.slice(index + 1)]);
      const own = now[index + 1]!;
      const words = own.length - (line.text.length - offset);
      const kept = item.task ? own.slice(0, words).replace("[ ] ", line.text.slice(item.wordsFrom - 4, item.wordsFrom)) : own.slice(0, words);
      return edit(view, {
        changes: [
          { from: line.from, to: at, insert: now[index]! + lineBreak + kept },
          ...lineChanges(state.doc, line.number + 1, lines.slice(index + 1), now.slice(index + 2)),
        ],
        selection: { anchor: line.from + now[index]!.length + lineBreak.length + kept.length },
      });
    }
    return continueMarkup(view);
  }

  // An empty quoted line ends the quote, one level at a time.
  const quote = quoteWords(state, line);
  if (quote !== null && line.text.slice(quote).trim() === "") return leaveQuote(view, line, quote);

  if (closeFence(view, line, at)) return true;

  // From an item's second line (Shift-Enter), the next item.
  const above = offset === 0 ? null : itemAbove(state, line);
  if (above !== null) {
    const { first, lines } = listText(state.doc, line.number);
    const index = line.number - first;
    const now = renumber([...lines.slice(0, index), line.text.slice(0, offset).trimEnd(), nextOpening(above) + line.text.slice(offset).trimStart(), ...lines.slice(index + 1)]);
    const opening = nextOpening(above);
    return edit(view, {
      changes: [
        { from: line.from, to: line.to, insert: now[index]! + lineBreak + now[index + 1]! },
        ...lineChanges(state.doc, line.number + 1, lines.slice(index + 1), now.slice(index + 2)),
      ],
      selection: { anchor: line.from + now[index]!.length + lineBreak.length + opening.length },
    });
  }
  return continueMarkup(view);
};

/** A title's own line keeps the ordinary Enter: nothing goes above it (`titleLock.ts`). */
function hasTextAbove(state: EditorState, line: Line): boolean {
  const above = state.doc.sliceString(0, line.from);
  return above.slice(frontmatterRange(above)?.to ?? 0).trim() !== "";
}

/** The quote markers left when the innermost one goes. */
function outerQuote(markers: string): string {
  const outer = markers.replace(/>[ \t]?$/, "");
  return outer.includes(">") ? outer : "";
}

/**
 * Take the innermost `>` off an empty quoted line. A blank line is left between
 * the quote and what follows: words straight under a quote are still quoted.
 */
function leaveQuote(view: EditorView, line: Line, words: number): true {
  const outer = outerQuote(line.text.slice(0, words));
  const above = line.number > 1 ? view.state.doc.line(line.number - 1).text : "";
  const gap = above.trim() === "" ? "" : `${outer.trimEnd()}${view.state.lineBreak}`;
  return edit(view, {
    changes: { from: line.from, to: line.to, insert: gap + outer },
    selection: { anchor: line.from + gap.length + outer.length },
  });
}

/**
 * Enter after a closing fence that the block's own indent pushed over: the
 * fence goes back to the margin its opening is at. Four spaces in, it would not
 * close anything, and the rest of the note would be code.
 */
function closeFence(view: EditorView, line: Line, at: number): boolean {
  const { state } = view;
  const match = /^([ \t]+)(`{3,}|~{3,})[ \t]*$/.exec(line.text);
  if (match === null || at !== line.to) return false;
  let node: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null = syntaxTree(state).resolveInner(line.from + match[1]!.length, -1);
  while (node !== null && node.name !== "FencedCode") node = node.parent;
  if (node === null) return false;
  const opening = state.doc.lineAt(node.from);
  const open = /^([ \t]*)(`{3,}|~{3,})/.exec(opening.text);
  if (opening.number === line.number || open === null) return false;
  if (open[2]![0] !== match[2]![0] || match[2]!.length < open[2]!.length) return false;
  const insert = open[1]! + match[2]! + state.lineBreak + open[1]!;
  return edit(view, { changes: { from: line.from, to: line.to, insert }, selection: { anchor: line.from + insert.length } });
}

/** Shift-Enter: another line of the same item or quote, under its words. */
const softBreak: Command = (view) => {
  const { state } = view;
  const caret = caretLine(state);
  if (caret === null || state.readOnly) return false;
  const { at, line, offset } = caret;
  const item = itemAt(state, line);
  let opening: string;
  if (item !== null && offset >= item.wordsFrom) {
    opening = `${item.quote}${item.space}${" ".repeat(item.marker.length + 1)}`;
  } else {
    const quote = quoteWords(state, line);
    if (quote !== null && offset >= quote) opening = line.text.slice(0, quote);
    else if (itemAbove(state, line) !== null) opening = /^[ \t]*/.exec(line.text)![0];
    else return false;
  }
  const insert = state.lineBreak + opening;
  return edit(view, { changes: { from: at, insert }, selection: { anchor: at + insert.length } });
};

/* --------------------------- Backspace and Delete ------------------------- */

/**
 * Backspace at the start of an item's or a quote's words. A nested item comes
 * out a level; one at the margin becomes ordinary words. It never joins the
 * line above with the marker still in it, which is what deleting the character
 * before a bullet that is drawn as one object used to do.
 */
const unmark: Command = (view) => {
  const { state } = view;
  const caret = caretLine(state);
  if (caret === null || state.readOnly) return false;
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
  if (caret === null || state.readOnly) return false;
  const { at, line } = caret;
  if (at !== line.to || line.number === state.doc.lines || line.text.trim() === "") return false;
  const next = state.doc.line(line.number + 1);
  const words = itemAt(state, next)?.wordsFrom ?? headingWords(state, next) ?? quoteWords(state, next);
  if (words === null) return false;
  return edit(view, { changes: { from: at, to: next.from + words }, selection: { anchor: at } });
};

/** Delete to the start of the line, as far as an item's words go. */
const deleteToWords: Command = (view) => {
  const { state } = view;
  const caret = caretLine(state);
  if (caret === null || state.readOnly) return false;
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
    if (ranges.length !== 1 || (!extend && !main.empty)) return false;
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
  const was = nearestList(before.doc, before.doc.lineAt(from).number);
  const now = nearestList(newDoc, newDoc.lineAt(Math.min(from, newDoc.length)).number);
  if (was === null || now === null || !countsUp(was.lines)) return transaction;
  const opened = itemLine(was.lines[0]!)?.marker ?? "";
  const start = was.first === now.first && opened.length > 1 ? Number(opened.slice(0, -1)) : undefined;
  const changes = lineChanges(newDoc, now.first, now.lines, renumber(now.lines, new Set(), start));
  return changes.length === 0 ? transaction : [transaction, { changes, sequential: true }];
});

/** The numbered list on this line or the next, or `null`. */
function nearestList(doc: Text, number: number): { first: number; lines: string[] } | null {
  for (const at of [number, number + 1]) {
    if (at <= doc.lines && itemLine(doc.line(at).text) !== null) {
      const list = listText(doc, at);
      return list.lines.some((line) => /^[ \t>]*\d{1,9}[.)][ \t]/.test(line)) ? list : null;
    }
  }
  return null;
}

/** A list pasted into an empty item of the same kind goes on from it, rather than inside it (`- - one`). */
const pasteIntoItem = EditorView.clipboardInputFilter.of((text, state) => {
  const caret = caretLine(state);
  if (caret === null) return text;
  const item = itemAt(state, caret.line);
  if (item === null || caret.offset !== item.wordsFrom || caret.line.text.length !== item.wordsFrom) return text;
  const [first = "", ...rest] = text.split(/\r\n?|\n/);
  const pasted = itemLine(first);
  if (pasted === null || pasted.quote !== "" || pasted.marker.length > 1 !== item.marker.length > 1) return text;
  const words = first.slice(item.task || !pasted.task ? pasted.wordsFrom : pasted.wordsFrom - 4);
  const under = rest.map((line) => (line.startsWith(pasted.space) && line.trim() !== "" ? item.quote + item.space + line.slice(pasted.space.length) : line));
  return [words, ...under].join("\n");
});

/** Every rule above. Installed before the Markdown language, whose own keys it answers ahead of. */
export function writingKeys(): Extension {
  return [
    Prec.high(
      keymap.of([
        { key: "Enter", run: enter, shift: softBreak },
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
    keepCounting,
    pasteIntoItem,
  ];
}
