/**
 * Asks closed or answered right where they sit in the Asks list (SUPA-292), inside the workspace's object. The gateway's
 * act (`asks/closeAsks.js`) looks first, writes the line that tells the asker, and then settles here.
 *
 *   look    what each ask is, for a reader who may open its note: its thread, who asked, and who else still owes there
 *   settle  the receipt of each: who closed it, for whom, why, and under which power or rule
 *
 * An ask is named as the list names it: `ob-<row>`, an obligation, or `wait-<thread id>`, a thread that waits on somebody
 * with no obligation behind it (`mailRows/waits.js`). A wait gets its obligation as it is settled, so every close is in
 * one table. A missing ask and one the reader may not see answer alike.
 *
 * Whether the caller may edit the note is the gateway's to check, with the session's own rules; nothing here asks who
 * owes the ask or holds which power (Seyi, 2026-12-22, `docs/decisions/note-mail-rows.md`).
 */

import { finishedWork } from "./asks/finishedWork.js";
import { escalation, reached } from "./mailRows/escalations.js";
import { hasLeft } from "./asks/list.js";
import { FINISHED } from "./projectFinished.js";
import { acceptsComment, askerOf, isApproval, settledIn } from "./mailRows/asks.js";
import { mailReader } from "./mailRows/reader.js";
import { MAIL_ROW_TABLES as T } from "./mailRows/schema.js";
import { threadKeyOf } from "./mailRows/seen.js";
import { handlesKept, seatHeldBy } from "./mailRows/sameChat.js";
import { obligations } from "./obligations.js";
import { placeOf, refOf, seatOfRow } from "./owedList.js";
import { roleThreadOf, roleWho } from "./commentRoleKeys.js";
import { namesOf, seatOf } from "./positionMail.js";

/** The most asks one act takes. */
export const MAX_ASKS = 50;
export const MAX_REASON = 200;
/** How long ago a page's own receipt may be to have come from the comment this act just wrote. */
const OWN_LINE_MS = 30_000;
const KINDS = Object.freeze(["close", "reply"]);
const LIFECYCLE = "lifecycle:";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const text = (value, max = 256) => typeof value === "string" && value.trim() !== "" && value.length <= max;
const orNull = (value, max) => (text(value, max) ? value : null);

export const refRow = (ask) => {
  const match = /^ob-([1-9][0-9]{0,15})$/.exec(ask);
  return match === null ? null : Number(match[1]);
};
const waitKey = (ask) => (typeof ask === "string" && ask.startsWith("wait-") ? threadKeyOf(ask.slice(5)) : null);

/** Who a thread's `waiting_on` is, as an obligation names its debtor: `{ by, position, person }`. */
export function debtorOf(sql, reader, waitingOn) {
  const name = waitingOn.replace(/^role:/, "");
  const seat = name.startsWith("@") ? null : seatOf(reader.seats, name);
  if (seat) return text(seat.actor) ? { by: seat.actor, position: seat.id, person: seat.kind === "human" } : { by: seat.id, position: seat.id, person: false };
  if (!name.startsWith("@")) return { by: name, position: null, person: false };
  const by = handlesKept(sql).find((each) => each.handle === name)?.account ?? name;
  return { by, position: seatHeldBy(reader.seats, by)?.id ?? null, person: true };
}

const threadRow = (sql, id) => all(sql.exec(`SELECT id, note_id, chat, topic, opened_by, state, waiting_on, last_at, COALESCE(since, last_at) AS since, archived FROM ${T.threads} WHERE id = ?`, id))[0] ?? null;
export const obligationAt = (sql, ref) => all(sql.exec("SELECT rowid AS ref, * FROM ws_obligations WHERE rowid = ?", ref))[0] ?? null;

/** The reader and the few things a look and a settle share. */
export function openCtx(store, fields, judge) {
  const reader = mailReader(store, fields, judge);
  return { store, sql: store.sql, reader, comments: new Map(), pathOf: (noteId) => store.rows.byNoteId(noteId)?.path ?? null, sees: (path) => judge.sees({ path }) };
}

/** Whether this reader is shown a position's review at all: it is owed by, or under, a seat of theirs. */
function mayKnowReview(ctx, row) {
  const seat = seatOfRow(ctx.reader.seats, row);
  return ctx.reader.actors.includes(row.owed_by) || (seat !== null && (ctx.reader.mine.has(seat.id) || ctx.reader.team.has(seat.id)));
}

