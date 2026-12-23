/**
 * Agent Mail's asks (SUPA-292): every open obligation the reader owes, then their directs', then everyone's below them,
 * past-due ones first in each and then the newest. The rows and the rules are the unified inbox's (`owedList.js`): an
 * ask whose note the reader cannot open is left out and counted nowhere, a handle never names its debtor, no message's
 * words are said, and a person is never named by account id. A mail ask carries its thread's id, chat and topic from
 * the thread's own row.
 *
 * The three counts need every open ask once, so that is what is walked: a few short columns off one index holding only
 * open ones. What was answered is never read, and only the page's own asks are read in full.
 */

import { obligations } from "../obligations.js";
import { placeOf, refOf, seatOfRow, topicOf } from "../owedList.js";
import { positionReviews } from "../positionReviews.js";
import { headOf } from "./chatSides.js";
import { MAIL_ROW_TABLES as T } from "./schema.js";
import { all, cursorOf, nextOf, pageOf, START } from "./walk.js";

const SECTIONS = Object.freeze(["you", "directs", "team"]);
const INDEXES = [
  "CREATE INDEX IF NOT EXISTS ws_obligations_asks ON ws_obligations (opened_at, source, note_id, position, owed_by, handled_by, due_at) WHERE receipt IS NULL",
  "CREATE INDEX IF NOT EXISTS ws_obligations_asks_due ON ws_obligations (note_id, due_at) WHERE receipt IS NULL",
];
const made = new WeakSet();

/** The obligations' table, with the indexes these reads walk; made only where Agent Mail's rows are on. */
function ready(sql) {
  if (made.has(sql)) return;
  obligations(sql);
  for (const statement of INDEXES) sql.exec(statement);
  made.add(sql);
}

/** Whether any mail ask in these notes (their ids as JSON) is past when it was due. */
export function overdueIn(sql, noteIds, now) {
  ready(sql);
  return all(sql.exec("SELECT 1 FROM ws_obligations WHERE receipt IS NULL AND note_id IN (SELECT value FROM json_each(?)) AND due_at < ? AND source = 'mail' LIMIT 1", noteIds, now)).length > 0;
}

/** Every open ask this reader is shown, each with its section and place, at `now`. */
function openAsks(ctx, now) {
  const { sql, store, judge, reader } = ctx;
  ready(sql);
  if (reader.actors.length === 0) return [];
  const places = new Map();
  const place = (row) => {
    const key = `${row.source === "review"}|${row.note_id}`;
    if (!places.has(key)) places.set(key, placeOf(row, (noteId) => store.rows.byNoteId(noteId)?.path ?? null, (path) => judge.sees({ path })));
    return places.get(key);
  };
  const found = [];
  for (const row of all(sql.exec("SELECT rowid AS ref, source, note_id, position, owed_by, handled_by, opened_at, due_at FROM ws_obligations INDEXED BY ws_obligations_asks WHERE receipt IS NULL ORDER BY opened_at"))) {
    const seat = seatOfRow(reader.seats, row);
    const yours = reader.actors.includes(row.owed_by) || reader.actors.includes(row.handled_by) || (seat !== null && reader.mine.has(seat.id));
    const section = yours ? 0 : seat === null || !reader.team.has(seat.id) ? -1 : reader.directs.has(seat.id) ? 1 : 2;
    if (section === -1) continue;
    const path = place(row);
    if (path === null) continue;
    found.push({ ref: row.ref, section, path, seat, at: row.opened_at, late: Number.isSafeInteger(row.due_at) && row.due_at < now ? 0 : 1 });
  }
  return found;
}

const ordered = (a, b) => a.section - b.section || a.late - b.late || b.at - a.at || b.ref - a.ref;

function countsOf(found) {
  const counts = { you: 0, directs: 0, team: 0 };
  for (const each of found) counts[SECTIONS[each.section]] += 1;
  return counts;
}

