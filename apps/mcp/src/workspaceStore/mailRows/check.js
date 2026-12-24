/**
 * Whether the mail rows say what the notes say (SUPA-292): every thread and message worked out again from each note's
 * text, by the same reader bots use (`mailThreads.cjs` `threadsOf`), and compared with its row. Any difference stops
 * the launch, so this reads and never repairs. It names differences by id and by field, never by a word of the mail.
 */

import mailThreads from "../../../../../packages/shared/src/texShared/mailThreads.cjs";
import mail from "../../../../../packages/shared/src/mail.cjs";
import { MESSAGE_FIELDS, THREAD_FIELDS, differingFields, goneNames, groupedOf, linesOf, membersIn, rowsOf, sidesOf, stateAt } from "./shapes.js";
import { countsOf, linesFor } from "./keep.js";
import { mailNotesAfter } from "./scan.js";

const { threadsOf } = mailThreads;
const { joinedNames } = mail;

/** Mail one ask compares, and differences one answer names (`differ` counts them all). */
const CHECK_BYTES = 1024 * 1024;
const CHECK_NOTES = 50;
const NAMED = 50;
/** How long one ask goes on taking shares: a whole workspace in a few asks, well inside what a caller waits. */
export const CHECK_MS = 10_000;
/** A real turn between shares: other asks get in, and the clock, which stands still while SQL runs, moves on. */
const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const noteIdOf = (key) => key.slice("notes/".length, -".md".length);

/** The fields of a note's own row, and its sides, that its thread rows do not bear out. `live` is its text's, if read. */
function summaryOff(sql, noteId, live) {
  const row = all(sql.exec("SELECT * FROM ws_mail_notes WHERE note_id = ?", noteId))[0];
  const counts = countsOf(sql, noteId);
  if (row === undefined || counts === null) return row === undefined && counts === null ? [] : ["note"];
  const off = Object.keys(counts).filter((field) => row[field] !== counts[field]);
  if (live !== null) off.push(...["chat", "etag"].filter((field) => row[field] !== live[field]));
  if (live !== null && row.joined !== JSON.stringify(live.joined)) off.push("joined");
  if (live !== null && row.gone !== null && row.gone !== JSON.stringify(live.gone)) off.push("gone");
  if (live !== null && (row.grouped ?? null) !== live.grouped && (row.grouped ?? null) !== null) off.push("grouped");
  const sides = all(sql.exec("SELECT side, last_at FROM ws_mail_sides WHERE note_id = ? ORDER BY side", noteId));
  const wanted = sidesOf({ chat: row.chat, noteId, joined: JSON.parse(row.joined), members: membersIn(row.grouped), lines: linesFor(sql, noteId) });
  if (JSON.stringify(sides.map(({ side }) => side)) !== JSON.stringify(wanted) || sides.some((side) => side.last_at !== counts.last_at)) off.push("sides");
  return off;
}

/**
 * `{ notes, threads, messages, differ, differences: [{ note_id, id?, what, fields? }], next }`. Ask again with `next` as
 * the cursor until it is null; the last answer also names rows that belong to no note.
 */
