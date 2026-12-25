/**
 * Where a note's property chips are drawn in the web editor: a box under its
 * title, which the note page portals its chips into (`noteEditor/chips/`).
 *
 * The chips sit *under the name* (board B of `property-dropdown`, picked by
 * the owner on 2026-10-14), and on the web the name is the first line of the
 * document — so the place under it is inside the editor. A block widget
 * rather than React drawn over the editor, for `titleLine.ts`'s reason: it
 * moves with the title, a wrapped one or one that grows as it is typed,
 * without anybody measuring anything. A note with no title line has its name
 * drawn above the editor (`NameField`), and the box is the editor's first
 * thing instead, which is again right under the name.
 *
 * ## One host that moves, as `joinSlot.ts` does
 *
 * The page hands in one element, `host`, that lives as long as the page. The
 * widget's box takes it in when drawn and lets it go when destroyed, so when
 * CodeMirror redraws the box — it can, when the text around it changes — the
 * chips inside are moved, never remounted, and a menu or a half-typed tag
 * survives the title changing above it.
 *
 * An element that moves loses the focus, though, so a chip just used or a tag
 * box between two tags is given it back once the redraw is over (`keepFocus`).
 *
 * Events in the box are the chips', not the editor's (`ignoreEvent`), and the
 * box is not editable: a click on a chip must not put a caret in the note.
 */

import { type EditorState, type Extension, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, WidgetType } from "@codemirror/view";
import { titleRange } from "./titleLine";

/** Put the chips' host under the title, or `null` to take the box away. */
export const setPropertyHost = StateEffect.define<HTMLElement | null>();

class PropertySlotWidget extends WidgetType {
  constructor(
    readonly host: HTMLElement,
    /** The text has no title line, so the name is drawn over the editor (`stylesheet.ts` spaces it for that). */
    readonly untitled: boolean,
    /** The text under the title brings its own space (`spacedBelow`), so a box with nothing in it needs none. */
    readonly spaced: boolean,
  ) {
    super();
  }

  eq(other: PropertySlotWidget): boolean {
    return other.host === this.host && other.untitled === this.untitled && other.spaced === this.spaced;
  }

  get className(): string {
    const names = ["cm-lp-property-slot"];
    if (this.untitled) names.push("cm-lp-property-slot-untitled");
    if (this.spaced) names.push("cm-lp-property-slot-spaced");
    return names.join(" ");
  }

  toDOM(): HTMLElement {
    const box = document.createElement("div");
    box.className = this.className;
    box.contentEditable = "false";
    box.appendChild(this.host);
    return box;
  }

  /** Only the spacing changed: the box stays, so somebody else typing under the title can't take the focus out of a chip. */
  updateDOM(box: HTMLElement): boolean {
    if (this.host.parentElement !== box) return false;
    box.className = this.className;
    return true;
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
 * Where the box goes: after the title line when there is one, else before the
 * first line of the body — never inside the front matter block, which the
 * editor folds away.
 */
export function propertySlotAt(state: EditorState): { pos: number; side: 1 | -1 } {
  const title = titleRange(state);
  if (title !== null) return { pos: title.to, side: 1 };
  const doc = state.doc;
  let number = 1;
  if (doc.lines >= 1 && doc.line(1).text.trim() === "---") {
    let close = 2;
    while (close <= doc.lines && doc.line(close).text.trim() !== "---") close += 1;
    // An unclosed block is not front matter; the box then simply opens the note.
    if (close <= doc.lines) {
      number = close + 1;
      // The blank lines under it are folded away with it (`frontmatterBlock`), and a box placed on one is never drawn.
      while (number <= doc.lines && doc.line(number).text.trim() === "") number += 1;
    }
  }
  if (number > doc.lines) return { pos: doc.length, side: 1 };
  return { pos: doc.line(number).from, side: -1 };
}

/**
 * Whether the text under the title already stands off it, for a box with
 * nothing in it (a note just made on a phone, `PropertyChips.tsx`).
 *
 * A blank line under the title does, once words follow it: it is drawn as the
 * gap between two blocks (`livePreview/rhythm.ts`). So does the one in a new
 * note, over the grey line that says where to start. Anything else would sit
 * against the title: words written straight under it, which is what Enter at
 * the end of the title makes, and the empty line Enter leaves the caret on.
 * That line is counted before anything is typed on it, so the first letter
 * does not move it. By structure, never by the caret, as `rhythm.ts` is.
 */
export function spacedBelow(state: EditorState): boolean {
  const title = titleRange(state);
  if (title === null) return false;
  const { doc } = state;
  const under = doc.lineAt(title.to).number + 1;
  if (under > doc.lines || doc.line(under).text.trim() !== "") return false;
  return doc.sliceString(title.to).trim() !== "" || doc.lines === under + 1;
}

function decorate(state: EditorState, host: HTMLElement | null): DecorationSet {
  if (host === null) return Decoration.none;
  const { pos, side } = propertySlotAt(state);
  const widget = new PropertySlotWidget(host, titleRange(state) === null, spacedBelow(state));
  return Decoration.set([Decoration.widget({ widget, block: true, side }).range(pos)]);
}

const propertySlotField = StateField.define<{ host: HTMLElement | null; decorations: DecorationSet }>({
  create: () => ({ host: null, decorations: Decoration.none }),
  update(value, transaction) {
    let host = value.host;
    for (const effect of transaction.effects) if (effect.is(setPropertyHost)) host = effect.value;
    if (host === value.host && !transaction.docChanged) return value;
    return { host, decorations: decorate(transaction.state, host) };
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
});

/**
 * What in the host has the focus before a redraw has it after. `update` runs
 * before the editor touches the page and `docViewUpdate` right after.
 */
const keepFocus = ViewPlugin.define((view) => {
  let held: HTMLElement | null = null;
  return {
    update() {
      const host = view.state.field(propertySlotField, false)?.host ?? null;
      const at = document.activeElement;
      held = host !== null && at instanceof HTMLElement && host.contains(at) ? at : null;
    },
    docViewUpdate() {
      const was = held;
      held = null;
      if (was !== null && was.isConnected && document.activeElement === document.body) was.focus({ preventScroll: true });
    },
  };
});

export function propertySlot(): Extension {
  return [propertySlotField, keepFocus];
}

/** Draw the box with `host` in it, or take it away. */
export function showPropertySlot(view: EditorView, host: HTMLElement | null): void {
  const current = view.state.field(propertySlotField, false)?.host ?? null;
  if (current === host) return;
  view.dispatch({ effects: setPropertyHost.of(host) });
}
