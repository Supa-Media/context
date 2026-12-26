import type { EditorState, RestoredDraft } from "../editor";
import type { OpenNote } from "../types";

/**
 * The text the editor was holding at `from`, when it is still on `from` and
 * holds something the bucket's copy at the new name does not: typing that went
 * on while a rename was in flight. Read at the moment the answer lands rather
 * than when the rename was asked for, so a word typed during the read itself is
 * not the one dropped.
 */
export function carriedDraft(
  from: string | undefined,
  note: OpenNote,
  shown: EditorState,
  shared: ReadonlySet<string>,
): RestoredDraft | undefined {
  if (from === undefined || note.readOnly || note.encrypted === true) return undefined;
  // A shared document carries its own keystrokes across a rename; the room
  // at the new name is the authority there, not this draft.
  if (shared.has(from)) return undefined;
  if ((shown.path !== from && shown.path !== note.path) || shown.draft === note.text || shown.draft === shown.baseline) return undefined;
  return { text: shown.draft, status: "dirty", typedHere: true };
}
