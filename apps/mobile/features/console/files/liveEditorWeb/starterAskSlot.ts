/**
 * Where the Ask Tex starter's button is drawn in the web editor: a box right
 * under the note's first paragraph (SUPA-205), which the note page portals
 * its one button into (`noteEditor/StarterAskPlacement.web.tsx`).
 *
 * The approved mock reads the sentence first and then offers the button, and
 * on the web that sentence is inside the editor, so the place under it is too.
 * A block widget rather than React drawn after the editor, for
 * `propertySlot.ts`'s reason: it moves with the paragraph, a wrapped one or one
 * that grows as it is typed, without anybody measuring anything. Native draws
 * the same button after its content-sized editor instead
 * (`StarterAskPlacement.tsx`).
 *
 * One host for the life of the page, as `propertySlot.ts` keeps: a redraw of
 * the box moves the button, never remounts it. Events in the box are the
 * button's (`ignoreEvent`), and the box is not editable, so a press does not
 * put a caret in the note. Nothing is written to the file.
 */

import { type EditorState, type Extension, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";

/** Put the button's host under the first paragraph, or `null` to take the box away. */
export const setStarterAskHost = StateEffect.define<HTMLElement | null>();

class StarterAskSlotWidget extends WidgetType {
  constructor(readonly host: HTMLElement) {
    super();
  }

  eq(other: StarterAskSlotWidget): boolean {
    return other.host === this.host;
  }

  toDOM(): HTMLElement {
    const box = document.createElement("div");
    box.className = "cm-lp-starter-ask-slot";
    box.contentEditable = "false";
    box.appendChild(this.host);
    return box;
  }

  destroy(box: HTMLElement): void {
    // Only if it is still here: a redraw may already have moved it into the new box.
    if (this.host.parentElement === box) box.removeChild(this.host);
  }

  ignoreEvent(): boolean {
    return true;
  }
}

/**
 * Where the box goes: at the end of the first paragraph of the body, past the
 * front matter (which the editor folds away) and a `# title` line if there is
 * one. A note with no text yet has it at the end.
 */
export function starterAskSlotAt(state: EditorState): number {
  const doc = state.doc;
  let number = 1;
  if (doc.lines >= 1 && doc.line(1).text.trim() === "---") {
    let close = 2;
    while (close <= doc.lines && doc.line(close).text.trim() !== "---") close += 1;
    // An unclosed block is not front matter.
    if (close <= doc.lines) number = close + 1;
  }
  const blank = (at: number) => doc.line(at).text.trim() === "";
  while (number <= doc.lines && blank(number)) number += 1;
  if (number <= doc.lines && /^\s*#\s+/.test(doc.line(number).text)) {
    number += 1;
    while (number <= doc.lines && blank(number)) number += 1;
  }
  if (number > doc.lines) return doc.length;
  while (number < doc.lines && !blank(number + 1)) number += 1;
  return doc.line(number).to;
}

function decorate(state: EditorState, host: HTMLElement | null): DecorationSet {
  if (host === null) return Decoration.none;
  const widget = Decoration.widget({ widget: new StarterAskSlotWidget(host), block: true, side: 1 });
  return Decoration.set([widget.range(starterAskSlotAt(state))]);
}

const starterAskSlotField = StateField.define<{ host: HTMLElement | null; decorations: DecorationSet }>({
  create: () => ({ host: null, decorations: Decoration.none }),
  update(value, transaction) {
    let host = value.host;
    for (const effect of transaction.effects) if (effect.is(setStarterAskHost)) host = effect.value;
    if (host === value.host && !transaction.docChanged) return value;
    return { host, decorations: decorate(transaction.state, host) };
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
});

export function starterAskSlot(): Extension {
  return starterAskSlotField;
}

/** Draw the box with `host` in it, or take it away. */
export function showStarterAskSlot(view: EditorView, host: HTMLElement | null): void {
  const current = view.state.field(starterAskSlotField, false)?.host ?? null;
  if (current === host) return;
  view.dispatch({ effects: setStarterAskHost.of(host) });
}

/**
 * Native's half (A-P25): the same box, empty and `height` CSS pixels tall, or
 * `null` to take it away. A phone's editor is a web view, so the button cannot
 * be put inside it; the guest keeps the room here and says where it is (the
 * `ask-slot` message), and the host draws its own button over that room. On a
 * wide screen the editor fills its region and scrolls itself, so a button drawn
 * after the editor would sit at the bottom of the screen; this keeps it under
 * the sentence there too.
 */
const spacers = new WeakMap<EditorView, HTMLElement>();

export function showStarterAskRoom(view: EditorView, height: number | null): void {
  if (height === null) {
    showStarterAskSlot(view, null);
    return;
  }
  let spacer = spacers.get(view);
  if (spacer === undefined) {
    spacer = view.dom.ownerDocument.createElement("div");
    spacer.setAttribute("aria-hidden", "true");
    spacers.set(view, spacer);
  }
  spacer.style.height = `${Math.round(height)}px`;
  showStarterAskSlot(view, spacer);
  // A new height in the same box changes no decoration, so ask for a measure.
  view.requestMeasure();
}

/**
 * Report where the room is whenever it may have moved: `request` after an edit
 * or resize, and the editor's own scroller scrolling. One report a frame, and
 * only when the place changed, because a scroll fires it many times.
 */
export function watchStarterAskRoom(
  view: EditorView,
  report: (box: { top: number; left: number } | null) => void,
  schedule: (flush: () => void) => void,
): { request: () => void; cancel: () => void } {
  let last = "none";
  let pending = false;
  let cancelled = false;
  const flush = () => {
    pending = false;
    if (cancelled) return;
    const box = starterAskRoomBox(view);
    const key = box === null ? "none" : `${box.top},${box.left}`;
    if (key === last) return;
    last = key;
    report(box);
  };
  const request = () => {
    if (pending || cancelled) return;
    pending = true;
    schedule(flush);
  };
  view.scrollDOM.addEventListener("scroll", request, { passive: true });
  return {
    request,
    cancel: () => {
      cancelled = true;
      view.scrollDOM.removeEventListener("scroll", request);
    },
  };
}

/** Where the room is, from the top left of the view's window, or `null` when there is none. */
export function starterAskRoomBox(view: EditorView): { top: number; left: number } | null {
  const box = view.dom.querySelector(".cm-lp-starter-ask-slot");
  if (box === null) return null;
  const rect = box.getBoundingClientRect();
  return { top: Math.round(rect.top), left: Math.round(rect.left) };
}
