/**
 * A csv block's cell comments where there is no room for cards: a phone, the iOS app's web view, or a thin
 * pane (mock step 5, approved by Dev on 2026-12-11).
 *
 *  - **The chip** sits 6px under the focused cell: "Comment", or "2 comments" on a cell with a thread. It is
 *    the note's own floating chip (`.cm-cmt-float`), and it hides once the cell is typed in.
 *  - **The sheet** is the note's phone comment sheet, filled as a .csv sheet's cell fills it
 *    (`../sheet/cellSheetDom.ts`): the cell's value as its title, "Supplier · row 3" under it, the thread,
 *    Resolve and Reply.
 *
 * The placement is the note's sheet's (`../comments/sheet.ts`): fixed to the screen in a browser, and under the
 * block, scrolling with it, in the iOS app's web view, whose page is as tall as its note.
 */

import { ViewPlugin, type EditorView, type PluginValue, type ViewUpdate } from "@codemirror/view";
import { button, carryOver, el } from "../comments/dom";
import { hasMargin, mayDelete, messages } from "../comments/model";
import type { CardActions, CardModel } from "../comments/popoverDom";
import { commentHost } from "../comments/extension";
import { TEX_AUTHOR, texInNoteHost } from "../comments/tex/contract";
import { threadById, threadOn } from "../sheet/cellNotes";
import { fillCellSheet } from "../sheet/cellSheetDom";
import { csvCellNode, csvCellOf, type CsvCellAt } from "./cellMarks";
import {
  canCommentOnCells,
  cellContext,
  cellValue,
  csvCellRuns,
  csvCellUi,
  fenceThreads,
  openCell,
  openCsvCell,
  removeOnCell,
  resolveOnCell,
  sendOnCell,
  type OpenCsvCell,
} from "./cellThreads";

/** How far under the cell the chip sits. */
const CHIP_GAP = 6;

export type CellSheetPlacement = "viewport" | "inline";

class CellSheet implements PluginValue {
  private readonly chip: HTMLButtonElement;
  private readonly layer: HTMLDivElement;
  private readonly panel: HTMLDivElement;
  private signature: string | null = null;
  private focused: CsvCellAt | null = null;
  /** The cell the chip was pressed on: on a phone the tap can move the caret before the click arrives. */
  private pressed: CsvCellAt | null = null;
  private typing = false;
  private destroyed = false;
  private readonly actions: CardActions;
  private readonly home: HTMLElement;

  private readonly onFocusIn = (event: FocusEvent) => {
    const at = csvCellOf(event.target);
    if (at !== null && at.cell !== this.focused?.cell) this.typing = false;
    this.focused = at;
    this.sync();
  };
  private readonly onFocusOut = () => {
    this.focused = null;
    this.sync();
  };
  private readonly onInput = (event: Event) => {
    if (csvCellOf(event.target) === null) return;
    this.typing = true;
    this.sync();
  };

