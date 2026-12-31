/**
 * The selection toolbar: a small bar above a selection on a wide pane, with a
 * Comment button and, where Tex is in the note, an Ask Tex button. Each shows
 * its shortcut (⌘M and ⌘L; Ctrl on other systems). Its look is `selectionBar.ts`.
 *
 * It is drawn only when there is something to comment on (`commentableSelection`),
 * the editor has focus, and no comment is being written or open. It is never
 * drawn on a phone: the sheet has its own Comment chip there. The buttons
 * keep the selection (mousedown is prevented), and Escape hides the bar until
 * the selection changes.
 */

import { EditorView, ViewPlugin, type PluginValue, type ViewUpdate } from "@codemirror/view";
import { el } from "./dom";
import { cellAt, cellSelectionBoxes } from "./cellSelection";
import { cellRange, commentableSelection, commentUi, startComment, startTexComment } from "./extension";
import { hasMargin } from "./model";
import { barButtons } from "./selectionBar";
import { texInNoteHost } from "./tex/contract";

/** How far above the selection's start the bar sits. */
const LIFT = 46;
/** The air between a table cell's edge, or a line inside it, and the bar. */
const CELL_GAP = 4;
/** A line this near its cell's edge is against it: the bar then clears the cell's outline too. */
const CELL_PAD = 14;

class SelTool implements PluginValue {
  private readonly node = el("div", "cm-seltool");
  private built: "tex" | "plain" | null = null;
  private dismissed = false;

  private readonly onKeydown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && !this.node.hidden) {
      this.dismissed = true;
      this.node.hidden = true;
    }
  };

  constructor(private readonly view: EditorView) {
    this.node.hidden = true;
    this.node.setAttribute("role", "toolbar");
    this.node.setAttribute("aria-label", "Selection");
    // The bar's buttons never take the selection away.
    this.node.addEventListener("mousedown", (event) => event.preventDefault());
    view.scrollDOM.append(this.node);
    view.contentDOM.addEventListener("keydown", this.onKeydown);
    this.sync();
  }

  update(update: ViewUpdate) {
    const cellChanged = update.startState.field(cellRange) !== update.state.field(cellRange);
    if (update.selectionSet || update.docChanged || cellChanged) this.dismissed = false;
    if (
      cellChanged ||
      update.selectionSet ||
      update.docChanged ||
      update.focusChanged ||
      update.geometryChanged ||
      update.viewportChanged ||
      update.startState.field(commentUi) !== update.state.field(commentUi)
    ) {
      this.sync();
    }
  }

  destroy() {
    this.view.contentDOM.removeEventListener("keydown", this.onKeydown);
    this.node.remove();
  }

  private sync() {
    const view = this.view;
    const state = view.state;
    const focused = view.hasFocus || state.field(cellRange) !== null;
    const range = this.dismissed || !focused || state.field(commentUi).active !== null ? null : commentableSelection(state);
    if (range === null || !hasMargin(view.scrollDOM.clientWidth)) {
      this.node.hidden = true;
      return;
    }
    this.buttons(state.facet(texInNoteHost) !== null);
    this.node.hidden = false;
    view.requestMeasure({
      key: this,
      read: () => this.measure(range.from),
      write: (place) => {
        if (place === null) {
          this.node.hidden = true;
          return;
        }
        this.node.style.top = `${place.top}px`;
        this.node.style.left = `${place.left}px`;
      },
    });
  }

  /** Above the selection's start, clamped inside the pane. */
  private measure(from: number): { top: number; left: number } | null {
    const scroller = this.view.scrollDOM;
    const inCell = cellSelectionBoxes(this.view);
    const start = inCell === null ? this.view.coordsAtPos(from, 1) : inCell[0]!;
    if (!start) return null;
    const box = scroller.getBoundingClientRect();
    const width = this.node.offsetWidth;
    const left = Math.max(0, Math.min(start.left - box.left, scroller.clientWidth - width));
    // Under a table's header the bar would cover the column's name, so there it goes below the words.
    let edge = start.top - LIFT;
    const at = inCell === null ? null : cellAt(this.view, from);
    if (inCell !== null && at !== null) {
      const cell = at.cell.getBoundingClientRect();
      const bottom = inCell[inCell.length - 1]!.bottom;
      edge = at.row === 0
        ? (cell.bottom - bottom < CELL_PAD ? cell.bottom : bottom) + CELL_GAP
        : (start.top - cell.top < CELL_PAD ? cell.top : start.top) - CELL_GAP - this.node.offsetHeight;
    }
    const top = Math.max(0, edge - box.top);
    return { top: top + scroller.scrollTop, left: left + scroller.scrollLeft };
  }

  private buttons(tex: boolean) {
    const kind = tex ? "tex" : "plain";
    if (this.built === kind) return;
    this.built = kind;
    const run = (tool: "comment" | "tex") => (tool === "tex" ? startTexComment : startComment)(this.view);
    this.node.replaceChildren(...barButtons(run, { tex, shortcuts: true }));
  }
}

export const seltool = ViewPlugin.fromClass(SelTool);
