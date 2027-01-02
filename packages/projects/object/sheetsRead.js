/**
 * Which save of each lifecycle sheet was last read here, and under which rules (`mode`: the routing's, `project-off`, or `project-parked`
 * and `project-archived` for one that asks nobody), so a sweep knows what it has not seen (`lifecycleAsks.js`, SUPA-542).
 * Kept in the record Context keeps for any app (`workspaceStore/lastRead.js`).
 */

/** The app's name there. */
export const READER = "lifecycle";

/** What the record says of a sheet, `{etag, mode}`, or undefined for one never read. */
export function readHere(db, noteId) {
  const held = db.lastRead().of(READER, noteId);
  return held && { etag: held.etag, mode: held.said };
}

export const keepRead = (db, noteId, { etag, mode }) => db.lastRead().keep(READER, noteId, { etag, said: mode });

export function sheetsRead({ db }) {
  return {
    of: (noteId) => readHere(db, noteId),
    /** The same of every sheet, a Map by note ID. */
    all: () => new Map(db.lastRead().all(READER).map(({ note_id: noteId, etag, said }) => [noteId, { etag, mode: said }])),
    kept: (noteId, read) => keepRead(db, noteId, read),
    /** Every sheet read under the routing's rules is to be read again, once after a gateway without Projects ran. */
    again() {
      for (const { note_id: noteId, etag, said } of db.lastRead().all(READER)) if (said.startsWith("routing-")) keepRead(db, noteId, { etag, mode: "" });
    },
  };
}
