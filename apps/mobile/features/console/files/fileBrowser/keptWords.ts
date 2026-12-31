import { documentIdOf } from "../../collaboration/offlineDraft";
import type { KeptTyping } from "../../collaboration/record";
import type { EditorState, RestoredDraft } from "../editor";
import type { OpenNote } from "../types";

/** Whether the kept words are of another note than this one, which has their path now or had it before. */
export function areOfAnother(note: OpenNote, kept: KeptTyping | null): boolean {
  const documentId = documentIdOf(note.etag);
  return kept !== null && documentId !== null && documentId !== documentIdOf(kept.etag);
}

/**
 * A note about to be shown, with the words this device's sync record holds for
 * it put back (SUPA-368).
 *
 * A read can also answer without the note's shared version (storage that has
 * not passed the conditional-save check). The live document opens only on a
 * shared version, so the record was never looked at and the words never shown.
 * The record knows which version it is of, so the note opens at that one, and
 * the record's own controller shows, keeps and sends the words from there.
 *
 * Never on an encrypted or read-only note: there is nothing to type into, and
 * words typed before a lock must not come back beside it. A held browser copy
 * is read-only only until the current version arrives, so it does show them.
 */
export function withKeptWords(note: OpenNote, kept: KeptTyping | null): { note: OpenNote; restored?: RestoredDraft } {
  if (kept === null || note.encrypted === true || (note.readOnly && note.heldCopy !== true)) return { note };
  const shared = documentIdOf(note.etag) === null ? { ...note, etag: kept.etag } : note;
  if (kept.text === note.text) return { note: shared };
  return { note: shared, restored: { text: kept.text, status: "dirty", baseEtag: kept.etag, keptInSync: true } };
}

/** The version the editor's seed text is of: a restored kept draft is of its stored base, not a newer read. */
export function seedEtagFor(editor: Pick<EditorState, "etag" | "draftBase" | "keptInSync">): string | null {
  return editor.keptInSync === true && editor.draftBase != null ? editor.draftBase : editor.etag;
}
