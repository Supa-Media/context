/**
 * Commenting inside a table drawn in a note.
 *
 * Each cell of a drawn table is a text box of its own (`livePreview/cellEditing.ts`): the editor's selection never
 * holds the words chosen in one, and its keys and clicks never reach the editor. So until 2026-12-30 selecting words
 * in a table offered nothing. This plugin tells the editor what is selected in the cell (`cellRange` in `state.ts`),
 * which the bar, the phone's chip, the keys and the menu then read like any other selection.
 *
 * Pipe tables only. A ```csv block's cells have comments of their own (`csvEmbed/cellMarks.ts`).
 */

import { ViewPlugin, type EditorView, type PluginValue } from "@codemirror/view";
import { cellRangeOf } from "../livePreview/cellComments";
import { HEADER_ROW, cellSelection, cellSpanNow, drawnGrids, spanOf } from "../livePreview/gridDom";
import { cellRange, commentUi, setActiveThread, setCellRange } from "./state";

export interface NoteCell {
  wrap: HTMLElement;
  cell: HTMLElement;
  row: number;
  column: number;
}

const PIPE_GRID = ".cm-lp-grid-plain";

function noteCellOf(target: EventTarget | null): NoteCell | null {
  if (!(target instanceof Element)) return null;
  const cell = target.closest<HTMLElement>("[data-lp-row][data-lp-column]");
  const wrap = cell?.closest<HTMLElement>(PIPE_GRID) ?? null;
  if (cell === null || wrap === null) return null;
  return { wrap, cell, row: Number(cell.dataset.lpRow), column: Number(cell.dataset.lpColumn) };
}

/** The drawn cell that holds a place in the note, or null: outside a table, or in one that is off the screen. */
export function cellAt(view: EditorView, pos: number): NoteCell | null {
  for (const wrap of view.contentDOM.querySelectorAll<HTMLElement>(PIPE_GRID)) {
    const grid = drawnGrids.get(wrap)?.grid;
    if (grid === undefined) continue;
    if (pos < grid.from || pos > grid.to) continue;
    for (let row = HEADER_ROW; row < grid.rows.length; row += 1) {
      for (let column = 0; column < grid.header.length; column += 1) {
        const span = spanOf(grid, row, column);
        if (span === null || pos < span.from || pos > span.to) continue;
        const cell = wrap.querySelector<HTMLElement>(`[data-lp-row="${row}"][data-lp-column="${column}"]`);
        return cell === null ? null : { wrap, cell, row, column };
      }
    }
  }
  return null;
}

/** Where a comment's words are on the screen: the editor's answer, or in a table the words in their cell. */
export function wordsBox(view: EditorView, pos: number, thread: string | null): { top: number; bottom: number; left: number } | null {
  const at = cellAt(view, pos);
  if (at === null) return view.coordsAtPos(pos, 1);
  const marked = at.cell.querySelector(thread === null ? ".cm-cmt-hl-active" : `[data-comment="${CSS.escape(thread)}"]`);
  return (marked ?? at.cell).getBoundingClientRect();
}

/** The boxes of the words selected in a cell, first line to last, or null when nothing is. */
export function cellSelectionBoxes(view: EditorView): DOMRect[] | null {
  if (view.state.field(cellRange) === null) return null;
  const selection = view.dom.ownerDocument.defaultView?.getSelection();
  if (!selection || selection.rangeCount === 0) return null;
  const boxes = [...selection.getRangeAt(0).getClientRects()];
  return boxes.length === 0 ? null : boxes;
}

/** What is selected in the focused cell (its caret counts, as an empty range), or null outside a cell. */
function selectedInCell(view: EditorView): { from: number; to: number } | null {
  const at = noteCellOf(view.dom.ownerDocument.activeElement);
  if (at === null || !view.contentDOM.contains(at.cell)) return null;
  const selected = cellSelection(at.cell);
  const span = cellSpanNow(view, at.wrap, at.row, at.column);
  if (selected === null || span === null) return null;
  return cellRangeOf(view.state, span, at.cell.textContent ?? "", selected.from, selected.to);
}

type Start = (view: EditorView, range: { from: number; to: number }) => boolean;

export function cellComments(start: { comment: Start; tex: Start }) {
  class CellComments implements PluginValue {
    private readonly doc: Document;

    private readonly onSelection = () => {
      const now = selectedInCell(this.view);
      const range = now === null || now.from === now.to ? null : now;
      const held = this.view.state.field(cellRange);
      if (held?.from === range?.from && held?.to === range?.to) return;
      this.view.dispatch({ effects: setCellRange.of(range) });
    };

    /** ⌘M and ⌘L, which the editor's own keymap never hears from inside a cell. */
    private readonly onKeydown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey) return;
      const key = event.key.toLowerCase();
      // ⌘⌥M is the older chord, kept; on a Mac ⌥ changes the letter, so its key is read by place.
      const comment = event.altKey ? event.code === "KeyM" : key === "m";
      if (!comment && (event.altKey || key !== "l")) return;
      if (noteCellOf(event.target) === null) return;
      event.preventDefault();
      event.stopPropagation();
      const range = selectedInCell(this.view);
      if (range !== null) (comment ? start.comment : start.tex)(this.view, range);
    };

    /** A press on commented words opens their thread, and one anywhere else in a table puts the open one away. */
    private readonly onClick = (event: MouseEvent) => {
      if (noteCellOf(event.target) === null) return;
      // The end of a drag that chose some words is not a press on them.
      if (this.view.state.field(cellRange) !== null) return;
      const id = (event.target as Element).closest("[data-comment]")?.getAttribute("data-comment") ?? null;
      if (this.view.state.field(commentUi).active !== id) this.view.dispatch({ effects: setActiveThread.of(id) });
    };

    constructor(private readonly view: EditorView) {
      this.doc = view.dom.ownerDocument;
      this.doc.addEventListener("selectionchange", this.onSelection);
      view.contentDOM.addEventListener("focusout", this.onFocusOut);
      view.contentDOM.addEventListener("keydown", this.onKeydown, true);
      view.contentDOM.addEventListener("click", this.onClick);
    }

    /** Out of the cell. Told a moment later: a cell also loses focus in the middle of an editor's own update. */
    private readonly onFocusOut = () => queueMicrotask(() => {
      if (this.view.dom.isConnected) this.onSelection();
    });

    destroy() {
      this.doc.removeEventListener("selectionchange", this.onSelection);
      this.view.contentDOM.removeEventListener("focusout", this.onFocusOut);
      this.view.contentDOM.removeEventListener("keydown", this.onKeydown, true);
      this.view.contentDOM.removeEventListener("click", this.onClick);
    }
  }
  return ViewPlugin.fromClass(CellComments);
}
