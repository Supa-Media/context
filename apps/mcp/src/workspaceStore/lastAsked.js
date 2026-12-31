/**
 * Who an app's own note last asked, since when, and in what words of the app's own (SUPA-542). An app that asks bots by
 * a note's content (`apps/objectAsks.js`) works out whom from the note as it is now; what no note can say is whom it had
 * asked before, so the next save can tell a new ask from an old one, and one that moved on from one that is done.
 *
 * Beside the bots' queue (`botInbox.js`), not on it: a queue's row is whoever has the ask now, and is handed over,
 * merged and closed there without the note being saved.
 *
 * What it keeps: note ids, thread keys, bot names, times, and `said`, which only the app reads.
 */

const SCHEMA =
  "CREATE TABLE IF NOT EXISTS ws_last_asked (note_id TEXT NOT NULL, thread TEXT NOT NULL, bot TEXT NOT NULL, since INTEGER NOT NULL, said TEXT NOT NULL, PRIMARY KEY (note_id, thread, bot)) WITHOUT ROWID";
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const made = new WeakMap();

/** One a database. `{of, keep}`, both by a note and what its threads begin with, one app's key (`apps/objectAsks.js`). */
export function lastAsked(sql) {
  if (made.has(sql)) return made.get(sql);
  sql.exec(SCHEMA);
  const store = Object.freeze({
    /** `{thread, bot, since, said}` of each, by thread and bot. */
    of: (noteId, key) => all(sql.exec("SELECT thread, bot, since, said FROM ws_last_asked WHERE note_id = ? AND thread >= ? AND thread < ? ORDER BY thread, bot", noteId, key, `${key}\u{10FFFF}`)),
    /** The whole list now, `asks` as `of` gives them. Only what changed is written. */
    keep(noteId, key, asks) {
      const next = new Map(asks.map((ask) => [`${ask.thread}\u0000${ask.bot}`, ask]));
      for (const held of store.of(noteId, key)) {
        const id = `${held.thread}\u0000${held.bot}`;
        const ask = next.get(id);
        if (ask === undefined) sql.exec("DELETE FROM ws_last_asked WHERE note_id = ? AND thread = ? AND bot = ?", noteId, held.thread, held.bot);
        else if (ask.since === held.since && ask.said === held.said) next.delete(id);
      }
      for (const { thread, bot, since, said } of next.values()) {
        if (!thread.startsWith(key)) throw new TypeError(`${thread} isn't kept under ${key}`);
        sql.exec("INSERT INTO ws_last_asked (note_id, thread, bot, since, said) VALUES (?, ?, ?, ?, ?) ON CONFLICT(note_id, thread, bot) DO UPDATE SET since = excluded.since, said = excluded.said", noteId, thread, bot, since, said);
      }
    },
  });
  made.set(sql, store);
  return store;
}
