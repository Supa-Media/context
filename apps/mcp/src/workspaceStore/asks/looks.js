/**
 * Whether someone's assistant has been through an ask (SUPA-292). Seyi, 2026-12-22: "I would even like an indicator to
 * see if my EA has read something, and wants to leave it for me to decide, or if it hasnt filtered something in my inbox
 * yet". An ask the assistant can close is closed and leaves the list; one it looked at and leaves is kept here.
 *
 *   ws.asks.leave { asks, seen, why?, from?, app?, …who is asking } → { served, ok, results: [{ ask, outcome }] }
 *   withLooks(store, reader, asks) puts `looked: null | { by, name, at, why }` on each ask
 *
 * - Only this act leaves an ask. Listing or reading asks marks nothing, so a look always means somebody said so.
 * - A look stands until something newer is said in the ask's thread, or the ask is asked again; an acknowledgement
 *   (`ack`), such as Tex telling the asker it passed the ask on, says nothing new. Then `looked` is null
 *   and the ask reads as not looked at. `seen` is when the list was read: a line that came after it answers `newer`, so
 *   words the assistant never saw are never called looked at.
 * - Whoever can open an ask's note may leave it, as they may edit the note. Missing and hidden asks answer alike. A bot
 *   can't mark what it asked itself, which would tell the person their assistant had been through it.
 * - Somebody whose card names no assistant (`delegate:`) is told nothing of asks nobody looked at: "not looked at by your
 *   assistant yet" would stand on every ask they have, for good (`looksFor`).
 * - A review carries no `looked`: who may know of one is decided by position, and it is decided, never sorted.
 */

import comments from "../../../../../packages/shared/src/comments.cjs";
import { roleThreadOf } from "../commentRoleKeys.js";
import { docAskKey } from "../docAskLines.js";
import { mailReader } from "../mailRows/reader.js";
import { standing } from "../mailRows/reads.js";
import { MAIL_ROW_TABLES as T } from "../mailRows/schema.js";
import { all } from "../mailRows/walk.js";
import { obligationId, obligations } from "../obligations.js";
import { passOnAsk } from "../texInbox.js";
import { delegateOfPrincipal, texAssists } from "../principals.js";

export const ASKS_LEAVE_OP = "ws.asks.leave";
export const MAX_LEFT = 50;
export const MAX_WHY = 200;

const OBLIGATION = /^ob-([1-9]\d{0,15})$/;
const WAITING = /^wait-(.{1,256})$/;
const made = new WeakSet();

function ready(sql) {
  if (made.has(sql)) return;
  obligations(sql);
  sql.exec("CREATE TABLE IF NOT EXISTS ws_ask_looks (ask TEXT PRIMARY KEY, asked_at INTEGER, said_at INTEGER, by TEXT NOT NULL, app TEXT, at INTEGER NOT NULL, why TEXT) WITHOUT ROWID");
  made.add(sql);
}

/** When the last comment was written in the thread a comment ask was made in, or null for an ask on a page's own line. */
function lastComment(store, row) {
  const asked = roleThreadOf(row.thread);
  if (asked === null && !row.thread.startsWith("c")) return null;
  try {
    const { threads } = comments.parseComments(new TextDecoder().decode(store.objects.get(`notes/${row.note_id}.md`).body));
    const thread = threads.find(({ id, events }) => asked !== null ? id === asked : events.some(({ kind, author, at }) => kind === "comment" && docAskKey(row.owed_by, `${id}|${author}|${at}`, true) === row.thread));
    const last = Math.max(...(thread?.events ?? []).map((event) => Date.parse(event.at)).filter(Number.isFinite));
    return Number.isFinite(last) ? last : null;
  } catch {
    return null;
  }
}

/**
 * An open ask as it stands: its note, when it was asked, when something was last said (`saidAt`), and who asked; or null.
 * `lastAt` is a mail thread's newest line of any kind, an acknowledgement too.
 */
