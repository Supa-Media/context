/**
 * Where the thread of a queued mail ask is once it has left its note, by the mail rows (`mailRows/schema.js`). The bot
 * inbox (`botInbox.js`) and the ask states (`askStates.js`) keep an ask by note and thread, and nothing told them when
 * the thread was archived or moved, so a finished ask came back on every check with no way to close it.
 *
 *   - `null`: leave the ask as it is. Its thread is still in its note, is still owed, or nothing here says where it is.
 *   - `{ ended: true }`: its thread ended somewhere else, and nothing in it is owed by the bot.
 *   - `{ movedTo: noteId }`: its thread is live in another note, still open or still owed: the ask follows it.
 *
 * A thread is found by its own row, else by the ask's line, whose time and sender stay the same wherever it is kept: a
 * copy archived before its folder was renamed is filed under the old path, and its rows name no live note.
 */

import { deliveredKind } from "../mail/kinds.js";
import { MAIL_ROW_TABLES as T, seqOf } from "./mailRows/schema.js";
import { standing } from "./mailRows/reads.js";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const text = (value) => typeof value === "string" && value !== "";
const THREAD = "id, note_id, state, waiting_on, since, closes_at, closed_by, reason, archived";

/** Whether every note's mail is in the rows, this one's too: until then, a thread not found may only be unread. */
function rowsReady(sql, noteId) {
  if (all(sql.exec("SELECT 1 AS hit FROM sqlite_master WHERE type = 'table' AND name = 'ws_mail_fill'")).length === 0) return false;
  const marks = all(sql.exec("SELECT name FROM ws_mail_fill WHERE name IN ('filled', ?)", `failed:${noteId}`)).map((row) => row.name);
  return marks.length === 1 && marks[0] === "filled";
}

/** A thread's own id within its note; one that stood aside for a newer thread (`writer.js` `standAside`) has a tail. */
const shortId = (id) => id.slice(id.lastIndexOf(":") + 1).replace(/~.*$/, "");

/** The ask's own line, wherever it is kept now, a live one first. */
function lineOf(sql, { thread, sender, at }) {
  if (!text(sender) || !Number.isSafeInteger(at)) return null;
  const lines = all(sql.exec(`SELECT thread, recipient, archived FROM ${T.messages} WHERE sender = ? AND seq >= ? AND seq < ? AND at = ?`, sender, seqOf(at), seqOf(at + 1), at)).filter((line) => shortId(line.thread) === thread);
  return lines.find((line) => line.archived === null) ?? lines[0] ?? null;
}

/** Whether a line asked one of `names` something it never answered and nobody closed. An ack answers nothing. */
function unanswered(sql, id, names) {
  let owed = false;
  for (const line of all(sql.exec(`SELECT sender, recipient, kind, mail_kind FROM ${T.messages} WHERE thread = ? ORDER BY seq`, id))) {
    if (line.kind === "close") owed = false;
    else if (line.kind === "ack" || line.kind === "topic") continue;
    else if (names.includes(line.sender)) owed = false;
    else if (names.includes(line.recipient) && (line.kind === "ask" || deliveredKind(line.mail_kind) === "ask")) owed = true;
  }
  return owed;
}

/** @param {{ noteId: string|null, thread: string|null, sender: string|null, at: number, names: any[] }} ask `names`: who owes it */
export function threadPlace(sql, { noteId, thread, sender, at, names }, now) {
  if (!text(noteId) || !text(thread) || !rowsReady(sql, noteId)) return null;
  const byId = (id) => all(sql.exec(`SELECT ${THREAD} FROM ${T.threads} WHERE id = ?`, id))[0] ?? null;
  const own = byId(`${noteId}:${thread}`);
  if (own !== null && own.archived === null) return null;
  const line = lineOf(sql, { thread, sender, at });
  // A live copy of the line wins over the archive's: the thread went on there.
  const found = line !== null && (own === null || line.archived === null) ? byId(line.thread) : own;
  if (found === null) return null;
  // Whoever the line itself names owes it too: an ask handed on, or sent to a seat, is kept under another name.
  const owed = unanswered(sql, found.id, [...names, line?.recipient].filter(text));
  if (found.archived !== null) {
    // Still open in its copy (`shapes.js` `rowsOf`): it was never finished, so it stays.
    const open = found.reason === "archived" && found.closed_by === null;
    return owed || open ? null : { ended: true };
  }
  return !owed && standing(found, now).state === "closed" ? { ended: true } : { movedTo: found.note_id };
}
