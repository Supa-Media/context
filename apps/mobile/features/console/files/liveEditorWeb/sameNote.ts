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
 * The place is kept where somebody is in the note and one text is the other
 * with a run added or taken out, or with several, as long as most of the note
 * and the caret's own place in it are still there. Several is what a merge is:
 * somebody else's words near the top and your own latest letters at the end
 * (SUPA-368). Sent back to the start by it, the rest of a sentence was typed
 * into the title. Anything else is a different text, and is put on screen the
 * way opening a note does it.
 *
 * The texts can't always say where the caret goes: a letter of this person's
 * own put in at it goes before it, and somebody else's words after it. So the
 * note's sync is asked first (`placeOf`), which knows who wrote which.
 */

import { Transaction } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { externalDoc, openingCaret, replaceDocument } from "../editorSetup";
import { editorEngaged } from "../livePreview/engagement";
import { textEdits } from "../../collaboration/textEdits";
import type { SharedDoc } from "../../presence/sharedDoc";

type Run = { from: number; to: number; insert: string };

/** The one run that turns `before` into `after`, or `null` when more than that changed. */
export function singleRun(before: string, after: string): Run | null {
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

/** The runs that turn `before` into `after` around a caret at `at`, or `null` when its place is gone or little else is left. With `at` null the caret's place is known without them. */
export function runsAround(before: string, after: string, at: number | null): Run[] | null {
  const runs: Run[] = [];
  let kept = before.length;
  // Each edit's place is counted in the text as edited so far; a run's is counted in `before`.
  let shift = 0;
  for (const edit of textEdits(before, after)) {
    const from = edit.at - shift;
    if (edit.kind === "insert") {
      runs.push({ from, to: from, insert: edit.text });
      shift += edit.text.length;
      continue;
    }
    const to = from + edit.count;
    if (at !== null && from < at && at < to) return null;
    runs.push({ from, to, insert: "" });
    kept -= edit.count;
    shift -= edit.count;
  }
  if (at === null) return runs;
  return kept > 0 && kept * 2 >= Math.max(before.length, after.length) ? runs : null;
}

export function refreshNote(view: EditorView, given: string, shared?: Pick<SharedDoc, "placeOf"> | null): void {
  // As the editor holds it: its lines end in `\n` alone, whatever the file's do.
  const drawn = (part: string) => view.state.toText(part).toString();
  const text = drawn(given);
  const before = view.state.doc.toString();
  const engaged = view.state.field(editorEngaged, false) === true;
  const known = (at: number) => {
    const place = engaged ? shared?.placeOf?.(before, given, at) ?? null : null;
    return place === null ? null : drawn(given.slice(0, place)).length;
  };
  const { anchor, head } = view.state.selection.main;
  // A known place holds however little of the note is left: a short one can gain more than it had.
  const run = engaged ? singleRun(before, text) ?? runsAround(before, text, known(head) === null ? head : null) : null;
  if (run === null) return replaceDocument(view, text);
  const changes = view.state.changes(run);
  // Past the front matter, or a caret on the first line would open it over the note.
  const start = openingCaret(text);
  const place = (at: number) => Math.max(known(at) ?? changes.mapPos(at, 1), start);
  view.dispatch({
    changes,
    selection: { anchor: place(anchor), head: place(head) },
    annotations: [externalDoc.of(true), Transaction.addToHistory.of(false)],
  });
}
