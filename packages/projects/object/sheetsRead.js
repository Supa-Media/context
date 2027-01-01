/**
 * Which save of each lifecycle sheet was last read here, and under which rules (`mode`: the routing's, or `project-parked`
 * and `project-archived` for one that asks nobody), so a sweep knows what it has not seen (`lifecycleAsks.js`, SUPA-542).
 *
 * Kept twice at every save: in `ws_lifecycle_files`, and in the record Context keeps for any app
 * (`workspaceStore/lastRead.js`). With `CONTEXT_LIFECYCLE_ROWS = "steps"` the record answers, and the table for a sheet
 * the record has not got yet. Where the two differ, a gateway older than the record saved or let go of the sheet, so it is
 * read again, whichever is right.
 */

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const READER = "lifecycle";

/** What the record says of a sheet, `{etag, mode}`, or undefined. */
export function readHere(db, noteId) {
  const held = db.lastRead().of(READER, noteId);
  return held && { etag: held.etag, mode: held.said };
}

export const keepRead = (db, noteId, { etag, mode }) => db.lastRead().keep(READER, noteId, { etag, said: mode });

/** @param {{db: any, on: () => boolean}} deps `on`: whether the record answers. */
export function sheetsRead({ db, on }) {
  const tabled = (noteId) => all(db.exec("SELECT etag, mode FROM ws_lifecycle_files WHERE note_id = ?", noteId))[0];
  /** What is known of a sheet by both: the one there is, or no save at all where they differ. */
  const agreed = (here, there) => {
    if (here === undefined || there === undefined) return here ?? there;
    return here.etag === there.etag && here.mode === there.mode ? here : { etag: null, mode: "" };
  };
  const record = (noteId, read) => keepRead(db, noteId, read);
  return {
    /** `{etag, mode}` of a sheet, or undefined for one never read. */
    of: (noteId) => agreed(on() ? readHere(db, noteId) : undefined, tabled(noteId)),
    /** Whether a gateway older than the record wrote the table since, so what else it keeps of a sheet is older too. */
    behind(noteId) {
      const [here, there] = [readHere(db, noteId), tabled(noteId)];
      return there !== undefined && agreed(here, there) !== here;
    },
    /** The same of every sheet, a Map by note ID. */
    all() {
      // full-scan-ok: one row a sheet, and only in a sweep something flagged.
      const held = new Map(all(db.exec("SELECT note_id, etag, mode FROM ws_lifecycle_files")).map(({ note_id: noteId, etag, mode }) => [noteId, { etag, mode }]));
      if (on()) for (const { note_id: noteId, etag, said } of db.lastRead().all(READER)) held.set(noteId, agreed({ etag, mode: said }, held.get(noteId)));
      return held;
    },
    kept(noteId, { path, etag, mode, at }) {
      db.exec(
        "INSERT INTO ws_lifecycle_files (note_id, path, etag, at, mode) VALUES (?, ?, ?, ?, ?) ON CONFLICT(note_id) DO UPDATE SET path = excluded.path, etag = excluded.etag, at = excluded.at, mode = excluded.mode",
        noteId, path, etag, at, mode,
      );
      record(noteId, { etag, mode });
    },
    /** The table's row said in the record too, for a sheet not saved since there is one. */
    carry(noteId) {
      const held = tabled(noteId);
      if (held !== undefined) record(noteId, held);
    },
    /** Every sheet read under the routing's rules is to be read again. */
    again() {
      // full-scan-ok: one row a sheet, once after a gateway without Projects ran.
      db.exec("UPDATE ws_lifecycle_files SET mode = '' WHERE mode LIKE 'routing-%'");
      for (const { note_id: noteId, etag, said } of db.lastRead().all(READER)) if (said.startsWith("routing-")) record(noteId, { etag, mode: "" });
    },
  };
}
