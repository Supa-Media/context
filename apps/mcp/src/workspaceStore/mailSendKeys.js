/**
 * A MAIL SEND'S KEY, SO A RETRY APPENDS NOTHING (`projects/mail-send-idempotency/about.md`, SUPA-177, signed off by
 * Steve Jobs 2026-12-08).
 *
 * A send can commit its line and then lose its answer when the isolate is killed. A whole-note write is safe to retry;
 * a mail send is not, because the retry appends the line again. So a sender may pick a key once per send and pass the
 * same key when it tries again. The workspace object keeps, per note and sender, each key it saw:
 *
 * - `at`: the time stamp of the line the send was about to append, written before the note is saved;
 * - `answer`: what the first send answered, written once the save succeeded.
 *
 * A repeat with a kept answer gets that answer back. A repeat whose first call died between saving the note and
 * keeping its answer finds the line by its `at` and sender in the note itself, so the note stays the one source of
 * truth; when the line is not there, the first send never landed and the repeat sends.
 *
 * Kept for a note's last `KEEP_PER_NOTE` sends or `KEEP_MS`, whichever is fewer. No words of a line are kept, only
 * the gateway's answer to the sender (which names the note and who it went to). Disposable: losing it means a retry
 * may duplicate, as it did before.
 */

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ws_mail_send_keys (note TEXT NOT NULL, sender TEXT NOT NULL, key TEXT NOT NULL, line_at TEXT NOT NULL, answer TEXT, kept INTEGER NOT NULL, PRIMARY KEY (note, sender, key))`,
  `CREATE INDEX IF NOT EXISTS ws_mail_send_keys_by_note ON ws_mail_send_keys (note, kept)`,
  `CREATE INDEX IF NOT EXISTS ws_mail_send_keys_by_kept ON ws_mail_send_keys (kept)`,
];

/** How long a key is kept. */
export const KEEP_MS = 24 * 60 * 60 * 1000;
/** How many keys one note keeps, newest first. */
export const KEEP_PER_NOTE = 200;
/** The longest answer kept; a longer one is cut, which only shortens what a repeat is told. */
export const MAX_ANSWER = 4000;

/** A sender's key: what it picked once for one send, such as a tool call's id. */
export const SEND_KEY = /^[A-Za-z0-9._:-]{1,200}$/;
const NAME = /^@?[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const isNote = (value) => typeof value === "string" && value.length > 0 && value.length <= 300;
const isAt = (value) => typeof value === "string" && Number.isFinite(Date.parse(value));
const rowsOf = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** The keys over a Durable Object's `sql`. `now` is a clock, for the tests. */
export function mailSendKeys(sql, { now = () => Date.now() } = {}) {
  let ready = false;
  const schema = () => {
    if (ready) return;
    for (const statement of SCHEMA) sql.exec(statement);
    ready = true;
  };
  const valid = (note, sender, key) => isNote(note) && typeof sender === "string" && NAME.test(sender) && typeof key === "string" && SEND_KEY.test(key);
  return {
    /** The send `sender` made to `note` with `key`, if it is still kept: `{at, answer}` (answer null while pending), or null. */
    get(note, sender, key) {
      if (!valid(note, sender, key)) return null;
      schema();
      const row = rowsOf(sql.exec("SELECT line_at, answer FROM ws_mail_send_keys WHERE note = ? AND sender = ? AND key = ? AND kept >= ? LIMIT 1", note, sender, key, now() - KEEP_MS))[0];
      return row ? { at: row.line_at, answer: typeof row.answer === "string" ? row.answer : null } : null;
    },

    /**
     * Keep a send: with no `answer`, the line about to be written (a send that is pending); with one, what the send
     * answered once it landed. Old keys and a note's keys past its newest `KEEP_PER_NOTE` go with it. False for a
     * record it refuses, so a malformed one never fails the send it rides on.
     */
    put(note, sender, key, { at, answer = null }) {
      if (!valid(note, sender, key) || !isAt(at)) return false;
      if (answer !== null && typeof answer !== "string") return false;
      schema();
      const kept = now();
      sql.exec(
        "INSERT INTO ws_mail_send_keys (note, sender, key, line_at, answer, kept) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (note, sender, key) DO UPDATE SET line_at = excluded.line_at, answer = excluded.answer, kept = excluded.kept",
        note,
        sender,
        key,
        at,
        answer === null ? null : answer.slice(0, MAX_ANSWER),
        kept,
      );
      sql.exec("DELETE FROM ws_mail_send_keys WHERE kept < ?", kept - KEEP_MS);
      sql.exec(
        "DELETE FROM ws_mail_send_keys WHERE note = ? AND rowid NOT IN (SELECT rowid FROM ws_mail_send_keys WHERE note = ? ORDER BY kept DESC, rowid DESC LIMIT ?)",
        note,
        note,
        KEEP_PER_NOTE,
      );
      return true;
    },
  };
}
