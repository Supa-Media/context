/**
 * A text the app hands the editor that is not the echo of its own typing: a different note, a discarded draft, a
 * resolved conflict, or the note's stored text coming back. Part of `LiveEditor.web.tsx`.
 */

import type { MutableRefObject } from "react";
import type { EditorView } from "@codemirror/view";
import type { SharedDoc } from "../../presence/sharedDoc";
import { withLateWords } from "./lateWords";
import { refreshNote } from "./sameNote";

/**
 * Put `value` in the editor. Not an edit, and not an entry in the undo history either, or the bar's undo key steps
 * back into the note before this one. A caret in the note stays on its line: see `refreshNote`.
 *
 * Typed since the app drew this, it is kept (`lateWords.ts`), and `handlers.onChange` hears the text with both in it, unless
 * live sync has the note: it puts the two together itself.
 */
export function showArrived({ view, value, own, reported, latestValue, notePath, presence, handlers }: {
  view: EditorView;
  value: string;
  /** What the app last drew here and what it was handed since, before this `value`. */
  own: readonly string[];
  reported: MutableRefObject<string[]>;
  latestValue: MutableRefObject<string>;
  notePath: string | null | undefined;
  presence: { shared?: SharedDoc | null; collaboration?: unknown } | undefined;
  handlers: MutableRefObject<{ onChange: (text: string) => void }>;
}): void {
  const shared = presence?.shared;
  const shown = view.state.doc.toString();
  const late = notePath == null || view.state.readOnly ? null : withLateWords({
    shown, incoming: value, own, agreed: shared?.heldFor?.(value) ?? own[0],
  });
  if (late === null) return refreshNote(view, value, shared);
  if (late.text !== shown) refreshNote(view, late.text, { placeOf: (_shown, _next, at) => late.place(at) });
  latestValue.current = late.text;
  if (reported.current.includes(late.text)) return;
  // The app holds the words typed or the text that arrived, not yet both.
  reported.current = [...reported.current, ...own.slice(1), late.text];
  if (presence?.collaboration === undefined) handlers.current.onChange(late.text);
}