function askNow(store, ask, now) {
  const { sql } = store;
  const thread = (id) => all(sql.exec(`SELECT note_id, state, waiting_on, since, closes_at, last_at, last_from, closed_by, reason, archived FROM ${T.threads} WHERE id = ?`, id))[0] ?? null;
  const said = (id, row) => all(sql.exec(`SELECT MAX(at) AS at FROM ${T.messages} WHERE thread = ? AND kind <> 'ack'`, id))[0]?.at ?? row?.last_at ?? null;
  const waiting = WAITING.exec(ask);
  if (waiting) {
    const row = thread(waiting[1]);
    if (row === null || row.archived !== null || standing(row, now).state !== "waiting") return null;
    return { noteId: row.note_id, askedAt: row.since, saidAt: said(waiting[1], row), lastAt: row.last_at, asker: row.last_from };
  }
  const ref = OBLIGATION.exec(ask);
  const row = ref && all(sql.exec("SELECT * FROM ws_obligations WHERE rowid = ? AND receipt IS NULL", Number(ref[1])))[0];
  if (!row || row.source === "review") return null;
  // Reopened is asked again: a look from before the close no longer stands (`reopened_at`, set by the reopen).
  const askedAt = Math.max(row.opened_at, Number(row.reopened_at ?? 0));
  if (row.source !== "mail") return { noteId: row.note_id, askedAt, saidAt: lastComment(store, row), asker: null };
  const id = `${row.note_id}:${row.thread}`;
  const held = thread(id);
  const asker = all(sql.exec(`SELECT sender FROM ${T.messages} WHERE id = ?`, `${row.note_id}:${row.opened_at}`))[0]?.sender ?? held?.last_from ?? null;
  return { noteId: row.note_id, askedAt, saidAt: said(id, held), lastAt: held?.last_at ?? null, asker };
}

/** Whether a look is of the ask as it stands now: a new message, or asking again, ends it. */
const standsAs = (look, now) => now !== null && now.askedAt === look.asked_at && (now.saidAt ?? 0) <= (look.said_at ?? 0);

/**
 * `looked` on each of a page's asks but its reviews. `reader` is whoever the answer is for (`mailReader`), who names the
 * looker as every other side is named. Call it with asks the reader was already found to see.
 */
export function withLooks(store, reader, asks, { now = Date.now() } = {}) {
  ready(store.sql);
  const kept = new Map(all(store.sql.exec("SELECT * FROM ws_ask_looks WHERE ask IN (SELECT value FROM json_each(?))", JSON.stringify(asks.map((each) => each.ask)))).map((row) => [row.ask, row]));
  for (const each of asks) {
    if (each.source === "review") continue;
    const look = kept.get(each.ask);
    const fresh = look !== undefined && standsAs(look, askNow(store, each.ask, now));
    each.looked = fresh ? { by: look.by, name: look.app ?? reader.describe(look.by).name, at: look.at, why: look.why } : null;
  }
  return asks;
}

/** Whether an open mail ask was left for the person who owes it, with nothing newer said since. */
export function leftForPerson(sql, { noteId, thread, owedBy }, now = Date.now()) {
  ready(sql);
  const look = all(sql.exec("SELECT l.* FROM ws_obligations o JOIN ws_ask_looks l ON l.ask = 'ob-' || o.rowid WHERE o.id = ? AND o.receipt IS NULL", obligationId("mail", noteId, thread, owedBy)))[0];
  return look !== undefined && standsAs(look, askNow({ sql }, look.ask, now));
}

/** Which of these open asks (`ob-…`, `wait-…`) an assistant has left for whoever they wait on, with nothing said since. */
export function leftAmong(store, asks, now) {
  ready(store.sql);
  const rows = all(store.sql.exec("SELECT ask, asked_at, said_at FROM ws_ask_looks WHERE ask IN (SELECT value FROM json_each(?))", JSON.stringify(asks)));
  return new Set(rows.filter((look) => standsAs(look, askNow(store, look.ask, now))).map((look) => look.ask));
}