function settledWait(ctx, thread) {
  const debtor = debtorOf(ctx.sql, ctx.reader, thread.waiting_on);
  const seat = seatOfRow(ctx.reader.seats, { position: debtor.position, owed_by: debtor.by });
  if (!seat && !ctx.reader.actors.includes(debtor.by)) return false;
  const wait = { id: thread.id, noteId: thread.note_id, at: thread.since, seat };
  return settledIn(ctx, [wait])(wait);
}

/** An ask as it stands: `{ row, wait, thread, path }`, or null where there is none this reader may know of. */
function find(ctx, ask) {
  const { sql } = ctx;
  const ref = typeof ask === "string" ? refRow(ask) : null;
  if (ref !== null) {
    const row = obligationAt(sql, ref);
    const path = row === null ? null : placeOf(row, ctx.pathOf, ctx.sees);
    if (path === null || (row.source === "review" && path === row.note_id && !mayKnowReview(ctx, row))) return null;
    return { row, wait: null, path, thread: row.source === "mail" ? threadRow(sql, `${row.note_id}:${row.thread}`) : null };
  }
  const key = waitKey(ask);
  const thread = key === null ? null : threadRow(sql, ask.slice(5));
  const path = thread === null ? null : ctx.pathOf(thread.note_id);
  if (path === null || !ctx.sees(path)) return null;
  const waits = thread.state === "waiting" && text(thread.waiting_on) && thread.archived === null && !settledWait(ctx, thread);
  return { row: null, wait: waits ? { ...debtorOf(sql, ctx.reader, thread.waiting_on), since: thread.since } : null, path, thread };
}

/** Everyone in a mail thread who still owes an answer, by the ask that says so. */
function openIn(ctx, noteId, short, thread) {
  const rows = all(ctx.sql.exec("SELECT rowid AS ref, position, owed_by FROM ws_obligations WHERE source = 'mail' AND note_id = ? AND thread = ? AND receipt IS NULL", noteId, short));
  const open = rows.map((row) => refOf(row.ref));
  if (thread === null || thread.state !== "waiting" || !text(thread.waiting_on) || settledWait(ctx, thread)) return open;
  // Who the thread waits on may have no obligation: closing the thread would end that wait too.
  const { by, position } = debtorOf(ctx.sql, ctx.reader, thread.waiting_on);
  return rows.some((row) => row.owed_by === by || (position !== null && row.position === position)) ? open : [...open, `wait-${thread.id}`];
}

/** The comment thread a page's ask was written in (`docAsks.js`), or null for one made from a line of the page. */
function commentOf(sql, row) {
  const asked = roleThreadOf(row.thread);
  if (asked !== null) return asked;
  if (!row.thread.startsWith("c")) return null;
  return orNull(all(sql.exec("SELECT thread FROM ws_doc_asks WHERE note_id = ? AND key = ?", row.note_id, row.thread))[0]?.thread, 64);
}

