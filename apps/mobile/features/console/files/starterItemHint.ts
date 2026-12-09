/**
 * A starter note's empty item, with its hint drawn in (SUPA-205).
 *
 * A web sign-up's "What I'm working on" opens with one empty task line
 * (`- [ ] `) and its "People" with one empty list line (`- `), laid down by
 * `renderStarter` in `packages/shared/src/starterNotes.cjs`. While that line is
 * empty the editor draws a muted hint in it ("Something you are working on",
 * "A name, and what you do together"), as the approved mock does
 * (projects/context-starter-notes/brief.md). The first letter typed there is
 * the item, and the hint goes.
 *
 * **The hint is never in the file.** It is a widget after the line's marks, the
 * way `untitledTitle.ts` draws the grey "Title", so nothing is written, saved
 * or synced. Which hint, if any, comes in from outside as a command
 * (`itemHint`), set only for a starter note (`starterItemPlaceholder`), so the
 * web editor and the phone's web view draw the same thing from the same code.
 *
 * Kept narrow on purpose: the hint shows only while the note's list is that one
 * empty item. A second item, or words in the first, and it is gone; a later
 * empty line made with Enter gets no hint.
 */
import { EditorState, StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";

/** The hint for a starter's empty item, or `null` for none. */
export const setItemHint = StateEffect.define<string | null>();

/** Any list or task item line. */
const ITEM = /^\s*(?:[-*+]|\d+[.)])(?:\s|$)/;
/** An item line with nothing in it yet: `- `, `- [ ] `. */
const EMPTY_ITEM = /^[-*+][ \t]*(?:\[ \][ \t]*)?$/;

class ItemHint extends WidgetType {
  constructor(readonly text: string) {
    super();
  }

  eq(other: ItemHint): boolean {
    return other.text === this.text;
  }

  toDOM(): HTMLElement {
    const words = document.createElement("span");
    words.className = "cm-starter-item-hint";
    // The note's own face and size; only the ink is faded, as the mock's
    // placeholder is (the muted ink at 70%) and as the grey "Title" is.
    words.style.opacity = "0.45";
    words.style.pointerEvents = "none";
    words.textContent = this.text;
    return words;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

/** Where the note's one empty item ends, while it is the list's only item; else null. */
export function emptyStarterItem(state: EditorState): number | null {
  let found: number | null = null;
  for (let number = 1; number <= state.doc.lines; number += 1) {
    const line = state.doc.line(number);
    if (!ITEM.test(line.text)) continue;
    if (found !== null || !EMPTY_ITEM.test(line.text)) return null;
    found = line.to;
  }
  return found;
}

function decorate(state: EditorState, hint: string | null): DecorationSet {
  if (hint === null) return Decoration.none;
  const at = emptyStarterItem(state);
  if (at === null) return Decoration.none;
  return Decoration.set([Decoration.widget({ widget: new ItemHint(hint), side: 1 }).range(at)]);
}

const field = StateField.define<{ hint: string | null; decorations: DecorationSet }>({
  create: (state) => ({ hint: null, decorations: decorate(state, null) }),
  update(value, transaction) {
    let hint = value.hint;
    for (const effect of transaction.effects) if (effect.is(setItemHint)) hint = effect.value;
    if (hint === value.hint && !transaction.docChanged) return value;
    return { hint, decorations: decorate(transaction.state, hint) };
  },
  provide: (self) => EditorView.decorations.from(self, (value) => value.decorations),
});

export function starterItemHint(): Extension {
  return field;
}

/** Draw `text` in a starter note's empty item, or clear it. */
export function showItemHint(view: EditorView, text: string | null): void {
  if ((view.state.field(field, false)?.hint ?? null) === text) return;
  view.dispatch({ effects: setItemHint.of(text) });
}
