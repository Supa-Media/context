/**
 * How a message, a thread and a note's own line reach their tables (SUPA-292, `docs/decisions/note-mail-rows.md`), for
 * `writer.js` alone. A message's words go to `ws_mail_words` under the same number, and what a list of chats needs is
 * worked out from the thread rows, so nothing here can say something the rows do not.
 */

import { MESSAGE_FIELDS, THREAD_FIELDS, membersIn, sidesOf } from "./shapes.js";
import { seqOf } from "./schema.js";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
/** Where a line may name the other positions it is owed by: its first words (`mail.cjs` `alsoOf`). */
const ALSO_WITHIN = 1_000;

const MESSAGE_COLUMNS = ["seq", "id", ...MESSAGE_FIELDS];
const PUT_MESSAGE = `INSERT INTO ws_mail_messages (${MESSAGE_COLUMNS.join(", ")}) VALUES (${MESSAGE_COLUMNS.map(() => "?").join(", ")})
  ON CONFLICT(id) DO UPDATE SET ${MESSAGE_FIELDS.map((field) => `${field} = excluded.${field}`).join(", ")}`;
const PUT_THREAD = `INSERT INTO ws_mail_threads (id, ${THREAD_FIELDS.join(", ")}) VALUES (?${", ?".repeat(THREAD_FIELDS.length)})
  ON CONFLICT(id) DO UPDATE SET ${THREAD_FIELDS.map((field) => `${field} = excluded.${field}`).join(", ")}`;

/** What `ws_mail_notes` says of a note's threads, live and archived, or null when it has none. */
export function countsOf(sql, noteId) {
  const row = all(sql.exec("SELECT COUNT(*) AS threads, SUM(state != 'closed') AS open, MAX(last_at) AS last_at FROM ws_mail_threads WHERE note_id = ?", noteId))[0];
  return Number(row?.threads ?? 0) === 0 ? null : { threads: Number(row.threads), open: Number(row.open), last_at: Number(row.last_at) };
}

/** Who each of a note's messages is from, to and owed by, once each. */
export const linesFor = (sql, noteId) =>
  all(sql.exec("SELECT DISTINCT sender, recipient, CASE WHEN instr(substr(text, 1, ?), '[also: ') > 0 THEN substr(text, 1, ?) ELSE '' END AS text FROM ws_mail_messages WHERE note_id = ?", ALSO_WITHIN, ALSO_WITHIN, noteId));

export function mailRowTables(sql) {
  const one = (query, ...binds) => all(sql.exec(query, ...binds))[0] ?? null;

  /** The number a new message takes: its time's, or the next one free. */
  function freeSeq(at) {
    let seq = seqOf(at);
    while (one("SELECT 1 AS taken FROM ws_mail_messages WHERE seq = ?", seq) !== null) seq += 1;
    return seq;
  }

  return {
    putMessage(row, topic) {
      const seq = one("SELECT seq FROM ws_mail_messages WHERE id = ?", row.id)?.seq ?? freeSeq(row.at);
      sql.exec(PUT_MESSAGE, seq, row.id, ...MESSAGE_FIELDS.map((field) => row[field]));
      sql.exec("INSERT OR REPLACE INTO ws_mail_words (rowid, topic, text) VALUES (?, ?, ?)", seq, topic, row.text);
    },

    dropMessage(id) {
      const seq = one("SELECT seq FROM ws_mail_messages WHERE id = ?", id)?.seq;
      if (seq === undefined) return;
      sql.exec("DELETE FROM ws_mail_words WHERE rowid = ?", seq);
      sql.exec("DELETE FROM ws_mail_messages WHERE id = ?", id);
    },

    /** Put after its messages: a new name reaches the words of every one of them. */
    putThread(row) {
      const was = one("SELECT topic FROM ws_mail_threads WHERE id = ?", row.id)?.topic;
      sql.exec(PUT_THREAD, row.id, ...THREAD_FIELDS.map((field) => row[field]));
      if (was !== undefined && was !== row.topic) sql.exec("UPDATE ws_mail_words SET topic = ? WHERE rowid IN (SELECT seq FROM ws_mail_messages WHERE thread = ?)", row.topic, row.id);
    },

    dropThread(id) {
      sql.exec("DELETE FROM ws_mail_threads WHERE id = ?", id);
    },

    /** An archived thread takes another id. */
    moveArchived(from, to) {
      sql.exec("UPDATE ws_mail_messages SET thread = ? WHERE thread = ? AND archived IS NOT NULL", to, from);
      sql.exec("UPDATE ws_mail_threads SET id = ? WHERE id = ? AND archived IS NOT NULL", to, from);
    },

    /**
     * The note's own row and its sides, from its thread rows. `joined` is who is in its mail now and `gone` who
     * left it, and `grouped` a group's name and members (each kept as it was when left out), and `added` the only lines a save put in, when that is all it did.
     */
    refresh(noteId, { chat, etag, joined, gone, grouped, added = null }) {
      const counts = countsOf(sql, noteId);
      const was = one("SELECT * FROM ws_mail_notes WHERE note_id = ?", noteId);
      const wasSides = new Map(all(sql.exec("SELECT side, last_at FROM ws_mail_sides WHERE note_id = ?", noteId)).map((row) => [row.side, row.last_at]));
      const dropSide = (side) => sql.exec("DELETE FROM ws_mail_sides WHERE side = ? AND last_at = ? AND note_id = ?", side, wasSides.get(side), noteId);
      if (counts === null) {
        if (was !== null) sql.exec("DELETE FROM ws_mail_notes WHERE note_id = ?", noteId);
        for (const side of wasSides.keys()) dropSide(side);
        return;
      }
      const group = grouped === undefined ? (was?.grouped ?? null) : grouped;
      const names = joined ?? JSON.parse(was?.joined ?? "[]");
      sql.exec(
        `INSERT INTO ws_mail_notes (note_id, chat, last_at, threads, open, joined, etag, gone, grouped) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(note_id) DO UPDATE SET chat = excluded.chat, last_at = excluded.last_at, threads = excluded.threads, open = excluded.open, joined = excluded.joined, etag = excluded.etag, gone = excluded.gone, grouped = excluded.grouped`,
        noteId, chat, counts.last_at, counts.threads, counts.open, JSON.stringify(names), etag, gone === undefined ? (was?.gone ?? null) : JSON.stringify(gone), group,
      );
      const same = added !== null && was !== null && was.joined === JSON.stringify(names) && (was.grouped ?? null) === group;
      const sides = new Set(sidesOf({ chat, noteId, joined: names, members: membersIn(group), lines: same ? added : linesFor(sql, noteId) }));
      if (same) for (const side of wasSides.keys()) sides.add(side);
      for (const side of wasSides.keys()) if (!sides.has(side) || wasSides.get(side) !== counts.last_at) dropSide(side);
      for (const side of sides) if (wasSides.get(side) !== counts.last_at) sql.exec("INSERT INTO ws_mail_sides (side, last_at, note_id) VALUES (?, ?, ?)", side, counts.last_at, noteId);
    },
  };
}