export function describe(ctx, ask) {
  const found = find(ctx, ask);
  if (found === null) return { ask, found: false };
  const { row, wait, thread, path } = found;
  const source = row?.source ?? "mail";
  const noteId = row?.note_id ?? thread.note_id;
  // An archived thread another has taken the short id of keeps its row under a longer one, and is not written in.
  const short = row?.thread ?? threadKeyOf(thread.id).id;
  const as = row ?? { source, note_id: noteId, opened_at: thread.since };
  const mail = source === "mail";
  const seat = seatOfRow(ctx.reader.seats, row ?? { position: wait?.position, owed_by: wait?.by });
  const chain = escalation(ctx.reader, seat, as.opened_at, Date.now());
  return {
    ask,
    found: true,
    ...(chain.length && mail ? { escalatedSeats: chain.slice(1).map(seat => seat.id), waitingTurn: thread?.state === "waiting" ? { since: thread.since, who: thread.waiting_on, waitOnly: row === null } : null } : {}),
    ...(reached(ctx.reader, chain) ? {
      escalatedToMe: true,
      turn: thread?.state === "waiting" ? { since: thread.since, who: thread.waiting_on, waitOnly: row === null } : null,
    } : {}),
    ...(row === null ? {} : { ref: refOf(row.ref) }),
    open: row === null ? wait !== null : row.receipt === null,
    source,
    noteId,
    path,
    thread: short,
    // Only the note's own save moves a project on, so its pinned step is nobody's to close.
    step: source === "comment" && short.startsWith(LIFECYCLE),
    live: mail && thread !== null && thread.archived === null,
    // A thread that came from the rows has the asks still open in it; one with no row is settled on its own.
    owing: mail ? openIn(ctx, noteId, short, thread) : [],
    comment: source === "comment" ? commentOf(ctx.sql, row) : null,
    // An answer in a comment thread, or a finished project, waiting for whoever asked: closing it accepts it.
    accepts: source === "comment" && (short === FINISHED || acceptsComment(ctx, row)),
    asker: askerOf(ctx, as, thread),
    askerIsBot: false,
    // The line is written all the same; only nobody is said to have been told by it.
    askerGone: false,
    // For the workspace's policy (`asks/askPolicy.js`). A person here is an account id, so neither leaves the gateway.
    owedBy: row?.owed_by ?? wait?.by ?? null,
    position: row === null ? (wait?.position ?? null) : (seatOfRow(ctx.reader.seats, row)?.id ?? null),
    approval: source === "review" || (thread !== null && isApproval(ctx.sql, thread.id)),
    topic: thread?.topic ?? null,
    since: as.opened_at,
    due_at: Number.isSafeInteger(row?.due_at) ? row.due_at : null,
    wait,
  };
}

export const asksOf = (value) => (Array.isArray(value) && value.length >= 1 && value.length <= MAX_ASKS && value.every((ask) => text(ask, 256)) ? value : null);

/** `ws.mailrows.look`: `{ asks }` → `{ served, asks: [...] }`, one answer for each, in order. For the gateway only. */
export function lookAtAsks(store, fields, judge) {
  const asks = asksOf(fields.asks);
  if (asks === null) return { served: true, error: "invalid_request" };
  obligations(store.sql);
  const ctx = openCtx(store, fields, judge);
  const verify = fields.verify === true ? finishedWork(store, ctx.sees, { withdraw: true }) : null;
  return {
    served: true,
    asks: asks.map((ask) => {
      const said = describe(ctx, ask);
      if (verify && said.live && said.approval && said.source === "mail") {
        const row = threadRow(store.sql, said.noteId + ":" + said.thread);
        if (row?.state === "waiting") said.withdrawal = verify(row.id, row);
      }
      return said.found && said.asker !== null ? { ...said, askerIsBot: ctx.reader.botNamed(said.asker) !== null, askerGone: ctx.reader.describe(said.asker).kind === "app" || (said.source === "mail" && hasLeft(store, said.noteId, said.asker)) } : said;
    }),
  };
}

/** The obligation of a wait that never had one, opened as it was asked, so its receipt has something to clear. */
export function openWait(sql, { noteId, thread, wait }) {
  if (!text(wait?.by) || !Number.isSafeInteger(wait?.since)) return null;
  const id = obligations(sql).open({ source: "mail", noteId, thread, position: orNull(wait.position), owedBy: wait.by, at: wait.since });
  if (id === null) return null;
  // Owed by a person themselves: their own reply clears it again after a reopen (`obligations.js` `receipt`).
  if (wait.person === true) sql.exec("UPDATE ws_obligations SET via = 'returned' WHERE id = ? AND power IS NULL AND handled_by = owed_by", id);
  return all(sql.exec("SELECT rowid AS ref, * FROM ws_obligations WHERE id = ?", id))[0] ?? null;
}

export const receiptOf = (sql, id) => all(sql.exec("SELECT r.* FROM ws_obligations o JOIN ws_obligation_receipts r ON r.id = o.receipt WHERE o.id = ?", id))[0] ?? null;

/** What waited for a bot because of this ask leaves its queue, as an answer in the note would have it. */
function dropWaiting(ctx, row, path, at) {
  const { sql, store, reader } = ctx;
  const inbox = store.areaRoutines?.inbox;
  const where = { noteId: row.note_id, note: path };
  for (const bot of new Set([row.handled_by, row.owed_by])) {
    if (row.source === "comment") inbox?.dropDoc?.(bot, where, row.thread);
    else inbox?.closeAsk?.(bot, where, at, { thread: row.thread });
  }
  // A comment that asked a position: its item is held by the position (`commentRoles.js`).
  const asked = row.source === "comment" ? roleThreadOf(row.thread) : null;
  if (asked !== null) store.commentPings?.answer(text(row.position) ? roleWho(row.position) : row.owed_by, row.note_id, asked, at);
  const seat = row.source === "mail" && text(row.position) ? seatOf(reader.seats, row.position) : null;
  if (row.source !== "mail" || !text(row.position)) return;
  for (const position of seat ? namesOf(seat) : [row.position]) sql.exec("UPDATE ws_position_mail SET pending = 0 WHERE position = ? AND note_id = ? AND thread = ?", position, row.note_id, row.thread);
}

