/**
 * A drawn grid's DOM: the per-element state that outlives each widget
 * (`drawnGrids`), painting a cell, finding a cell and its current span, and
 * placing a caret or selection inside one.
 *
 * `drawnGrids` is created once, here. Part of the Live Preview extension;
 * `../livePreview.ts` is the facade that re-exports the public names and holds
 * the module map.
 */

import type { TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { encodeCellInput, type CellSpan, type TableRegion } from "../tableEdit";
import type { GridDialect } from "./gridDialect";
import type { CellAlign, CellRun, TableGrid } from "./tableModel";
import type { CommentHighlight } from "../comments/state";
import { typeMark } from "../csvEmbed/typeMark";
import { stopWritingTable } from "./writingTable";

/**
 * Where each drawn grid's own state lives between redraws.
 *
 * A widget object is thrown away and rebuilt on **every** transaction, and its
 * DOM is not: `updateDOM` hands the new widget the old element. So anything a
 * listener needs at event time — which table it belongs to now, which cell was
 * last in — belongs to the element rather than to the widget that made it. A
 * handler that closed over `this.grid` would write the state of the keystroke
 * before last back into the file, which is the bug `ImageRowWidget.rowNow`
 * exists to avoid, one redraw earlier.
 *
 * A `WeakMap` rather than dataset properties because the values are objects,
 * and because nothing here should put editor state in the DOM where a paste of
 * the rendered note would carry it away.
 */
export interface DrawnGrid {
  grid: TableGrid;
  canEdit: boolean;
  /** Drawn in its typing shape, which it can be a moment before `canEdit`. */
  live: boolean;
  /** How this grid's source is read and written: pipes or a csv fence. */
  dialect: GridDialect;
  /** The last cell focused in this grid, for the controls to act on. */
  focused: { row: number; column: number } | null;
}
export const drawnGrids = new WeakMap<HTMLElement, DrawnGrid>();

/**
 * After an edit above a drawn table: where it now is. Its own text did not change, so the element is kept as it was and
 * nothing redraws it, and the offsets its listeners read would be the ones it was drawn with. What was then typed in a
 * cell was looked for in the wrong place, and lost (2026-12-30).
 */
export const movedGrids = EditorView.updateListener.of(({ docChanged, view }) => {
  if (!docChanged) return;
  for (const wrap of view.contentDOM.querySelectorAll<HTMLElement>(".cm-lp-grid")) {
    const drawn = drawnGrids.get(wrap);
    if (drawn === undefined) continue;
    const { grid } = drawn;
    const by = view.posAtDOM(wrap) - grid.from;
    if (by === 0) continue;
    const moved = (spans: ReadonlyArray<CellSpan | null>) => spans.map((span) => span && { from: span.from + by, to: span.to + by });
    drawnGrids.set(wrap, {
      ...drawn,
      grid: { ...grid, from: grid.from + by, to: grid.to + by, headerSpans: moved(grid.headerSpans), rowSpans: grid.rowSpans.map(moved) },
    });
  }
});

/** The header row's own row index. Not `0`: that is the first body row. */
export const HEADER_ROW = -1;

/**
 * One cell's drawn content, replacing whatever was in it.
 *
 * Outside the widget because two things paint a cell: the draw, and a cell
 * losing focus — which has to put the *rendering* back where the source was,
 * and would otherwise need a widget instance it does not have.
 */
export function paintCell(cell: HTMLElement, runs: readonly CellRun[], align: CellAlign, glyph?: string): void {
  cell.replaceChildren();
  cell.classList.remove(
    "cm-lp-grid-empty",
    "cm-lp-grid-source",
    "cm-lp-grid-left",
    "cm-lp-grid-center",
    "cm-lp-grid-right",
  );
  // A csv block's headings sit left over every column, as the sheet's do; only the figures under them align.
  if (align !== null && glyph === undefined) cell.classList.add(`cm-lp-grid-${align}`);

  if (runs.every((run) => run.text.trim() === "" && !run.point)) {
    /*
      A dash rather than nothing — while reading. An empty cell drawn as empty
      is indistinguishable from a column that failed to render, and a reader has
      no way to tell which they are looking at. In an editable grid the cell is
      a box you can click into and the question does not arise, so the dash is
      dropped there by `livePreviewStyles` rather than typed over.
    */
    cell.classList.add("cm-lp-grid-empty");
    return;
  }

  // A csv block's header names its column's type the way the sheet does: `Aa`, `#`, `$`.
  if (glyph !== undefined) {
    cell.append(typeMark(glyph));
  }

  for (const run of runs) {
    if (run.point) {
      const mark = document.createElement("span");
      mark.className = run.className?.includes("cm-cmt-hl-active") ? "cm-cmt-point cm-cmt-point-active" : "cm-cmt-point";
      mark.textContent = "✦";
      mark.setAttribute("aria-hidden", "true");
      if (run.comment) mark.dataset.comment = run.comment;
      cell.append(mark);
      continue;
    }
    // A `\n` is the hard break the author wrote as `<br>`; see `cellRuns`.
    const pieces = run.text.split("\n");
    pieces.forEach((piece, index) => {
      if (index > 0) cell.append(document.createElement("br"));
      if (piece === "") return;
      if (run.className === null) {
        cell.append(document.createTextNode(piece));
        return;
      }
      const span = document.createElement("span");
      span.className = run.className;
      if (run.comment) span.dataset.comment = run.comment;
      span.textContent = piece;
      cell.append(span);
    });
  }
}

/** A focused cell's own characters, with the commented ones still marked. One text node when none are. */
export function paintSource(cell: HTMLElement, source: string, highlights: readonly CommentHighlight[]): void {
  cell.textContent = source;
  // Last first, each cut out of the text before it, so the offsets still to come stay true.
  for (const { id, from, to, className } of [...highlights].sort((a, b) => b.from - a.from)) {
    const text = cell.firstChild;
    if (id === null || text === null || text.nodeType !== 3 || to > (text.textContent ?? "").length) continue;
    const words = (text as Text).splitText(from);
    words.splitText(to - from);
    const span = document.createElement("span");
    span.className = className;
    span.dataset.comment = id;
    words.replaceWith(span);
    span.append(words);
  }
}

const HIGHLIGHTS = ["cm-cmt-hl", "cm-cmt-hl-active", "cm-cmt-hl-resolved"];

/** The marks in a cell being typed in, brought up to date by class alone: moving its nodes would move the caret. */
export function remarkCell(cell: HTMLElement, highlights: readonly CommentHighlight[]): void {
  for (const mark of cell.querySelectorAll<HTMLElement>("[data-comment]")) {
    const now = highlights.find((one) => one.id === mark.dataset.comment);
    const classes = now?.className.split(" ") ?? [];
    for (const name of HIGHLIGHTS) mark.classList.toggle(name, classes.includes(name));
    if (now === undefined) delete mark.dataset.comment;
  }
}

/** The type glyph a drawn header cell wears, when its grid has them (a csv block's). */
export function glyphOf(grid: TableGrid, row: number, column: number): string | undefined {
  if (row !== HEADER_ROW) return undefined;
  const glyphs = (grid as TableGrid & { glyphs?: readonly string[] }).glyphs;
  return glyphs?.[column];
}

/** Which cells of a grid are padding rather than characters, as a signature. */
export function paddingOf(grid: TableGrid): string {
  const row = (spans: ReadonlyArray<CellSpan | null>) =>
    spans.map((span) => (span === null ? "0" : "1")).join("");
  return [row(grid.headerSpans), ...grid.rowSpans.map(row)].join("/");
}

/** The selection inside a cell, as offsets into its text. */
export function cellSelection(cell: HTMLElement): { from: number; to: number } | null {
  const view = cell.ownerDocument.defaultView;
  if (view === null || typeof view.getSelection !== "function") return null;
  const selection = view.getSelection();
  if (selection === null || selection.rangeCount === 0) return { from: 0, to: 0 };
  try {
    const range = selection.getRangeAt(0);
    if (!cell.contains(range.startContainer) || !cell.contains(range.endContainer)) return null;
    const before = cell.ownerDocument.createRange();
    before.selectNodeContents(cell);
    before.setEnd(range.startContainer, range.startOffset);
    const from = before.toString().length;
    return { from, to: from + range.toString().length };
  } catch {
    return null;
  }
}

/**
 * Type into a cell at its caret, for the keys that mean text rather than a
 * command — Shift-Enter, and a paste.
 */
export function insertInCell(cell: HTMLElement, text: string): void {
  const view = cell.ownerDocument.defaultView;
  const selection = view?.getSelection?.() ?? null;
  /*
    The end of the cell when there is no usable caret *in this cell*. A
    selection left somewhere else — another cell, a node a redraw removed —
    is not a caret here, and inserting at it would put the person's break in a
    table they are not looking at. Found by a jsdom suite where one test's
    selection outlived its editor, which is the same thing a stale range is in
    a browser.
  */
  const inside =
    selection !== null &&
    selection.rangeCount > 0 &&
    cell.contains(selection.getRangeAt(0).startContainer);
  if (!inside || selection === null) {
    cell.textContent = (cell.textContent ?? "") + text;
    return;
  }
  try {
    const range = selection.getRangeAt(0);
    range.deleteContents();
    const node = cell.ownerDocument.createTextNode(text);
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
  } catch {
    cell.textContent = (cell.textContent ?? "") + text;
  }
}

/** Put a selection back in a cell, by offsets into the text it now holds. */
export function selectInCell(cell: HTMLElement, from: number, to: number): void {
  const view = cell.ownerDocument.defaultView;
  if (view === null || typeof view.getSelection !== "function") return;
  const selection = view.getSelection();
  // The text is more than one node when some of it is commented on.
  const place = (offset: number): [Node, number] | null => {
    const walker = cell.ownerDocument.createTreeWalker(cell, 4 /* text */);
    let last: Node | null = null;
    for (let left = offset; walker.nextNode() !== null; ) {
      last = walker.currentNode;
      const length = last.textContent?.length ?? 0;
      if (left <= length) return [last, left];
      left -= length;
    }
    return last === null ? null : [last, last.textContent?.length ?? 0];
  };
  const start = place(from);
  const end = place(to);
  if (selection === null || start === null || end === null) return;
  try {
    const range = cell.ownerDocument.createRange();
    range.setStart(...start);
    range.setEnd(...end);
    selection.removeAllRanges();
    selection.addRange(range);
  } catch {
    /* A selection this browser will not place is not a reason to lose the edit. */
  }
}

/** The span of one drawn cell, or `null` where GFM padded the row out. */
export function spanOf(grid: TableGrid, row: number, column: number): CellSpan | null {
  const spans = row === HEADER_ROW ? grid.headerSpans : (grid.rowSpans[row] ?? []);
  return spans[column] ?? null;
}

/** The cell element at these coordinates, in a grid that is already drawn. */
export function cellElement(wrap: HTMLElement, row: number, column: number): HTMLElement | null {
  return wrap.querySelector<HTMLElement>(
    `[data-lp-row="${row}"][data-lp-column="${column}"]`,
  );
}

/**
 * The table this element is drawing, as the document has it **now**.
 *
 * Not the grid the widget was built from: a control can be pressed twice
 * before a redraw, and the second press would plan against the first one's
 * document. The element's stored grid is replaced by `updateDOM` on every
 * transaction, so its `from` is where the table is now, and the tree is read
 * from there.
 */
export function regionOf(view: EditorView, wrap: HTMLElement): TableRegion | null {
  const drawn = drawnGrids.get(wrap);
  if (drawn === undefined) return null;
  return drawn.dialect.regionAt(view.state, drawn.grid.from);
}

/** The current source of one cell, by coordinates rather than by captured span. */
export function cellSpanNow(view: EditorView, wrap: HTMLElement, row: number, column: number): CellSpan | null {
  const drawn = drawnGrids.get(wrap);
  if (drawn === undefined) return null;
  const grid = drawn.dialect.gridAt(view.state, drawn.grid.from);
  if (grid === null) return null;
  return spanOf(grid, row, column);
}

/**
 * Write what a drawn grid asked for, and keep the grid drawn.
 *
 * The note's own caret can be resting at the table's last character, where
 * Escape and typing the table both leave it. `writingTable` reads a change with
 * the caret there as the pipes being typed, so the first letter in a cell used
 * to swap the grid for its source: the cell went, and the rest of the word went
 * nowhere.
 */
export function dispatchPlan(view: EditorView, plan: TransactionSpec | null): boolean {
  if (plan === null) return false;
  if (view.state.readOnly) return false;
  view.dispatch(plan, { effects: stopWritingTable() });
  return true;
}

/** The cell whose own typing is being written to the note, for as long as that takes. */
let typedIn: HTMLElement | null = null;

/** `dispatchPlan` for what was typed in `cell`, whose text the redraw this causes then leaves alone. */
export function writeCell(view: EditorView, cell: HTMLElement, plan: TransactionSpec | null): void {
  typedIn = cell;
  try {
    dispatchPlan(view, plan);
  } finally {
    typedIn = null;
  }
}

/**
 * The cell being typed in, after a change that was not its own typing: somebody else's edit to it, or its table gone
 * and the element handed to the next one. It takes the note's text, or the next letter would write the old words
 * over whatever is there now. The caret stays as near as it can.
 */
export function followNote(view: EditorView, wrap: HTMLElement, cell: HTMLElement, row: number, column: number): void {
  if (cell === typedIn) return;
  const drawn = drawnGrids.get(wrap);
  const span = cellSpanNow(view, wrap, row, column);
  if (drawn === undefined || span === null) return;
  const source = drawn.dialect.cellSource(view.state, span);
  const shown = cell.textContent ?? "";
  // What is typed as `|` is `\|` in the note, so the two are compared, and the caret is counted, as the note has it.
  const { formats } = drawn.dialect;
  const written = formats ? encodeCellInput(shown) : shown;
  if (shown.trim() === source.trim() || written === source) return;
  const caret = cellSelection(cell);
  paintSource(cell, source, drawn.dialect.cellHighlights?.(view.state, span) ?? []);
  if (caret === null) return;
  // Kept beside the characters it was beside: text that came or went before it moves it along.
  let same = 0;
  while (same < Math.min(written.length, source.length) && written[same] === source[same]) same += 1;
  const place = (offset: number) => {
    const at = formats ? encodeCellInput(`${shown.slice(0, offset)}.`).length - 1 : offset;
    return at <= same ? at : Math.max(same, at + source.length - written.length);
  };
  selectInCell(cell, place(caret.from), place(caret.to));
}

/**
 * Put the caret in a cell of the grid drawn for the table at `from`.
 *
 * The one thing outside this file that has to reach inside a grid: something
 * that *makes* a table — the size picker's "4 × 3" — has to leave the person
 * in its first cell, and after this change there is no caret position in the
 * source for it to use. The table's start is the handle, because that is what
 * the command that inserted it knows.
 *
 * Returns whether a cell took the caret, so a caller can keep whatever it was
 * doing before when the grid is not there: a read-only note, or a table the
 * grid refused.
 */
export function focusGridCell(
  view: EditorView,
  from: number,
  row: number,
  column: number,
): boolean {
  const wraps = view.dom.querySelectorAll<HTMLElement>(".cm-lp-grid");
  for (const wrap of wraps) {
    if (drawnGrids.get(wrap)?.grid.from !== from) continue;
    return focusCell(wrap, row, column, "end");
  }
  return false;
}

/** Put the caret in a cell of a grid that is on screen. */
export function focusCell(
  wrap: HTMLElement,
  row: number,
  column: number,
  caret: "start" | "end",
): boolean {
  const cell = cellElement(wrap, row, column);
  if (cell === null || cell.getAttribute("contenteditable") === null) return false;
  /*
    Never let the browser pick the scroll. A cell is often focused straight
    after its table was redrawn (a row or column deleted, a row added), and a
    browser scrolling to an element it has not laid out yet takes the note to
    its top. The cell is brought into view by hand, and only once it has a box.
  */
  cell.focus({ preventScroll: true });
  placeCaret(cell, caret);
  revealCell(cell);
  return true;
}

function revealCell(cell: HTMLElement): void {
  if (typeof cell.getBoundingClientRect !== "function" || typeof cell.scrollIntoView !== "function") return;
  const box = cell.getBoundingClientRect();
  if (box.width === 0 && box.height === 0) return;
  const view = cell.ownerDocument.defaultView;
  const height = view?.innerHeight ?? 0;
  if (box.top >= 0 && box.bottom <= height) return;
  cell.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/**
 * The caret, at one end of a cell.
 *
 * Wrapped in the feature checks rather than assumed: this runs in a WKWebView
 * and in jsdom, and the unit suite mounts no selection at all. A cell that
 * could not place its caret is still focused and still typed into — at
 * whichever end the browser chose — which is worth more than a thrown error
 * inside a keystroke handler.
 */
export function placeCaret(cell: HTMLElement, caret: "start" | "end"): void {
  const view = cell.ownerDocument.defaultView;
  if (view === null || typeof view.getSelection !== "function") return;
  const selection = view.getSelection();
  if (selection === null || typeof cell.ownerDocument.createRange !== "function") return;
  try {
    const range = cell.ownerDocument.createRange();
    range.selectNodeContents(cell);
    range.collapse(caret === "start");
    selection.removeAllRanges();
    selection.addRange(range);
  } catch {
    /* A selection this browser will not place is not a reason to lose the key. */
  }
}

/** Where the caret is in a cell, as an offset into its text. */
export function caretOffset(cell: HTMLElement): number | null {
  const view = cell.ownerDocument.defaultView;
  if (view === null || typeof view.getSelection !== "function") return null;
  const selection = view.getSelection();
  if (selection === null || selection.rangeCount === 0) return null;
  try {
    const range = selection.getRangeAt(0).cloneRange();
    range.selectNodeContents(cell);
    range.setEnd(selection.getRangeAt(0).endContainer, selection.getRangeAt(0).endOffset);
    return range.toString().length;
  } catch {
    return null;
  }
}
