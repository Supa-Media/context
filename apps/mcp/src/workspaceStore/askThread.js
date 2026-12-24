/**
 * Where the thread of a queued mail ask is once it has left its note, by the mail rows (`mailRows/schema.js`). The bot
 * inbox (`botInbox.js`) and the ask states (`askStates.js`) keep an ask by note and thread, and nothing told them when
 * the thread was archived or moved, so a finished ask came back on every check with no way to close it.
 *
 *   - `null`: leave the ask as it is. Its thread is still in its note, is still owed, or nothing here says where it is.
 *   - `{ ended: true }`: its thread ended somewhere else, and nothing in it is owed.
 *   - `{ movedTo: noteId }`: its thread is live in another note, still open or still owed: the ask follows it.
 *
 * A thread is found by its own row, else by the ask's line, whose time and sender stay the same wherever it is kept: a
 * copy archived before its folder was renamed is filed under the old path, and its rows name no live note.
 *
 * An ask lost is worse than one kept too long, so every doubt answers `null`: a note not read in full (`wholeNote`), a
 * line that could be another ask's (`lineOf`), an ask in the thread that whoever it named never answered (`owedIn`).
 */

import mail from "../../../../packages/shared/src/mail.cjs";
import { deliveredKind } from "../mail/kinds.js";
import { MAIL_ROW_TABLES as T, seqOf } from "./mailRows/schema.js";
import { standing } from "./mailRows/reads.js";
import { linesOf } from "./mailRows/shapes.js";
import { MAX_NOTE_BYTES } from "./mailRows/writer.js";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const text = (value) => typeof value === "string" && value !== "";
const THREAD = "id, note_id, state, waiting_on, since, closes_at, closed_by, reason, archived";

/**
 * How much earlier than its line a queue row's time can be. The queue keeps the line's time or its own clock's,
 * whichever is earlier (`botInbox.js` `add`), and that clock can be behind the one the line was stamped by: 143 ms on
 * one ask (SB-121, 2026-12-24), which then matched no line and stayed listed.
 */
export const CLOCK_BEHIND_MS = 2000;

/** Whether every note's mail is in the rows, this one's too: until then, a thread not found may only be unread. */
function rowsReady(sql, noteId) {
  if (all(sql.exec("SELECT 1 AS hit FROM sqlite_master WHERE type = 'table' AND name = 'ws_mail_fill'")).length === 0) return false;
  const marks = all(sql.exec("SELECT name FROM ws_mail_fill WHERE name IN ('filled', ?)", `failed:${noteId}`)).map((row) => row.name);
  return marks.length === 1 && marks[0] === "filled";
}

/**
 * Whether a note's rows hold all the mail it has now: made from the version stored, or no rows because it has no mail.
 * One too large to read, one whose read throws, one whose rows failed and one saved while the rows were off all answer
 * false.
 */
function wholeNote(sql, objects, noteId) {
  try {
    return matchesStored(sql, objects, noteId);
  } catch (error) {
    // One note that can't be read keeps its own asks, and never fails a bot's check-in or the alarm for the rest.
    console.log(JSON.stringify({ event: "ask_thread_unread", noteId, reason: String(error?.name ?? "Error") }));
    return false;
  }
}

function matchesStored(sql, objects, noteId) {
  const key = `notes/${noteId}.md`;
  const head = objects?.head?.(key) ?? null;
  if (head === null || head.size > MAX_NOTE_BYTES) return false;
  const made = all(sql.exec(`SELECT etag FROM ${T.sources} WHERE note_id = ?`, noteId))[0];
  if (made !== undefined) return made.etag === head.etag;
  const body = objects.get(key, {})?.body;
  return body !== undefined && body !== null && linesOf(new TextDecoder().decode(body)).ids.size === 0;
}

/** A thread's own id within its note; one that stood aside for a newer thread (`writer.js` `standAside`) has a tail. */
const shortId = (id) => id.slice(id.lastIndexOf(":") + 1).replace(/~.*$/, "");

/**
 * The ask's own line, wherever it is kept now, a live one first; null where there is none, or where it can't be told
 * from another's. One bot can write to two notes in the same millisecond, and both threads then have the same id. So
 * the line is the one in the ask's own thread `own`, or another with the same words to the same reader; with no such
 * thread, it must name one of `names`.
 */
function lineOf(sql, { thread, sender, at, names }, own) {
  if (!text(sender) || !Number.isSafeInteger(at)) return null;
  const near = linesFrom(sql, sender, at).filter((line) => shortId(line.thread) === thread);
  const exact = near.filter((line) => line.at === at);
  // With no line at the row's own time, the one just after it, unless there are several it could be.
  const same = exact.length > 0 ? exact : near.every((line) => line.at === near[0].at) ? near : [];
  const known = own === null ? same.filter((line) => names.includes(nameOf(line.recipient))) : same.filter((line) => line.thread === own.id);
  if (known.length === 0 || known.some((line) => line.recipient !== known[0].recipient || line.text !== known[0].text)) return null;
  const lines = same.filter((line) => line.recipient === known[0].recipient && line.text === known[0].text);
  return lines.find((line) => line.archived === null) ?? lines[0];
}

