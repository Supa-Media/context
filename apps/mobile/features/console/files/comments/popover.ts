/**
 * The thread popover: on a wide pane, the open thread (or the comment being
 * written) as a card. Where the pane holds the comments margin (`margin.ts`)
 * the card sits in it, beside its words, so it never covers the lines Tex is
 * changing; Tex's progress and answer land in the same card under the comment
 * (Dev2, 2026-11-21, artifact MVahUoUgRPthkPk5NMGzXc). A pane too thin for the
 * margin docks the card to its bottom instead.
 *
 * A phone or a thin pane shows nothing here (`hasMargin`): `sheet.ts` opens
 * the same thread in a bottom sheet instead, so exactly one of them is showing
 * a thread.
 *
 * The card's content is `popoverDom.ts`; this file decides what it shows,
 * writes what the person sends through the same commands the sheet uses, and
 * places the card. It is rebuilt only when its data changes, so a half-typed
 * or half-dictated comment survives the note being typed into and the
 * runner's live updates.
 */

import type { EditorView, PluginValue, ViewUpdate } from "@codemirror/view";
import { ViewPlugin } from "@codemirror/view";
import { castStageOf } from "../../presence/castStage";
import type { CommentThread } from "@context/shared/src/comments.cjs";
import {
  addToThread,
  canComment,
  canDeleteComment,
  commentHost,
  commentUi,
  commentsParsed,
  removeFromThread,
  setActiveThread,
  setDraft,
  sendComment,
} from "./extension";
import { askLine, mayResolve } from "./askState";
import { wordsBox } from "./cellSelection";
import { returnFocus } from "./focus";
import { focusFromKeyboard } from "../../../design/focusModality";
import { hasMargin } from "./model";
import { marginColumn } from "./margin";
import { buildCard, type CardActions, type CardModel } from "./popoverDom";
import { TEX_AUTHOR, texInNoteHost } from "./tex/contract";
import { keepPending, texMessageState, texRuns, undoPending } from "./tex/runner";


type Target = { kind: "draft"; from: number; to: number; prefill: string } | { kind: "thread"; thread: CommentThread; from: number; to: number };

interface Placement {
  top: number;
  left: number;
  /** Beside the words in the comments margin, or docked to the pane's bottom. */
  where: "margin" | "dock";
}

/** How far above its words' line a card in the margin starts, so its first line sits level with them. */
const LIFT = 6;
/** The pane's round + button (56 px, 24 px off the bottom) and a gap above it, so the docked card's send button is never under it. */
const CREATE_CLEAR = 92;

class Popover implements PluginValue {
  private card: HTMLElement | null = null;
  private input: HTMLInputElement | null = null;
  private key = "";
  private signature = "";
  /** What to focus once the card is placed: the input of a new draft or of the card that had focus, else its first key. */
  private pendingFocus: HTMLElement | null = null;
  /** Where its words start, for the cursor to go back to. */
  private at = 0;
  private destroyed = false;
  private readonly actions: CardActions;

  private readonly onScroll = () => {
    if (this.card) this.view.requestMeasure({ key: this, read: () => this.measure(), write: (place) => this.place(place) });
  };

  constructor(private readonly view: EditorView) {
    this.actions = {
      send: (body) => this.send(body),
      close: () => this.close(),
      resolve: (thread, resolve) => addToThread(this.view, thread, resolve ? "resolved" : "reopened"),
      keep: (thread) => keepPending(this.view, thread),
      undo: (thread) => undoPending(this.view, thread),
      remove: (thread, index, event) => removeFromThread(this.view, thread, index, event),
    };
    view.scrollDOM.addEventListener("scroll", this.onScroll, { passive: true });
    this.sync();
  }

  update(update: ViewUpdate) {
    const { startState, state } = update;
    if (
      update.docChanged ||
      update.selectionSet ||
      update.geometryChanged ||
      update.viewportChanged ||
      update.focusChanged ||
      startState.field(commentUi) !== state.field(commentUi) ||
      startState.field(texRuns, false) !== state.field(texRuns, false)
    ) {
      this.sync();
    }
  }

  destroy() {
    this.destroyed = true;
    this.view.scrollDOM.removeEventListener("scroll", this.onScroll);
    this.remove();
  }

  private sync() {
    if (this.destroyed) return;
    const target = this.target();
    if (target === null || !hasMargin(this.view.scrollDOM.clientWidth)) {
      this.remove();
      return;
    }
    this.at = target.from;
    const model = this.model(target);
    const key = target.kind === "draft" ? `draft:${target.prefill}` : `thread:${target.thread.id}`;
    const signature = JSON.stringify([key, model]);
    if (signature !== this.signature) this.rebuild(model, key);
    this.signature = signature;
    this.view.requestMeasure({ key: this, read: () => this.measure(), write: (place) => this.place(place) });
  }

  /** What the card is about right now: a comment being written, or the active thread. */
  private target(): Target | null {
    const state = this.view.state;
    const ui = state.field(commentUi);
    if (ui.draft !== null) return { kind: "draft", from: ui.draft.from, to: ui.draft.to, prefill: ui.draft.prefill ?? "" };
    if (ui.active === null) return null;
    const parsed = state.field(commentsParsed);
    const thread = parsed.threads.find((one) => one.id === ui.active);
    if (thread === undefined) return null;
    const anchor = parsed.anchors.get(thread.id);
    return { kind: "thread", thread, from: anchor?.from ?? 0, to: anchor?.to ?? 0 };
  }