export const countAsks = (ctx) => countsOf(openAsks(ctx, ctx.now));

/** Who asked: the mail line that opened it, or the comment it was tagged in; null where nothing kept says. */
function askerOf(ctx, row, thread) {
  if (row.source === "mail") return all(ctx.sql.exec(`SELECT sender FROM ${T.messages} WHERE id = ?`, `${row.note_id}:${row.opened_at}`))[0]?.sender ?? thread?.opened_by ?? null;
  if (row.source !== "comment" || all(ctx.sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ws_comment_pings'")).length === 0) return null;
  return all(ctx.sql.exec("SELECT sender FROM ws_comment_pings WHERE who = ? AND note_id = ? AND thread = ?", row.owed_by, row.note_id, row.thread))[0]?.sender ?? null;
}

/** Whoever an ask waits on, by a name that may be said: a position's id, a bot, a handle; never an account id. */
function waitingOn(ctx, row, seat) {
  if (seat !== null) return seat.id;
  if (row.via === "returned" || ctx.reader.actors[0] === row.owed_by) return null;
  return row.power !== null && !row.owed_by.startsWith("@") ? null : row.owed_by;
}

function askOf(ctx, found, row, now) {
  const mail = row.source === "mail" ? `${row.note_id}:${row.thread}` : null;
  const thread = mail === null ? null : all(ctx.sql.exec(`SELECT id, chat, topic, opened_by FROM ${T.threads} WHERE id = ?`, mail))[0] ?? null;
  const review = row.source === "review" && found.path === row.note_id;
  if (!review) ctx.uses(row.note_id);
  const chat = thread === null ? null : ctx.reader.chats.of(row.note_id, thread.chat);
  const due = Number.isSafeInteger(row.due_at) ? row.due_at : null;
  return {
    ask: refOf(row.ref),
    source: row.source,
    // Where it opens: a mail thread by its id, anything else by its note and its key there.
    thread: mail,
    chat,
    // Who that chat is with and what it is called, as its row in the list says; nobody for an ask that is not mail.
    ...(chat === null ? { title: null, with: [] } : headOf(ctx, chat)),
    note: found.path,
    key: mail === null ? row.thread : null,
    topic: thread?.topic ?? (review ? topicOf(() => positionReviews(ctx.sql), found.path, ctx.reader.actors, now) : null),
    from: ctx.id(askerOf(ctx, row, thread)),
    waiting_on: ctx.id(waitingOn(ctx, row, found.seat)),
    since: row.opened_at,
    due_at: due,
    overdue: due !== null && due < now,
  };
}

export function readAsks(ctx, { next }) {
  const from = cursorOf(next);
  const pinned = from !== null && from !== START;
  if (from === null || (pinned && !(Number.isSafeInteger(from.ref) && Number.isSafeInteger(from.now) && [0, 1, 2].includes(from.section) && [0, 1].includes(from.late)))) return { served: true, error: "invalid_request" };
  // What is late is judged at the first page's time, so an ask that falls due between two pages does not change places.
  const now = pinned ? from.now : ctx.now;
  const found = openAsks(ctx, now);
  const rest = found.sort(ordered).filter((each) => !pinned || ordered(from, each) < 0);
  const { items, last, more } = pageOf(rest, (each) => each);
  const rows = new Map(
    all(ctx.sql.exec("SELECT rowid AS ref, source, note_id, thread, owed_by, power, via, opened_at, due_at FROM ws_obligations WHERE rowid IN (SELECT value FROM json_each(?))", JSON.stringify(items.map((each) => each.ref)))).map((row) => [row.ref, row]),
  );
  const answer = { you: [], directs: [], team: [] };
  for (const each of items) if (rows.has(each.ref)) answer[SECTIONS[each.section]].push(askOf(ctx, each, rows.get(each.ref), now));
  return { ...answer, counts: countsOf(found), next: more ? nextOf(last.at, "", { ref: last.ref, section: last.section, late: last.late, now }) : null };
}
