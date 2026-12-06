/**
 * Long-poll and catch-up cursor for a bot's check-in (agent mail v2, change 9, the runner half; approved by Seyi
 * 2026-12-05 7:10 PM ET in @supa `projects/agent-mail-v2/doc.md`, open choice "Local runner wake: long-poll, nothing
 * to open on a home network"). The webhook half is `botWake.js`.
 *
 * - **Cursor.** Every check-in answer carries a cursor: the newest event in the bot's own mail log (`botEvents.js`
 *   `seq`). The log keeps what the queue drops, so a bot that passes its last cursor back is also told what reached
 *   it since then and is no longer waiting: answered, closed, or dropped by the queue's 50-item or 14-day limits
 *   (`botInbox.js`). An offline bot replays what it missed instead of finding only what is still queued.
 * - **Long-poll.** A check-in with `waitMs` is held here, in the object, until something new is owed to the bot or
 *   the time runs out, then answers as an ordinary check-in. With a cursor, "new" is an ask logged after it; without
 *   one, anything already waiting answers at once. A held check reads only this object's own SQL every
 *   `WAIT_LOOK_MS`, never a note, and costs the gateway one call, like an ask's held wait (`mailOps.js`).
 *
 * Only what is owed an answer counts (`isOwedAsk`'s rule: a routine, or a line to this one bot by name), only in notes
 * this reader may read, and only the bot's own: a cursor is a number in its own log, never a credential, and carries
 * no note. What it keeps: nothing of its own.
 */

import { helperOfNote } from "./botMail.js";

/** The longest one check-in is held, in milliseconds (as an ask's wait, `MAX_ASK_WAIT_S` in `tools/notes/mail.js`). */
export const MAX_CHECK_WAIT_MS = 120 * 1000;
/** How often a held check-in looks at the log: a local read, never a call. */
export const WAIT_LOOK_MS = 1000;
/** The most lines a catch-up hands back; the rest are counted. */
export const MAX_MISSED = 20;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A cursor as a bot passes it back: a whole number of at least 0, or null for none. */
export function parseCursor(value) {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (!/^\d{1,15}$/.test(text)) return null;
  return Number(text);
}

/** Whether a logged `asked` event is owed an answer, `isOwedAsk`'s rule over the log's columns. */
function owedEvent(row, path) {
  if (row.mail_kind === "routine") return true;
  if (helperOfNote(path) !== null) return false;
  if (row.addressed === "one") return true;
  return (row.addressed === null || row.addressed === undefined) && row.mail_kind === "ask";
}

/**
 * `{cursor, newSince, missed, hold}` for one bot over the object's SQL. `rows.byNoteId` gives a note's path now, so a
 * line follows its note through a move; one whose note is gone is left out.
 *
 * @param {any} sql
 * @param {{rows?: any, now?: () => number, wait?: (ms: number) => Promise<void>}} deps
 */
export function botCursor(sql, { rows = null, now = Date.now, wait = sleep } = {}) {
  function pathOf(row) {
    const key = String(row.note_key ?? "");
    if (key.startsWith("path:") || rows === null || typeof rows.byNoteId !== "function") return row.note;
    return rows.byNoteId(key)?.path ?? null;
  }

  /** The bot's owed asks logged after `after`, in notes `sees` lets this reader read, oldest first. */
  function askedAfter(bot, after, sees, limit = 200) {
    const out = [];
    for (const row of all(sql.exec("SELECT * FROM ws_bot_events WHERE bot = ? AND event = 'asked' AND seq > ? ORDER BY seq LIMIT ?", bot, after, limit))) {
      const path = pathOf(row);
      if (path === null || !owedEvent(row, path) || !sees(path)) continue;
      out.push({ seq: Number(row.seq), noteKey: row.note_key, note: path, kind: row.mail_kind === "routine" ? "routine" : "mail", from: row.sender ?? null, at: Number(row.at) });
    }
    return out;
  }

  return {
    /** The bot's cursor now: the newest event in its log, 0 when it has none. */
    cursor(bot) {
      const row = all(sql.exec("SELECT MAX(seq) AS seq FROM ws_bot_events WHERE bot = ?", bot))[0];
      return Number(row?.seq ?? 0) || 0;
    },
    /** Whether anything owed to the bot was logged after `after`, in a note this reader may read. */
    newSince(bot, after, sees) {
      return askedAfter(bot, after, sees, 50).length > 0;
    },
    /**
     * What reached the bot after `after` and is no longer waiting for it: `{lines: [{note, kind, from, at, state}],
     * more}`, `state` `answered` | `closed` | `dropped` from the log's later events for that note. `waiting` is the
     * set of paths the check-in already lists, which are not repeated here.
     */
    missed(bot, after, sees, waiting = new Set()) {
      const gone = askedAfter(bot, after, sees).filter((line) => !waiting.has(line.note));
      const lines = gone.map((line) => {
        const later = all(sql.exec("SELECT event FROM ws_bot_events WHERE bot = ? AND note_key = ? AND seq > ? AND event IN ('answered', 'closed') ORDER BY seq LIMIT 1", bot, line.noteKey, line.seq))[0];
        return { note: line.note, kind: line.kind, from: line.from, at: line.at, state: later?.event ?? "dropped" };
      });
      return { lines: lines.slice(-MAX_MISSED), more: Math.max(0, lines.length - MAX_MISSED) };
    },
    /**
     * Holds a check-in until `ready()` says something new is owed, or `waitMs` (at most `MAX_CHECK_WAIT_MS`) runs
     * out. `{held}`: how long it was held, in milliseconds.
     */
    async hold(ready, waitMs) {
      const start = now();
      const until = start + Math.min(Math.max(0, Number(waitMs) || 0), MAX_CHECK_WAIT_MS);
      while (!ready() && now() < until) await wait(Math.min(WAIT_LOOK_MS, Math.max(0, until - now())));
      return { held: now() - start };
    },
  };
}