function settleOne(ctx, item, act) {
  const { sql, reader } = ctx;
  const found = find(ctx, item.ask);
  if (found === null) return { ask: item.ask, outcome: "missing" };
  const row = found.row ?? openWait(sql, { noteId: found.thread.note_id, thread: threadKeyOf(found.thread.id).id, wait: item.wait });
  if (row === null) return { ask: item.ask, outcome: "missing" };
  const owed = obligations(sql);
  const held = receiptOf(sql, row.id);
  // The line this act wrote made a receipt of its own as it was saved, a mail line's by its time (`positionMail.js`) and
  // a bot's reply to a comment as the note's (`docAsks.js`): that one is completed here. The look found the ask open.
  const byNote = held !== null && row.source === "comment" && held.kind === "resolve" && held.by === "note" && act.at - held.at < OWN_LINE_MS;
  const ours = held !== null && held.reason === null && (byNote || (item.lineAt !== null && held.at === item.lineAt));
  if (held !== null && !ours) return { ask: item.ask, outcome: "already", ref: refOf(row.ref) };
  const own = reader.actors.includes(row.owed_by) || act.by === row.owed_by || (text(row.position) && reader.mine.has(row.position));
  if (held === null) owed.settle(row.id, { by: act.by, kind: act.kind, at: item.lineAt ?? act.at });
  const kept = receiptOf(sql, row.id);
  if (kept === null) return { ask: item.ask, outcome: "missing" };
  sql.exec(
    "UPDATE ws_obligation_receipts SET kind = ?, by = ?, for_whom = ?, power = ?, reason = ?, rule = ?, rule_name = ?, line_at = ?, signed = ? WHERE id = ?",
    act.kind, act.by, own ? null : row.owed_by, act.power, act.reason, act.rule, act.ruleName, item.lineAt ?? null, act.signed, kept.id,
  );
  dropWaiting(ctx, row, found.path, act.at);
  return { ask: item.ask, outcome: "closed", ref: refOf(row.ref) };
}

/**
 * `ws.mailrows.settle`: `{ items: [{ ask, wait, lineAt }], kind, by, reason, power, rule, ruleName, signed, wake: [...] }` →
 * `{ served, results }`. `wait` is as the look gave it, since the thread it waited in may be closed by now; `lineAt` is
 * the time of the line this act wrote, or null. `wake` names the bots that asked, each told once of the thread.
 */
export function settleAsks(store, fields, judge) {
  const { items, kind, by, reason, wake = [] } = fields;
  const good = Array.isArray(items) && asksOf(items.map((item) => item?.ask)) !== null && KINDS.includes(kind) && text(by) && (reason === null || text(reason, MAX_REASON)) && Array.isArray(wake) && wake.length <= MAX_ASKS;
  if (!good) return { served: true, error: "invalid_request" };
  obligations(store.sql);
  const ctx = openCtx(store, fields, judge);
  const act = { kind, by, reason, power: orNull(fields.power), rule: orNull(fields.rule, 1024), ruleName: orNull(fields.ruleName), signed: orNull(fields.signed), at: Date.now() };
  const results = store.transact(() => items.map((item) => settleOne(ctx, { ask: item.ask, wait: item.wait ?? null, lineAt: Number.isSafeInteger(item.lineAt) ? item.lineAt : null }, act)));
  for (const each of wake) {
    const path = ctx.pathOf(each?.noteId);
    if (path !== null && ctx.sees(path) && text(each.bot)) store.botMail?.wake(each.bot, { noteId: each.noteId, note: path, from: text(each.from) ? each.from : "context", thread: orNull(each.thread, 32), topic: orNull(each.topic), version: new Date(act.at).toISOString() });
  }
  store.mailRows.changes.changed({ what: "asks" });
  return { served: true, results };
}
