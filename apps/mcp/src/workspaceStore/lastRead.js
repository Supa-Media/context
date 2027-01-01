/**
 * Which save of a note an app last read, and in what words of the app's own it read it (SUPA-542): `etag` as the note's
 * row had it then, and `said`, which only the app reads. A sweep holds them against the rows as they are now, to find
 * the saves the app has not seen and the notes it has to read another way.
 *
 * `reader` is the app's own name for what it reads this way, so one app can keep several. Whom each read asked is beside
 * it (`lastAsked.js`).
 */

const SCHEMA = "CREATE TABLE IF NOT EXISTS ws_last_read (reader TEXT NOT NULL, note_id TEXT NOT NULL, etag TEXT, said TEXT NOT NULL, PRIMARY KEY (reader, note_id)) WITHOUT ROWID";
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const made = new WeakMap();

/** One a database. */
export function lastRead(sql) {
  if (made.has(sql)) return made.get(sql);
  sql.exec(SCHEMA);
  const store = Object.freeze({
    /** `{etag, said}`, or undefined for a note never read. */
    of: (reader, noteId) => all(sql.exec("SELECT etag, said FROM ws_last_read WHERE reader = ? AND note_id = ?", reader, noteId))[0],
    /** Every note `reader` read, `{note_id, etag, said}`. */
    all: (reader) => all(sql.exec("SELECT note_id, etag, said FROM ws_last_read WHERE reader = ?", reader)),
    /** The next `count` notes `reader` read after `noteId`, by ID: `{note_id}`. */
    after: (reader, noteId, count) => all(sql.exec("SELECT note_id FROM ws_last_read WHERE reader = ? AND note_id > ? ORDER BY note_id LIMIT ?", reader, noteId, count)),
    /** Written only where it differs. */
    keep(reader, noteId, { etag, said }) {
      const held = store.of(reader, noteId);
      if (held !== undefined && held.etag === etag && held.said === said) return;
      sql.exec("INSERT INTO ws_last_read (reader, note_id, etag, said) VALUES (?, ?, ?, ?) ON CONFLICT(reader, note_id) DO UPDATE SET etag = excluded.etag, said = excluded.said", reader, noteId, etag, said);
    },
  });
  made.set(sql, store);
  return store;
}
