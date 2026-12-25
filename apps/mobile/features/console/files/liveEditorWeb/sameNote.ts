/**
 * New text for the note already on screen, without taking the caret out of the
 * line somebody just tapped.
 *
 * A phone shows a note's body first and joins its shared document about a
 * second later, and the shared document holds the whole file, front matter
 * included. Writing that in with `replaceDocument` put the caret back at the
 * start of the note, so a tap made in that second was undone: the words typed
 * next went into the first line (SUPA-343, fix 1).
 *
 * The place is kept only where it is certain: somebody is in the note, and one
 * text is the other with a single run added or taken out, so every character
 * around the caret is still there. Anything else is a different text, and is
 * put on screen the way opening a note does it.
 */

import { Transaction } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { externalDoc, openingCaret, replaceDocument } from "../editorSetup";
import { editorEngaged } from "../livePreview/engagement";

/** The one run that turns `before` into `after`, or `null` when more than that changed. */
export function singleRun(before: string, after: string): { from: number; to: number; insert: string } | null {
  const shorter = Math.min(before.length, after.length);
  if (shorter === 0) return null;
  // The end first: front matter put in front of a body leaves the whole body as it was.
  let tail = 0;
  while (tail < shorter && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1;
  let head = 0;
  while (head < shorter - tail && before[head] === after[head]) head += 1;
  if (head + tail < shorter) return null;
  return { from: head, to: before.length - tail, insert: after.slice(head, after.length - tail) };
}

export function refreshNote(view: EditorView, text: string): void {
  const run = view.state.field(editorEngaged, false) === true ? singleRun(view.state.doc.toString(), text) : null;
  if (run === null) return replaceDocument(view, text);
  const changes = view.state.changes(run);
  // Past the front matter, or a caret on the first line would open it over the note.
  const start = openingCaret(text);
  const { anchor, head } = view.state.selection.main;
  const place = (at: number) => Math.max(changes.mapPos(at, 1), start);
  view.dispatch({
    changes,
    selection: { anchor: place(anchor), head: place(head) },
    annotations: [externalDoc.of(true), Transaction.addToHistory.of(false)],
  });
}
