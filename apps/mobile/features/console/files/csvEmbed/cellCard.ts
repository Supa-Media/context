/**
 * A csv block's cell comments on a wide pane: the selection bar on the focused cell and the thread's card
 * under it, as a .csv sheet draws them (`../sheet/CellComments.web.tsx`; mock step 3, approved by Dev on
 * 2026-12-11).
 *
 *  - **The bar** (Comment ⌘M, and Ask Tex ⌘L where Tex is in the note) sits on the focused cell's top-right
 *    corner, lifted so only its bottom edge is in the cell and it never covers the value. It hides as soon as
 *    the cell is typed in and comes back on the next cell.
 *  - **The card** is the note's comment card (`../comments/popoverDom.ts`), 8px under the cell, its header
 *    naming the cell ("Cost · row 3"). Esc closes it and the caret goes back to the cell.
 *
 * A pane too thin for cards shows neither: the phone's chip and sheet take over (`cellSheet.ts`).
 */

import { ViewPlugin, type EditorView, type PluginValue, type ViewUpdate } from "@codemirror/view";
import { isApplePlatform } from "../../../design/applePlatform";
import { texMarkNode } from "../../../chaos/texMarkDom";
import { el } from "../comments/dom";
import { hasMargin, mayDelete } from "../comments/model";
import { buildCard, chatIcon, type CardActions, type CardModel } from "../comments/popoverDom";
import { commentHost } from "../comments/extension";
import { TEX_AUTHOR, texInNoteHost } from "../comments/tex/contract";
import { threadById } from "../sheet/cellNotes";
import { MARKED, csvCellNode, csvCellOf, refocusCell, type CsvCellAt } from "./cellMarks";
import {
  canCommentOnCells,
  cellContext,
  csvCellRuns,
  csvCellUi,
  fenceThreads,
  openCell,
  openCsvCell,
  removeOnCell,
  resolveOnCell,
  sendOnCell,
} from "./cellThreads";

/** The card's gap under its cell, and how far the bar sits into the cell's corner. */
const CARD_GAP = 8;
const BAR_INSET = 6;
const EDGE = 8;

class CellCard implements PluginValue {
  private readonly bar = el("div", "cm-seltool cm-lp-csv-bar");
  private barTex: boolean | null = null;
  private card: HTMLElement | null = null;
  private signature = "";
  private focused: CsvCellAt | null = null;
  private typing = false;
  private pendingFocus: HTMLInputElement | null = null;
  private destroyed = false;
  private readonly actions: CardActions;

  private readonly onFocusIn = (event: FocusEvent) => {
    const at = csvCellOf(event.target);
    if (at !== null && at.cell !== this.focused?.cell) this.typing = false;
    this.focused = at;
    // Another cell taking the caret puts the open card away; a click on a marked one opens its own (`cellMarks.ts`).
    const open = this.view.state.field(csvCellUi);
    if (at !== null && open !== null && (open.fence !== at.fence || open.row !== at.row || open.column !== at.column)) {
      this.view.dispatch({ effects: openCsvCell.of(null) });
      return;
    }
    this.sync();
  };
  private readonly onFocusOut = (event: FocusEvent) => {
    // Into the bar is not away: its buttons keep the cell (mousedown is prevented).
    if (event.relatedTarget instanceof Node && this.bar.contains(event.relatedTarget)) return;
    this.focused = null;
    this.sync();
  };
  private readonly onInput = (event: Event) => {
    if (csvCellOf(event.target) === null) return;
    this.typing = true;
    this.sync();
  };
  private readonly onScroll = () => this.place();
  /** A click on a marked cell opens its thread; the caret still lands in the cell, so it can be edited too. */
  private readonly onClick = (event: MouseEvent) => {
    const at = csvCellOf(event.target);
    if (at === null || !this.wide() || !at.cell.classList.contains(MARKED)) return;
    openCell(this.view, at.fence, at.row, at.column, false);
  };

  constructor(private readonly view: EditorView) {
    this.actions = {
      send: (body) => sendOnCell(this.view, body),
      close: () => this.close(),
      resolve: (thread, resolve) => resolveOnCell(this.view, thread, resolve),
      keep: () => null,
      undo: () => null,
      remove: (thread, index, event) => removeOnCell(this.view, thread, index, event),
    };
    this.bar.hidden = true;
    this.bar.setAttribute("role", "toolbar");
    this.bar.setAttribute("aria-label", "Cell");
    this.bar.addEventListener("mousedown", (event) => event.preventDefault());
    view.contentDOM.addEventListener("focusin", this.onFocusIn);
    view.contentDOM.addEventListener("focusout", this.onFocusOut);
    view.contentDOM.addEventListener("input", this.onInput);
    view.contentDOM.addEventListener("click", this.onClick);
    view.scrollDOM.addEventListener("scroll", this.onScroll, { passive: true });
  }