/** Where a person's card says which bot is their assistant, or null where this workspace can't say. */
export function cardsIn(store) {
  const where = { bots: store.areaRoutines?.bots, facts: store.facts, areasRoot: store.facts?.jobs?.({}, null, () => true)?.jobs?.areas ?? null };
  return !where.bots || !where.facts || where.areasRoot === null ? null : where;
}

/** Who goes through this person's asks, as a mail name: their own bot, `tex`, or null for nobody. */
const assistantOf = (cards, handle) => (texAssists(cards, handle) ? "tex" : delegateOfPrincipal(cards, handle));

/**
 * Every assistant this reader has, by mail name. Their handles are the ones they came with as well as the kept ones: a
 * person who never signed a comment here is known only by the first.
 */
export function assistantsOf(cards, reader) {
  const handles = new Set([...reader.handlesOf(reader.person), ...reader.me.filter((name) => name.startsWith("@"))]);
  return new Set([...handles].map((handle) => assistantOf(cards, handle)).filter((name) => name !== null));
}

/**
 * `withLooks` for a page of asks going to `reader`: a person with no assistant hears only of looks somebody took, and
 * nobody hears that their assistant hasn't looked at what it asked them itself, which it never can (`outcomeOf`).
 */
export function looksFor(store, reader, asks, options) {
  withLooks(store, reader, asks, options);
  const cards = reader.person === null ? null : cardsIn(store);
  if (cards === null) return;
  const assistants = assistantsOf(cards, reader);
  for (const each of asks) if (each.looked === null && (assistants.size === 0 || assistants.has(each.from))) delete each.looked;
}

/** One line, as the page shows it: runs of space folded, or null for nothing said. */
const lineOf = (why) => (typeof why === "string" ? why.replace(/\s+/g, " ").trim() : "") || null;
const text = (value) => typeof value === "string" && value !== "" && value.length <= 256;

/** `ws.asks.leave`: `fields` carries who is asking, from the session, and `app`, the client a person's own look came by. */
export function serveAsksLeave(store, fields, judge, { now = Date.now() } = {}) {
  if (!store?.mailRows || !store.sql || !judge) return { served: false };
  const refused = (error) => ({ served: true, ok: false, error });
  const { asks, seen, from } = fields;
  const why = lineOf(fields.why);
  if (!Array.isArray(asks) || asks.length === 0 || asks.length > MAX_LEFT || !asks.every(text) || !Number.isSafeInteger(seen) || seen <= 0) return refused("invalid");
  if (why !== null && why.length > MAX_WHY) return refused("why");
  const reader = mailReader(store, fields, judge);
  // One connection may be several bots, so such a one says which of them looked.
  const names = reader.person === null ? reader.actors : reader.me.slice(0, 1);
  const by = from === undefined ? (names.length === 1 ? names[0] : null) : names.includes(from) ? from : null;
  if (by === null) return refused("from");
  ready(store.sql);
  const outcomeOf = (ask) => {
    const stands = askNow(store, ask, now);
    const row = stands === null ? null : store.rows.byNoteId(stands.noteId);
    if (row === null || row === undefined || !judge.sees(row)) return "not_found";
    if (reader.person === null && reader.isMe(stands.asker)) return "own";
    if (Math.max(stands.askedAt ?? 0, stands.saidAt ?? 0, stands.lastAt ?? 0) > seen) return "newer";
    store.sql.exec(
      "INSERT INTO ws_ask_looks (ask, asked_at, said_at, by, app, at, why) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (ask) DO UPDATE SET asked_at = excluded.asked_at, said_at = excluded.said_at, by = excluded.by, app = excluded.app, at = excluded.at, why = excluded.why",
      ask, stands.askedAt, stands.saidAt, by, reader.person !== null && text(fields.app) ? fields.app : null, now, why,
    );
    // Leaving what Tex has is passing it on: it is the person's from here.
    passOnAsk(store, obligations(store.sql), ask, now);
    return "left";
  };
  return { served: true, ok: true, results: [...new Set(asks)].map((ask) => ({ ask, outcome: outcomeOf(ask) })) };
}