  private model(target: Target): CardModel {
    const state = this.view.state;
    const host = state.facet(texInNoteHost);
    const runs = state.field(texRuns, false);
    const thread = target.kind === "thread" ? target.thread : null;
    const { author, moderator } = state.facet(commentHost);
    const people = host ? host.people() : [];
    return {
      draft: target.kind === "draft",
      thread,
      prefill: target.kind === "draft" ? target.prefill : "",
      viewer: author(),
      ask: thread && askLine(thread, author()),
      mayResolve: thread === null || mayResolve(thread, author(), moderator?.() ?? false),
      asks: true,
      editable: canComment(state),
      tex: host !== null,
      people,
      run: thread && runs ? (runs.get(thread.id) ?? null) : null,
      texStates: thread
        ? thread.events.map((event, index) => (event.kind === "comment" && event.author === TEX_AUTHOR ? texMessageState(thread, index) : null))
        : [],
      deletable: thread ? thread.events.map((event) => event.kind === "comment" && canDeleteComment(state, event)) : [],
    };
  }

  private rebuild(model: CardModel, key: string) {
    const doc = this.view.dom.ownerDocument;
    const old = this.input;
    // Resolve, Send or Delete pressed from the keyboard goes with the old card, as the box does: the cursor stays in the new one.
    const hadFocus = this.card !== null && this.card.contains(doc.activeElement) && (doc.activeElement === old || focusFromKeyboard());
    const sameCard = this.card !== null && this.key === key && old !== null;
    const kept = sameCard ? { value: old.value, start: old.selectionStart, end: old.selectionEnd } : null;

    const { root, input } = buildCard(model, this.actions);
    if (this.card) {
      // The new card takes the old one's place, so it does not flash at the top.
      root.style.cssText = this.card.style.cssText;
      for (const where of ["cm-cw-margin", "cm-cw-dock"]) root.classList.toggle(where, this.card.classList.contains(where));
      // Only a card that is new pops in: the same thread redrawn (a run's
      // steps, Tex's words typing in) must not restart the fade on every redraw,
      // which kept it invisible for as long as Tex was writing.
      root.style.animation = this.key === key ? "none" : "";
      this.card.replaceWith(root);
    } else {
      root.style.visibility = "hidden";
      this.view.scrollDOM.append(root);
    }
    if (input !== null && kept !== null) {
      input.value = kept.value;
      if (kept.start !== null && kept.end !== null) input.setSelectionRange(kept.start, kept.end);
      input.dispatchEvent(new Event("input"));
    }
    // A focus still waiting for the card to be placed moves to the new input:
    // the old one is gone, and sending a message must leave the cursor in the box.
    const wanted = input ?? root.querySelector<HTMLElement>("button");
    if ((input !== null && model.draft && !sameCard) || hadFocus || this.pendingFocus !== null) this.pendingFocus = wanted;
    this.card = root;
    this.input = input;
    this.key = key;
  }

  private remove() {
    returnFocus(this.view, this.card, this.at);
    this.card?.remove();
    this.card = null;
    this.input = null;
    this.key = "";
    this.signature = "";
    this.pendingFocus = null;
  }

  /** Where the card goes, read in one frame and written in the next. */
  private measure(): Placement | null {
    const target = this.target();
    const card = this.card;
    if (target === null || card === null) return null;
    const view = this.view;
    const scroller = view.scrollDOM;
    const box = scroller.getBoundingClientRect();
    const column = marginColumn(view);
    if (column !== null) {
      const start = wordsBox(view, target.from, target.kind === "draft" ? null : target.thread.id);
      if (!start) return null;
      // Level with its words, in the column beside them: nothing it covers is the note.
      return { top: Math.max(0, start.top - box.top + scroller.scrollTop - LIFT), left: column.left, where: "margin" };
    }
    // The homepage's demo has no room for a card that covers its page (Dec 1 UI audit): beside the words or not at all.
    if (castStageOf(view.dom) !== null) return null;
    // No room for the margin: docked to the bottom of the pane, above the round + button there.
    const width = card.offsetWidth;
    const height = card.offsetHeight;
    return {
      top: scroller.scrollTop + Math.max(0, scroller.clientHeight - height - CREATE_CLEAR),
      left: scroller.scrollLeft + Math.max(0, (scroller.clientWidth - width) / 2),
      where: "dock",
    };
  }

  private place(placement: Placement | null) {
    if (this.destroyed || this.card === null) return;
    if (placement === null) {
      this.card.style.visibility = "hidden";
      return;
    }
    this.card.style.visibility = "";
    this.card.classList.toggle("cm-cw-margin", placement.where === "margin");
    this.card.classList.toggle("cm-cw-dock", placement.where === "dock");
    this.card.style.top = `${placement.top}px`;
    this.card.style.left = `${placement.left}px`;
    if (this.pendingFocus !== null) {
      this.pendingFocus.focus({ preventScroll: true });
      this.pendingFocus = null;
    }
  }

  /** Writes what the person sent: a new thread from the draft, or a reply (Tex hears of it through `commentSent`). */
  private send(body: string): string | null {
    const ui = this.view.state.field(commentUi);
    if (ui.draft !== null) return sendComment(this.view, null, body);
    if (ui.active === null) return "Nothing is open to comment on.";
    return sendComment(this.view, ui.active, body);
  }

  /** Esc or ✕: a draft is dropped (nothing is written); a thread is put away. */
  private close() {
    const ui = this.view.state.field(commentUi);
    if (ui.draft !== null) this.view.dispatch({ effects: setDraft.of(null) });
    else if (ui.active !== null) this.view.dispatch({ effects: setActiveThread.of(null) });
  }
}

export const popover = ViewPlugin.fromClass(Popover);
