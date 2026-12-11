/**
 * A csv block's cells and their threads, in the drawn grid: the amber corner mark on a cell with an open
 * thread, the wash on the cell whose thread is open, a click on a marked cell opening its thread, and the keys
 * a focused cell takes (⌘M to comment, ⌘L to ask Tex), as a .csv sheet's cells do (`../sheet/SheetGrid.tsx`). A
 * click on a marked cell opens its card on a wide pane (`cellCard.ts`); a phone's tap opens the chip instead.
 *
 * The grid is a widget whose cells take their own events (`ignoreEvent`), so these are plain listeners on the
 * editor's content rather than CodeMirror handlers, which never see an event inside a widget. The marks are
 * classes laid on the drawn cells after each draw, in the measure cycle's write phase, so a redraw of the
 * grid never leaves a stale one.
 */

import { ViewPlugin, type EditorView, type PluginValue, type ViewUpdate } from "@codemirror/view";
import { drawnGrids, focusCell } from "../livePreview/gridDom";
import { cellKey, markedCells } from "../sheet/cellNotes";
import { csvCellRuns, csvCellUi, fenceThreads, openCell, openCsvCell } from "./cellThreads";

/** A focused or clicked cell of a csv block: its grid, where its fence starts, and the cell by row and column name. */
export interface CsvCellAt {
  wrap: HTMLElement;
  cell: HTMLElement;
  fence: number;
  row: number;
  column: string;
}

/** The drawn grid's column names, in order: its header cells' text. */
function columnNames(wrap: HTMLElement): string[] {
  const grid = drawnGrids.get(wrap)?.grid;
  return grid ? grid.header.map((runs) => runs.map((run) => run.text).join("")) : [];
}

/** The csv block's body cell an element is in, or null (a header, a pipe table, anything else). */
export function csvCellOf(target: EventTarget | null): CsvCellAt | null {
  if (!(target instanceof Element)) return null;
  const cell = target.closest<HTMLElement>("td.cm-lp-grid-cell");
  const wrap = cell?.closest<HTMLElement>(".cm-lp-grid-fence") ?? null;
  if (cell === null || wrap === null) return null;
  const drawn = drawnGrids.get(wrap);
  const row = Number(cell.dataset.lpRow);
  const index = Number(cell.dataset.lpColumn);
  if (drawn === undefined || !Number.isInteger(row) || row < 0 || !Number.isInteger(index)) return null;
  const column = columnNames(wrap)[index];
  return column === undefined ? null : { wrap, cell, fence: drawn.grid.from, row, column };
}

/** The drawn cell of a block's grid, by its fence and the cell's row and column name. */
export function csvCellNode(view: EditorView, fence: number, row: number, column: string): HTMLElement | null {
  for (const wrap of view.contentDOM.querySelectorAll<HTMLElement>(".cm-lp-grid-fence")) {
    if (drawnGrids.get(wrap)?.grid.from !== fence) continue;
    const index = columnNames(wrap).indexOf(column);
    return index < 0 ? null : wrap.querySelector<HTMLElement>(`td[data-lp-row="${row}"][data-lp-column="${index}"]`);
  }
  return null;
}

/** Put the caret back in a cell, as Esc on its card does. */
export function refocusCell(view: EditorView, fence: number, row: number, column: string): void {
  const cell = csvCellNode(view, fence, row, column);
  const wrap = cell?.closest<HTMLElement>(".cm-lp-grid-fence") ?? null;
  if (cell === null || wrap === null) return;
  focusCell(wrap, row, Number(cell.dataset.lpColumn), "end");
}

export const MARKED = "cm-lp-csv-marked";
const OPENED = "cm-lp-csv-opened";

class CellMarks implements PluginValue {
  private readonly onKeydown = (event: KeyboardEvent) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
    const key = event.key.toLowerCase();
    if (key !== "m" && key !== "l") return;
    const at = csvCellOf(event.target);
    if (at === null) return;
    if (openCell(this.view, at.fence, at.row, at.column, key === "l")) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  constructor(private readonly view: EditorView) {
    view.contentDOM.addEventListener("keydown", this.onKeydown, true);
    this.paint();
  }

  update(update: ViewUpdate) {
    if (
      update.docChanged ||
      update.viewportChanged ||
      update.startState.field(csvCellUi) !== update.state.field(csvCellUi) ||
      update.startState.field(csvCellRuns) !== update.state.field(csvCellRuns)
    ) {
      this.paint();
    }
  }

  destroy() {
    this.view.contentDOM.removeEventListener("keydown", this.onKeydown, true);
  }

  private paint() {
    this.view.requestMeasure({
      key: this,
      read: () => null,
      write: () => {
        const state = this.view.state;
        const open = state.field(csvCellUi);
        for (const wrap of this.view.contentDOM.querySelectorAll<HTMLElement>(".cm-lp-grid-fence")) {
          const drawn = drawnGrids.get(wrap);
          if (drawn === undefined) continue;
          const fence = drawn.grid.from;
          const marked = markedCells(fenceThreads(state, fence));
          const names = columnNames(wrap);
          for (const cell of wrap.querySelectorAll<HTMLElement>("td.cm-lp-grid-cell")) {
            const row = Number(cell.dataset.lpRow);
            const column = names[Number(cell.dataset.lpColumn)] ?? "";
            cell.classList.toggle(MARKED, marked.has(cellKey(row, column)));
            cell.classList.toggle(OPENED, open !== null && open.fence === fence && open.row === row && open.column === column);
          }
        }
      },
    });
  }
}

/** The marks, the wash and the keys. Installed with the comments (`../comments/extension.ts`). */
export const csvCellMarks = [csvCellUi, csvCellRuns, ViewPlugin.fromClass(CellMarks)];

export { openCsvCell };
