/**
 * How far each person has read each mail thread (SUPA-292): `ws_mail_seen`, one row per person per thread, so read and
 * unread follow the person from one device to the next. Before, each browser kept its own.
 *
 * - A row is keyed by the person's account id, which the gateway takes from the session and never from the request.
 *   Every query names one person, so one person's marks never answer for another.
 * - A mark only moves forward, and never past now: a late or repeated request changes nothing.
 * - A row whose thread is `''` means "everything up to here", so opening Agent Mail for the first time does not show
 *   years of mail as unread.
 * - A row whose thread is `unread:<thread>` is one the person marked unread themselves (Dev, 2026-12-24). It shows as
 *   unread whatever the marks say, their own last word in it included, until they read it or mark everything read.
 *
 * Bots keep their own read marks (`../mailReads.js`, `../botInbox.js`); nothing here is theirs.
 */

import { heardBack } from "./later.js";
import { MAIL_ROW_TABLES, SEEN_ALL, UNREAD } from "./schema.js";

/** The most threads one person keeps marked unread; the oldest mark makes room. */
export const MAX_UNREAD = 200;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const isPerson = (who) => typeof who === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(who);

/** A thread's id inside its note. */
export const THREAD_ID = /^t_[a-z0-9]{3,16}$/;

/**
 * `<noteId>:t_8f2a` as its note and its thread, or null. An archived thread whose short id a newer one has taken carries
 * its opener's time in milliseconds after a `~` (`writer.js` `standAside`), answered as `openedAt`.
 */
export function threadKeyOf(thread) {
  const match = typeof thread === "string" ? /^([A-Za-z0-9-]{1,128}):(t_[a-z0-9]{3,16})(?:~([1-9]\d{0,14}))?$/.exec(thread) : null;
  return match === null ? null : { noteId: match[1], id: match[2], openedAt: match[3] === undefined ? null : Number(match[3]) };
}

/** The threads `who` marked unread and has not read since. */
export const keptUnread = (sql, who) =>
  isPerson(who) ? all(sql.exec(`SELECT thread FROM ${MAIL_ROW_TABLES.seen} WHERE who = ? AND thread >= ? AND thread < ?`, who, UNREAD, UNREAD_END)).map((row) => row.thread.slice(UNREAD.length)) : [];
/** What sorts straight after every `unread:` row. */
const UNREAD_END = `${UNREAD.slice(0, -1)};`;

export function mailSeen(sql, { now = () => Date.now() } = {}) {
  const heldAt = (who, thread) => {
    const row = all(sql.exec(`SELECT seen_at FROM ${MAIL_ROW_TABLES.seen} WHERE who = ? AND thread = ?`, who, thread))[0];
    return row === undefined ? 0 : Number(row.seen_at);
  };
  return {
    /** Moves `who`'s mark on `thread` to `at` (milliseconds), and ends their own unread mark on it. Returns whether either changed. */
    mark(who, thread, at) {
      if (!isPerson(who) || typeof thread !== "string" || !Number.isSafeInteger(at) || at <= 0) return false;
      const seen = Math.min(at, now());
      const marked = heldAt(who, UNREAD + thread) > 0;
      const kept = heardBack(sql, who, thread === SEEN_ALL ? null : thread, now()) || marked;
      if (marked) sql.exec(`DELETE FROM ${MAIL_ROW_TABLES.seen} WHERE who = ? AND thread = ?`, who, UNREAD + thread);
      if (seen <= Math.max(heldAt(who, thread), heldAt(who, SEEN_ALL))) return kept;
      sql.exec(
        `INSERT INTO ${MAIL_ROW_TABLES.seen} (who, thread, seen_at) VALUES (?, ?, ?) ON CONFLICT (who, thread) DO UPDATE SET seen_at = excluded.seen_at`,
        who, thread, seen,
      );
      // A mark on everything covers the older marks beneath it. What is muted (`mute.js`) stays so.
      if (thread === SEEN_ALL) sql.exec(`DELETE FROM ${MAIL_ROW_TABLES.seen} WHERE who = ? AND thread <> '' AND NOT (thread >= 'mute' AND thread < 'mutf') AND seen_at <= ?`, who, seen);
      return true;
    },

    /** Marks `thread` unread for `who` until they read it. Returns whether it was not already. */
    unread(who, thread) {
      if (!isPerson(who) || heldAt(who, UNREAD + thread) > 0) return false;
      const oldest = `SELECT thread FROM ${MAIL_ROW_TABLES.seen} WHERE who = ? AND thread >= ? AND thread < ? ORDER BY seen_at DESC LIMIT -1 OFFSET ?`;
      sql.exec(`DELETE FROM ${MAIL_ROW_TABLES.seen} WHERE who = ? AND thread IN (${oldest})`, who, who, UNREAD, UNREAD_END, MAX_UNREAD - 1);
      sql.exec(`INSERT INTO ${MAIL_ROW_TABLES.seen} (who, thread, seen_at) VALUES (?, ?, ?)`, who, UNREAD + thread, now());
      return true;
    },

    /** When `who` last read `thread`, in milliseconds, or 0. */
    at(who, thread) {
      return isPerson(who) ? Math.max(heldAt(who, thread), heldAt(who, SEEN_ALL)) : 0;
    },
  };
}

/**
 * `ws.mailrows.seen {thread, at}`: `{served: true, ok: true, chat, at}`, or `{served: true, ok: false}` for a thread that
 * is missing or that this reader may not see, alike. `{thread, unread: true}` marks one thread unread instead, and has no
 * `at`. `thread: "all"` marks everything. Whose mark it is comes from the
 * judged fields the gateway filled in from the session.
 */
export function serveMailSeen(store, fields, judge) {
  const refused = { served: true, ok: false };
  const { thread, at, unread = false, userId: who, audience } = fields;
  if (audience !== "member" || !isPerson(who) || (unread === true ? at !== undefined : unread !== false || !Number.isSafeInteger(at) || at <= 0) || (judge?.clearance ?? null) === null) return refused;
  const seen = mailSeen(store.sql);
  if (unread && (thread === "all" || thread === "closed")) return refused;
  if (thread === "all") {
    seen.mark(who, SEEN_ALL, at);
    return { served: true, ok: true, chat: null, at: seen.at(who, SEEN_ALL) };
  }
  // The list of what others closed for them (`closedAsks.js`): a mark of the person's own, on no thread.
  if (thread === "closed") {
    seen.mark(who, thread, at);
    return { served: true, ok: true, chat: null, at: seen.at(who, thread) };
  }
  const key = threadKeyOf(thread);
  if (key === null || !store.mailRows.visible(judge).sees(key.noteId)) return refused;
  const held = all(store.sql.exec(`SELECT chat FROM ${MAIL_ROW_TABLES.threads} WHERE id = ?`, thread))[0];
  if (held === undefined) return refused;
  const moved = unread ? seen.unread(who, thread) : seen.mark(who, thread, at);
  const now = seen.at(who, thread);
  if (moved) store.mailRows.changes.changed({ note_id: key.noteId, chat: held.chat, threads: [thread], at: now, what: "seen", person: who });
  return { served: true, ok: true, chat: held.chat, at: now };
}