/** What `sender` wrote from `at` until `CLOCK_BEHIND_MS` later, in every note. */
const linesFrom = (sql, sender, at) =>
  all(sql.exec(`SELECT thread, note_id, recipient, text, archived, at FROM ${T.messages} WHERE sender = ? AND seq >= ? AND seq < ? ORDER BY seq`, sender, seqOf(at), seqOf(at + CLOCK_BEHIND_MS + 1)));

/**
 * Whether the ask's line is, or may be, in another thread of its own note: two threads there can share a short id, and
 * once both are in one archive copy only the older one keeps it (`mail.cjs`), so the row would be judged by the wrong
 * thread.
 */
const inAnother = (sql, { noteId, sender, at }, own) =>
  text(sender) && Number.isSafeInteger(at) && linesFrom(sql, sender, at).some((line) => line.note_id === noteId && line.thread !== own.id);

const nameOf = (name) => (text(name) ? name.toLowerCase() : "");

/**
 * Whether anyone still owes an answer in a thread, each asker and reader kept apart: a line that names a reader asks
 * that reader, and only that reader's own later line back to the asker answers it. A question back answers nothing: the
 * work it asks about is still to do. Nor does a line to a third name, or one to everyone from a name that owes several.
 * A plain line that answers its reader's ask asks nothing back. An ack answers nothing, and a close ends every ask.
 *
 * Read for everyone and not only the ask's bot, because its row can't say who the line first named: an area's holder
 * and a backup keep asks sent to another. A position's asks have a list of their own (`positionMail.js`) and are never
 * kept in a bot's queue.
 */
function owedIn(sql, id) {
  const owed = new Map(); // who owes → whom
  for (const line of all(sql.exec(`SELECT sender, recipient, kind, mail_kind FROM ${T.messages} WHERE thread = ? ORDER BY seq`, id))) {
    if (line.kind === "close") owed.clear();
    if (mail.SILENT_KINDS.includes(line.kind)) continue;
    const [from, to] = [nameOf(line.sender), nameOf(line.recipient)];
    const asks = deliveredKind(line.mail_kind) === "ask";
    const answers = !asks && owed.get(from)?.has(to) === true;
    if (!asks) settle(owed.get(from), to);
    if (answers || to === "" || to === from || to === mail.EVERYONE || to.startsWith("role:")) continue;
    owed.set(to, (owed.get(to) ?? new Set()).add(from));
  }
  return [...owed.values()].some((askers) => askers.size > 0);
}

/** What a line that is no question answers of what its sender owes: its reader's asks, or the only asker's when to all. */
function settle(askers, to) {
  if (to !== "" && to !== mail.EVERYONE) askers?.delete(to);
  else if (askers?.size === 1) askers.clear();
}

/**
 * @param {{ noteId: string|null, thread: string|null, sender: string|null, at: number, names: any[] }} ask `names`: the
 *   bot that keeps it, and the one it was handed from
 * @param {any} objects the note store, to know a note was read in full; without it nothing ends or moves
 */
export function threadPlace(sql, objects, { noteId, thread, sender, at, names }, now) {
  if (!text(noteId) || !text(thread) || !rowsReady(sql, noteId)) return null;
  const byId = (id) => all(sql.exec(`SELECT ${THREAD} FROM ${T.threads} WHERE id = ?`, id))[0] ?? null;
  const own = byId(`${noteId}:${thread}`);
  if (own !== null && own.archived === null) return null;
  const line = lineOf(sql, { thread, sender, at, names: names.filter(text).map(nameOf) }, own);
  if (own !== null && line === null && inAnother(sql, { noteId, sender, at }, own)) return null;
  // A live copy of the line wins over the archive's: the thread went on there.
  const found = line !== null && (own === null || line.archived === null) ? byId(line.thread) : own;
  if (found === null) return null;
  const owed = owedIn(sql, found.id);
  // Still open in its archive copy (`shapes.js` `rowsOf`): it was never finished, so it stays.
  if (found.archived !== null && (owed || (found.reason === "archived" && found.closed_by === null))) return null;
  // Last, for a read of a note's text is dear, and most asks are settled above.
  if (!wholeNote(sql, objects, noteId) || !wholeNote(sql, objects, found.archived ?? found.note_id)) return null;
  if (found.archived !== null) return { ended: true };
  return !owed && standing(found, now).state === "closed" ? { ended: true } : { movedTo: found.note_id };
}
