/**
 * The workspace's mail notes in key order, a share at a time, for filling their rows (`writer.js`) and for checking
 * them (`check.js`). Found from the notes' own bytes, never from what the rows say is there, so a note the rows
 * missed is still found. SQLite looks for the fence, so a note with no mail never reaches this object's memory.
 */

/** Notes one ask looks at. */
const MAX_KEYS = 200;
/** Text one ask has SQLite look through, unless its first note alone is larger. */
const MAX_SCAN_BYTES = 4 * 1024 * 1024;
/** A note stored in more than one piece (`texStore/objects.js` `CHUNK_BYTES`): its fence may be cut between two. */
const ONE_CHUNK = 1024 * 1024;
const FENCE = new TextEncoder().encode("```mail");
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/**
 * `{ notes: [{ key, size }], next }`: the notes after `cursor` that may hold mail, at most `maxNotes` of them and
 * `maxBytes` in all (the first always, however large), and where to go on from, or null at the end.
 */
export function mailNotesAfter(sql, cursor, { maxBytes, maxNotes }) {
  const after = typeof cursor === "string" && cursor.startsWith("notes/") ? cursor : "notes/";
  const looked = [];
  let scanned = 0;
  const page = all(sql.exec("SELECT key, size FROM objects WHERE key > ? AND key < 'notes0' ORDER BY key LIMIT ?", after, MAX_KEYS));
  for (const { key, size } of page) {
    if (looked.length > 0 && scanned + Number(size) > MAX_SCAN_BYTES) break;
    scanned += Number(size);
    looked.push({ key, size: Number(size) });
  }
  if (looked.length === 0) return { notes: [], next: null };
  const last = looked[looked.length - 1].key;
  const holds = new Set(all(sql.exec("SELECT key FROM chunks WHERE key > ? AND key <= ? AND instr(data, ?) > 0", after, last, FENCE)).map((row) => row.key));
  const notes = [];
  let bytes = 0;
  for (const note of looked) {
    if (!holds.has(note.key) && note.size <= ONE_CHUNK) continue;
    if (notes.length > 0 && (notes.length >= maxNotes || bytes + note.size > maxBytes)) return { notes, next: notes[notes.length - 1].key };
    bytes += note.size;
    notes.push(note);
  }
  return { notes, next: looked.length < page.length || page.length === MAX_KEYS ? last : null };
}
