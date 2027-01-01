import { liveRecordWaits, maySend } from "../../offline/filed";
import type { KeyValueStore } from "../../offline/memory";
import { closeNote, liveNote, openNote, sendInBackground } from "./noteLease";
import { documentIdOf } from "./offlineDraft";
import { isOfAnother, keptTypingIn, recordAfter, supersededKey, validRecord } from "./record";

/**
 * The server just answered a read of the note at `key`'s path with `note`.
 *
 * The device's record is kept by path, and a path outlives its note: one
 * deleted, with another made at its name, left its unsent words to cover the
 * new note. While sync was refused nothing could tell the two apart, so the
 * new note's own typing joined the old record and was set aside with it later,
 * unseen (SUPA-368). The read says which note is there now, so the old record
 * is set aside before the new note is shown or typed in, by the same rule as
 * when sync finds it (`adoptGeneration` in `durable.ts`).
 *
 * Only for an answer from the server. A copy on the device can be older than
 * the record, and would set aside words that are of the note.
 */
export async function noteAnswered(store: KeyValueStore, key: string, note: { text: string; etag: string }): Promise<void> {
  const documentId = documentIdOf(note.etag);
  if (documentId === null || !maySend(store)) return;
  const now = { documentId, text: note.text, etag: note.etag };
  // One writer at a time: a background send of these words stands down first,
  // and a controller opening the note meanwhile waits for this to be written.
  const cleared = liveNote(key) === undefined ? openNote(key) : null;
  if (cleared !== null) {
    await cleared;
    closeNote(key);
  }
  const live = liveNote(key);
  if (live !== undefined) return live(now);
  let written = () => {};
  const done = new Promise<void>((resolve) => (written = resolve));
  const release = sendInBackground(key, () => done);
  if (release === null) return;
  try {
    const record: unknown = JSON.parse((await store.get(key)) ?? "null");
    if (!maySend(store) || !validRecord(record) || !isOfAnother(record, documentId)) return;
    await store.set(supersededKey(key, record), JSON.stringify(record));
    const next = JSON.stringify(recordAfter(record, keptTypingIn(JSON.stringify(record))?.text ?? "", now, true));
    // Nothing of it is carried on, and it is set aside: a browser takes only words of its own off the disk (`tabCopies.ts`).
    if (!liveRecordWaits(next)) await store.remove(key);
    await store.set(key, next);
  } catch {
    // Unreadable or no room to set it aside: left as it is, for the controller to report.
  } finally {
    release();
    written();
  }
}