  constructor(
    private readonly view: EditorView,
    private readonly placement: CellSheetPlacement,
  ) {
    this.actions = {
      send: (body) => sendOnCell(this.view, body),
      close: () => this.close(),
      resolve: (thread, resolve) => resolveOnCell(this.view, thread, resolve),
      keep: () => null,
      undo: () => null,
      remove: (thread, index, event) => removeOnCell(this.view, thread, index, event),
    };
    const doc = view.dom.ownerDocument;
    this.chip = button("Comment", "cm-cmt-float cm-lp-csv-chip", () => {
      const at = this.pressed ?? this.focused;
      this.pressed = null;
      if (at !== null) openCell(this.view, at.fence, at.row, at.column, false);
    });
    this.chip.hidden = true;
    this.chip.setAttribute("aria-label", "Comment on this cell");
    this.chip.addEventListener("pointerdown", (event) => {
      this.pressed = this.focused;
      event.preventDefault();
    });

    this.layer = el("div", `cm-cmt-sheet-layer cm-cmt-sheet-${placement}`);
    this.layer.hidden = true;
    this.panel = el("div", "cm-cmt-sheet");
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-label", "Comment thread");
    this.panel.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Escape") this.close();
    });
    if (placement === "viewport") {
      const scrim = el("div", "cm-cmt-scrim");
      scrim.addEventListener("click", () => this.close());
      this.layer.append(scrim, this.panel);
    } else {
      this.layer.append(this.panel);
    }
    // The chip and the layer are in the page only while they show, so the note's own are the only ones otherwise.
    this.home = placement === "viewport" ? doc.body : view.scrollDOM;
    view.contentDOM.addEventListener("focusin", this.onFocusIn);
    view.contentDOM.addEventListener("focusout", this.onFocusOut);
    view.contentDOM.addEventListener("input", this.onInput);
  }

  update(update: ViewUpdate) {
    if (
      update.docChanged ||
      update.geometryChanged ||
      update.startState.field(csvCellUi) !== update.state.field(csvCellUi) ||
      update.startState.field(csvCellRuns) !== update.state.field(csvCellRuns)
    ) {
      this.sync();
    }
  }

  destroy() {
    this.destroyed = true;
    this.view.contentDOM.removeEventListener("focusin", this.onFocusIn);
    this.view.contentDOM.removeEventListener("focusout", this.onFocusOut);
    this.view.contentDOM.removeEventListener("input", this.onInput);
    this.chip.remove();
    this.layer.remove();
  }

  /** The iOS app's web view has no card to fall back on, so there the sheet is the only way in at any width. */
  private narrow(): boolean {
    return this.placement === "inline" || !hasMargin(this.view.scrollDOM.clientWidth);
  }

  private close() {
    if (this.view.state.field(csvCellUi) !== null) this.view.dispatch({ effects: openCsvCell.of(null) });
  }

  private model(): CardModel | null {
    const state = this.view.state;
    const open = state.field(csvCellUi);
    if (open === null) return null;
    const found = open.thread === null ? null : threadById(fenceThreads(state, open.fence), open.thread);
    if (open.thread !== null && found === null) return null;
    const thread = found?.thread ?? null;
    const host = state.facet(texInNoteHost);
    const viewer = state.facet(commentHost).author();
    const moderator = state.facet(commentHost).moderator?.() ?? false;
    return {
      draft: thread === null,
      thread,
      prefill: open.prefill,
      viewer,
      editable: canCommentOnCells(state),
      tex: host !== null,
      people: host ? host.people() : [],
      run: thread === null ? null : (state.field(csvCellRuns).get(thread.id) ?? null),
      texStates: (thread?.events ?? []).map(() => null),
      deletable: (thread?.events ?? []).map(
        (event) => event.kind === "comment" && event.author !== TEX_AUTHOR && canCommentOnCells(state) && mayDelete(event.author, viewer, moderator),
      ),
      context: cellContext(open),
    };
  }

  private sync() {
    if (this.destroyed) return;
    const state = this.view.state;
    const open = state.field(csvCellUi);
    const model = this.narrow() ? this.model() : null;

    if (model === null || open === null) {
      this.layer.hidden = true;
      this.layer.remove();
      this.panel.replaceChildren();
      this.signature = null;
    } else {
      const signature = JSON.stringify([open.fence, open.row, open.column, open.thread, model]);
      if (signature !== this.signature) {
        const opening = this.signature === null;
        const next = el("div", "cm-cmt-sheet-body");
        fillCellSheet(next, { value: cellValue(state, open.fence, open.row, open.column), context: cellContext(open) }, model, this.actions);
        const previous = this.panel.firstElementChild as HTMLElement | null;
        if (previous) carryOver(previous, next);
        this.panel.replaceChildren(next);
        this.signature = signature;
        this.layer.hidden = false;
        if (!this.layer.isConnected) this.home.append(this.layer);
        if (opening && model.draft) queueMicrotask(() => this.panel.querySelector("textarea")?.focus({ preventScroll: true }));
      }
    }

    const at = this.focused;
    const onCell = at === null ? null : threadOn(fenceThreads(state, at.fence), at.row, at.column);
    const chipShown =
      this.narrow() && open === null && !this.typing && at !== null && at.cell.isConnected && (canCommentOnCells(state) || onCell !== null);
    if (chipShown) {
      const count = onCell === null ? 0 : messages(onCell.thread).length;
      this.chip.textContent = count > 0 ? `${count} comment${count === 1 ? "" : "s"}` : "Comment";
    }
    this.chip.hidden = !chipShown;
    if (chipShown && !this.chip.isConnected) this.view.scrollDOM.append(this.chip);
    if (!chipShown) this.chip.remove();
    // Under the last row the chip lands on the caption, so its links give way while it shows.
    for (const wrap of this.view.contentDOM.querySelectorAll<HTMLElement>(".cm-lp-csv-chipping")) wrap.classList.remove("cm-lp-csv-chipping");
    if (chipShown && at !== null && at.cell.parentElement?.nextElementSibling === null) at.wrap.classList.add("cm-lp-csv-chipping");
    this.place(chipShown ? at : null, open);
  }

  private place(at: CsvCellAt | null, open: OpenCsvCell | null) {
    this.view.requestMeasure({
      key: this,
      read: () => {
        const scroller = this.view.scrollDOM;
        const box = scroller.getBoundingClientRect();
        let chip: { top: number; left: number } | null = null;
        if (at !== null) {
          const cell = at.cell.getBoundingClientRect();
          const width = this.chip.offsetWidth || 96;
          const x = cell.left - box.left + scroller.scrollLeft + (cell.width - width) / 2;
          chip = { top: cell.bottom - box.top + scroller.scrollTop + CHIP_GAP, left: Math.max(8, Math.min(x, scroller.clientWidth - width - 8)) };
        }
        let panel: { top: number; left: number; width: number } | null = null;
        if (this.placement === "inline" && open !== null) {
          const node = csvCellNode(this.view, open.fence, open.row, open.column);
          const wrap = node?.closest<HTMLElement>(".cm-lp-grid-fence") ?? null;
          if (wrap !== null) {
            const block = wrap.getBoundingClientRect();
            const content = this.view.contentDOM.getBoundingClientRect();
            panel = {
              top: block.bottom - box.top + scroller.scrollTop + CHIP_GAP,
              left: content.left - box.left + scroller.scrollLeft,
              width: content.width,
            };
          }
        }
        return { chip, panel };
      },
      write: ({ chip, panel }) => {
        if (this.destroyed) return;
        if (chip !== null) {
          this.chip.style.top = `${Math.round(chip.top)}px`;
          this.chip.style.left = `${Math.round(chip.left)}px`;
        }
        if (panel !== null) {
          this.layer.style.top = `${Math.round(panel.top)}px`;
          this.layer.style.left = `${Math.round(panel.left)}px`;
          this.layer.style.width = `${Math.round(panel.width)}px`;
        }
      },
    });
  }
}

/** The chip and the sheet for a csv block's cells. Installed with the note's own sheet (`../comments/sheet.ts`). */
export function csvCellSheet(placement: CellSheetPlacement) {
  return ViewPlugin.define((view) => new CellSheet(view, placement));
}