export function checkMailRows(sql, { objects, placeOf, copyRows, now }, { cursor = null } = {}) {
  const answer = { notes: 0, threads: 0, messages: 0, differ: 0, differences: [], next: null };
  const differ = (difference) => {
    answer.differ += 1;
    if (answer.differences.length < NAMED) answer.differences.push(difference);
  };
  const page = mailNotesAfter(sql, cursor, { maxBytes: CHECK_BYTES, maxNotes: CHECK_NOTES });
  answer.next = page.next;

  for (const { key } of page.notes) {
    const noteId = noteIdOf(key);
    const found = objects.get(key, {});
    if (!found?.body) continue;
    const text = new TextDecoder().decode(found.body);
    const lines = linesOf(text);
    const kept = all(sql.exec("SELECT etag FROM ws_mail_sources WHERE note_id = ?", noteId))[0];
    if (lines.ids.size === 0) {
      if (kept !== undefined) differ({ note_id: noteId, what: "extra_note" });
      continue;
    }
    answer.notes += 1;
    if (kept === undefined) {
      differ({ note_id: noteId, what: "missing_note" });
      continue;
    }
    if (kept.etag !== found.etag) differ({ note_id: noteId, what: "behind" });

    const place = placeOf(noteId);
    const live = place.archived === null;
    const wanted = live ? rowsOf(lines, { noteId, chat: place.chat }) : copyRows(noteId, lines, place);
    const where = live ? "note_id = ? AND archived IS NULL" : "archived = ?";
    for (const [table, name, fields] of [["ws_mail_messages", "messages", MESSAGE_FIELDS], ["ws_mail_threads", "threads", THREAD_FIELDS]]) {
      const stored = new Map(all(sql.exec(`SELECT * FROM ${table} WHERE ${where}`, noteId)).map((row) => [row.id, row]));
      answer[name] += wanted[name].length;
      for (const row of wanted[name]) {
        const has = stored.get(row.id);
        stored.delete(row.id);
        if (has === undefined) differ({ note_id: noteId, id: row.id, what: "missing" });
        else {
          const off = differingFields(fields, has, row);
          if (off.length > 0) differ({ note_id: noteId, id: row.id, what: "differs", fields: off });
        }
      }
      for (const id of stored.keys()) differ({ note_id: noteId, id, what: "extra" });
    }
    const summary = summaryOff(sql, place.home, live ? { chat: place.chat, etag: found.etag, joined: joinedNames(lines.events), gone: goneNames(lines.events), grouped: groupedOf(text) } : null);
    if (summary.length > 0) differ({ note_id: place.home, what: "summary", fields: summary });
    // And as a reader sees it now: a row and its `closes_at` must say what `threadsOf` says with the clock running.
    if (!live) continue;
    const at = now();
    for (const thread of threadsOf(lines.events, at, place.chat)) {
      const row = all(sql.exec("SELECT * FROM ws_mail_threads WHERE id = ?", `${noteId}:${thread.id}`))[0];
      if (row === undefined) continue;
      const seen = stateAt(row, at);
      if (seen.state !== thread.state || seen.waiting_on !== thread.waitingOn || seen.since !== (thread.since === null ? null : Date.parse(thread.since))) differ({ note_id: noteId, id: row.id, what: "state_now" });
    }
  }

  if (page.next === null) {
    for (const table of ["ws_mail_messages", "ws_mail_threads"]) {
      const stray = all(sql.exec(`SELECT DISTINCT COALESCE(archived, note_id) AS id FROM ${table} WHERE COALESCE(archived, note_id) NOT IN (SELECT note_id FROM ws_mail_sources)`));
      for (const { id } of stray) differ({ note_id: id, what: "no_note" });
    }
    for (const table of ["ws_mail_notes", "ws_mail_sides"]) {
      const stray = all(sql.exec(`SELECT DISTINCT note_id FROM ${table} WHERE note_id NOT IN (SELECT note_id FROM ws_mail_threads)`));
      for (const { note_id: noteId } of stray) differ({ note_id: noteId, what: "no_note" });
    }
    // full-scan-ok: an owner's launch check, run by hand, whose last page must look at every row for strays
    const unsearchable = all(sql.exec("SELECT DISTINCT m.note_id FROM ws_mail_messages m LEFT JOIN ws_mail_words w ON w.rowid = m.seq LEFT JOIN ws_mail_threads t ON t.id = m.thread WHERE w.text IS NOT m.text OR w.topic IS NOT t.topic"));
    for (const { note_id: noteId } of unsearchable) differ({ note_id: noteId, what: "words" });
    // full-scan-ok: an owner's launch check, run by hand, whose last page must look at every row for strays
    if (Number(all(sql.exec("SELECT (SELECT COUNT(*) FROM ws_mail_words) - (SELECT COUNT(*) FROM ws_mail_messages) AS extra"))[0].extra) > 0) differ({ what: "words_extra" });
    // full-scan-ok: an owner's launch check, run by hand, whose last page must look at every row for strays
    for (const { note_id: noteId } of all(sql.exec("SELECT note_id FROM ws_mail_sources WHERE NOT EXISTS (SELECT 1 FROM objects WHERE key = 'notes/' || note_id || '.md')"))) differ({ note_id: noteId, what: "no_note" });
  }
  return answer;
}

/**
 * Share after share (`share(cursor)` is the writer's `check`) until the notes end or `CHECK_MS` is up, added into one
 * answer of the same shape; a refusal has no `next` and is answered as it is. The notes are still found from their own
 * bytes, not from the Mail page's index: a note both that index and the rows missed is a difference this has to name.
 */
export async function checkInShares(share, { cursor = null, clock = Date.now, pause = turn } = {}) {
  const until = clock() + CHECK_MS;
  const answer = share(cursor);
  while (typeof answer.next === "string") {
    await pause();
    if (clock() >= until) break;
    const more = share(answer.next);
    for (const count of ["notes", "threads", "messages", "differ"]) answer[count] += more[count];
    answer.differences.push(...more.differences.slice(0, NAMED - answer.differences.length));
    answer.next = more.next;
  }
  return answer;
}