  update(update: ViewUpdate) {
    if (
      update.docChanged ||
      update.geometryChanged ||
      update.viewportChanged ||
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
    this.view.contentDOM.removeEventListener("click", this.onClick);
    this.view.scrollDOM.removeEventListener("scroll", this.onScroll);
    this.bar.remove();
    this.card?.remove();
  }

  private wide(): boolean {
    return hasMargin(this.view.scrollDOM.clientWidth);
  }

  private sync() {
    if (this.destroyed) return;
    const state = this.view.state;
    const open = state.field(csvCellUi);
    const showBar = this.wide() && open === null && !this.typing && this.focused !== null && this.focused.cell.isConnected && canCommentOnCells(state);
    if (showBar) this.buttons(state.facet(texInNoteHost) !== null);
    this.bar.hidden = !showBar;
    // In the page only while it shows: the note's own selection bar is the one `.cm-seltool` otherwise.
    if (showBar && !this.bar.isConnected) this.view.scrollDOM.append(this.bar);
    if (!showBar) this.bar.remove();
    this.syncCard();
    this.place();
  }

  private buttons(tex: boolean) {
    if (this.barTex === tex) return;
    this.barTex = tex;
    const mac = isApplePlatform();
    const key = (letter: string) => (mac ? `⌘${letter}` : `Ctrl+${letter}`);
    const tool = (label: string, shortcut: string, face: Node, withTex: boolean) => {
      const node = el("button", "cm-seltool-btn");
      node.type = "button";
      node.title = `${label} (${shortcut})`;
      node.setAttribute("aria-label", `${label}, ${shortcut}`);
      node.append(face, el("kbd", undefined, shortcut));
      node.addEventListener("click", (event) => {
        event.stopPropagation();
        const at = this.focused;
        if (at !== null) openCell(this.view, at.fence, at.row, at.column, withTex);
      });
      return node;
    };
    const nodes = [tool("Comment", key("M"), chatIcon(), false)];
    if (tex) nodes.push(tool("Ask Tex", key("L"), texMarkNode("cm-texbtn", 16), true));
    this.bar.replaceChildren(...nodes);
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

  private syncCard() {
    const model = this.wide() ? this.model() : null;
    if (model === null) {
      this.card?.remove();
      this.card = null;
      this.signature = "";
      this.pendingFocus = null;
      return;
    }
    const open = this.view.state.field(csvCellUi)!;
    const signature = JSON.stringify([open.fence, open.row, open.column, open.thread, open.prefill, model]);
    if (signature === this.signature) return;
    this.signature = signature;
    const { root, input } = buildCard(model, this.actions);
    root.classList.add("cm-lp-csv-card");
    const previous = this.card;
    if (previous !== null) {
      const before = previous.querySelector<HTMLInputElement>("input.cm-cwin");
      const hadFocus = before !== null && this.view.dom.ownerDocument.activeElement === before;
      if (before !== null && input !== null && before.value && !model.draft) input.value = before.value;
      root.style.cssText = previous.style.cssText;
      root.style.animation = "none";
      previous.replaceWith(root);
      if (hadFocus && input !== null) input.focus({ preventScroll: true });
    } else {
      root.style.visibility = "hidden";
      this.view.scrollDOM.append(root);
      // Focused once placed: a hidden input does not take focus.
      this.pendingFocus = input;
    }
    this.card = root;
  }

  /** The bar on the focused cell's corner and the card under its cell, read in one frame and written in the next. */
  private place() {
    this.view.requestMeasure({
      key: this,
      read: () => {
        const scroller = this.view.scrollDOM;
        const box = scroller.getBoundingClientRect();
        const x = (left: number) => left - box.left + scroller.scrollLeft;
        const y = (top: number) => top - box.top + scroller.scrollTop;
        let bar: { top: number; left: number } | null = null;
        if (!this.bar.hidden && this.focused !== null) {
          const cell = this.focused.cell.getBoundingClientRect();
          bar = {
            top: y(cell.top) + BAR_INSET - this.bar.offsetHeight,
            left: Math.max(0, x(cell.right) - BAR_INSET - this.bar.offsetWidth),
          };
        }
        let card: { top: number; left: number } | null = null;
        const open = this.view.state.field(csvCellUi);
        if (this.card !== null && open !== null) {
          const node = csvCellNode(this.view, open.fence, open.row, open.column);
          if (node !== null) {
            const cell = node.getBoundingClientRect();
            const width = this.card.offsetWidth;
            card = {
              top: y(cell.bottom) + CARD_GAP,
              left: Math.max(EDGE, Math.min(x(cell.left), scroller.scrollLeft + scroller.clientWidth - width - EDGE)),
            };
          }
        }
        return { bar, card };
      },
      write: ({ bar, card }) => {
        if (this.destroyed) return;
        if (bar !== null) {
          this.bar.style.top = `${Math.round(bar.top)}px`;
          this.bar.style.left = `${Math.round(bar.left)}px`;
        }
        if (this.card !== null) {
          this.card.style.visibility = card === null ? "hidden" : "";
          if (card !== null) {
            this.card.style.top = `${Math.round(card.top)}px`;
            this.card.style.left = `${Math.round(card.left)}px`;
            this.pendingFocus?.focus({ preventScroll: true });
            this.pendingFocus = null;
          }
        }
      },
    });
  }

  /** Esc or ✕: the card closes and the caret goes back to its cell. */
  private close() {
    const open = this.view.state.field(csvCellUi);
    if (open === null) return;
    this.view.dispatch({ effects: openCsvCell.of(null) });
    refocusCell(this.view, open.fence, open.row, open.column);
  }
}

/** The bar and the card on a wide pane. Installed beside the note's own popover (`../liveEditorWeb/mount.ts`). */
export const csvCellCard = ViewPlugin.fromClass(CellCard);
