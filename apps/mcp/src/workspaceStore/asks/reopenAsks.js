/**
 * Closed asks opened again (SUPA-292), inside the workspace's object. The gateway's act (`asks/reopenAsks.js`) looks
 * first, writes the line that says so, and then puts each ask back here.
 *
 *   ws.mailrows.reopen { asks }                      what each is, who closed it, and whom its line goes to
 *   ws.mailrows.reopen { items, by, signed, reason, wake }   each one put back
 *
 * An ask put back is as it was: the same row, the time it was asked and when it was due, whoever handled it, waiting in
 * the queue of the bot or the position it is owed by. Its close leaves the receipts and is kept with the reopen
 * (`reopens.js`). `reopened_at` on the row is what says it was opened again since it was asked, so no rule closes it a
 * second time.
 *
 * An ask that is missing and one the reader may not see answer alike, as they do to a close (`askCloses.js`). Whether the
 * caller may edit the note is the gateway's to check.
 */

import mail from "../../../../../packages/shared/src/mail.cjs";
import { asksOf, debtorOf, describe, obligationAt, openCtx, openWait, receiptOf, refRow } from "../askCloses.js";
import { MAIL_ROW_TABLES as T } from "../mailRows/schema.js";
import { logKindOf, obligations } from "../obligations.js";
import { obligationLog } from "../obligationLog.js";
import { refOf } from "../owedList.js";
import { namesOf, seatOf } from "../positionMail.js";
import { noteReopen, signerOf } from "./reopens.js";

const { EVERYONE } = mail;
const MAX_REASON = 200;
/** The receipts a reopen takes back. An answer is not one: the ask was met. */
const CLOSED = Object.freeze(["close", "resolve"]);

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const text = (value, max = 256) => typeof value === "string" && value.trim() !== "" && value.length <= max;
const orNull = (value, max) => (text(value, max) ? value : null);

/** The line a thread last put to somebody, before anything silent: `{ sender, recipient, at }`, or null. */
function lastAsked(sql, threadId) {
  return all(sql.exec(`SELECT sender, recipient, at FROM ${T.messages} WHERE thread = ? AND kind NOT IN ('ack', 'close', 'topic') ORDER BY seq DESC LIMIT 1`, threadId))[0] ?? null;
}

/** Whom the line that opens it again is to, in the way mail names them; null for a person mail has no name for. */
function toOf(ctx, row, threadId) {
  const { sql, reader } = ctx;
  const first = all(sql.exec(`SELECT recipient FROM ${T.messages} WHERE id = ?`, `${row.note_id}:${row.opened_at}`))[0]?.recipient ?? lastAsked(sql, threadId)?.recipient ?? null;
  const id = first === null || first === EVERYONE ? null : reader.idOf(first);
  if (text(row.position)) return id === row.position ? first : `role:${row.position}`;
  // Its debtor is a person's account id where a person owes it, and that is never written in a note.
  return id !== null && id === row.owed_by ? first : reader.botNamed(row.owed_by);
}

/** `ask` as the obligation that says it best: itself, or for a thread's own id the last one settled in that thread. */
function rowIdOf(ctx, ask) {
  if (refRow(ask) !== null) return ask;
  const [noteId, short] = ask.startsWith("wait-") ? ask.slice("wait-".length).split(":") : [];
  if (!text(noteId) || !text(short)) return ask;
  const row = all(ctx.sql.exec("SELECT o.rowid AS ref FROM ws_obligations o JOIN ws_obligation_receipts r ON r.id = o.receipt WHERE o.source = 'mail' AND o.note_id = ? AND o.thread = ? ORDER BY r.at DESC LIMIT 1", noteId, short))[0];
  return row === undefined ? ask : refOf(row.ref);
}

/** One ask as it stands: what `askCloses.js` says of it, and `closed`, `to` and `ended` for opening it again. */
function look(ctx, ask) {
  const { sql } = ctx;
  const known = rowIdOf(ctx, ask);
  const said = describe(ctx, known);
  if (!said.found) return { ask, found: false };
  const answer = { ...said, ask, known, askerIsBot: said.asker !== null && ctx.reader.botNamed(said.asker) !== null };
  if (said.open) return { ...answer, closed: null };
  const threadId = `${said.noteId}:${said.thread}`;
  const thread = said.source === "mail" ? all(sql.exec(`SELECT state, since, closed_by, reason FROM ${T.threads} WHERE id = ?`, threadId))[0] ?? null : null;
  // A thread closed by nobody went quiet by itself, and a line still moves it on as any new mail does.
  const ended = thread !== null && thread.state === "closed";
  if (refRow(known) !== null) {
    const row = obligationAt(sql, refRow(known));
    const receipt = receiptOf(sql, row.id);
    const closed = receipt === null || !CLOSED.includes(receipt.kind) ? null : { by: receipt.by, signed: signerOf(sql, row.note_id, receipt), forWhom: receipt.for_whom, at: receipt.at, reason: receipt.reason, rule: receipt.rule, ruleName: receipt.rule_name };
    return { ...answer, closed, ended, to: said.source === "mail" ? toOf(ctx, row, threadId) : null, closerIsBot: closed !== null && ctx.reader.botNamed(closed.by) !== null };
  }
  const asked = lastAsked(sql, threadId);
  if (!ended || !text(thread.closed_by) || asked === null || asked.recipient === EVERYONE || !text(asked.recipient)) return { ...answer, closed: null };
  return {
    ...answer,
    ended,
    to: asked.recipient,
    wait: { ...debtorOf(sql, ctx.reader, asked.recipient), since: asked.at },
    closed: { by: thread.closed_by, signed: null, forWhom: null, at: thread.since, reason: thread.reason, rule: null, ruleName: null },
    closerIsBot: ctx.reader.botNamed(thread.closed_by) !== null,
  };
}

/** What a close took out of a queue goes back in it: the position's mail, and the bot's own list. */
function putWaiting(ctx, row, path, asker) {
  const { sql, store, reader } = ctx;
  const seat = text(row.position) ? seatOf(reader.seats, row.position) : null;
  if (row.source === "mail" && text(row.position)) {
    for (const position of seat ? namesOf(seat) : [row.position]) sql.exec("UPDATE ws_position_mail SET pending = 1 WHERE position = ? AND note_id = ? AND thread = ?", position, row.note_id, row.thread);
    return;
  }
  const inbox = store.areaRoutines?.inbox;
  const bot = reader.botNamed(row.handled_by);
  if (bot === null) return;
  const item = { bot, noteId: row.note_id, note: path, at: Date.now(), ask: true, addressed: "one", from: asker };
  if (row.source === "mail") return void inbox?.add?.({ ...item, kind: "mail", thread: row.thread });
  const kept = all(sql.exec("SELECT thread, due FROM ws_doc_asks WHERE note_id = ? AND key = ?", row.note_id, row.thread))[0];
  if (kept !== undefined) inbox?.add?.({ ...item, kind: "doc", thread: kept.thread, threadKey: row.thread, due: kept.due });
}

function reopenOne(ctx, item, act) {
  const { sql } = ctx;
  const said = describe(ctx, item.known);
  if (!said.found) return { ask: item.ask, outcome: "missing" };
  const ref = refRow(item.known);
  const row = ref !== null ? obligationAt(sql, ref) : openWait(sql, { noteId: said.noteId, thread: said.thread, wait: item.wait });
  if (row === null) return { ask: item.ask, outcome: "missing" };
  const receipt = receiptOf(sql, row.id);
  // The line this act wrote may have opened it first, as a new ask in its thread would: it is still put back as it was.
  if (receipt === null && ref !== null && !(row.opened_at > item.closed.at)) return { ask: item.ask, outcome: "already", ref: refOf(row.ref) };
  // Settled again since the look, by an answer or another close.
  if (receipt !== null && receipt.at !== item.closed.at) return { ask: item.ask, outcome: "missing" };
  if (receipt !== null) sql.exec("DELETE FROM ws_obligation_receipts WHERE id = ?", receipt.id);
  sql.exec("UPDATE ws_obligations SET receipt = NULL, opened_at = ?, due_at = ?, reopened_at = ? WHERE id = ?", item.since, item.due, act.at, row.id);
  putWaiting(ctx, row, said.path, item.asker);
  noteReopen(sql, { obligation: row.id, by: act.by, signed: act.signed, reason: act.reason, at: act.at, closed: item.closed });
  obligationLog(sql).opened({ id: row.id, kind: logKindOf(row.source, row.position), bot: row.handled_by, position: row.position, noteId: row.note_id, at: act.at });
  return { ask: item.ask, outcome: "reopened", ref: refOf(row.ref) };
}

const closeOf = (closed) => (text(closed?.by) && Number.isSafeInteger(closed.at) ? { by: closed.by, signed: orNull(closed.signed), at: closed.at, forWhom: orNull(closed.forWhom), reason: orNull(closed.reason, 4000), rule: orNull(closed.rule, 1024), ruleName: orNull(closed.ruleName) } : null);

/** For the gateway only (`asks/reopenAsks.js`): an account id is among what a look says. */
export function serveReopen(store, fields, judge) {
  obligations(store.sql);
  const ctx = openCtx(store, fields, judge);
  if (fields.items === undefined) {
    const asks = asksOf(fields.asks);
    return asks === null ? { served: true, error: "invalid_request" } : { served: true, asks: asks.map((ask) => look(ctx, ask)) };
  }
  const { items, by, signed = null, reason = null, wake = [] } = fields;
  const good = Array.isArray(items) && asksOf(items.map((item) => item?.ask)) !== null && items.every((item) => text(item.known) && closeOf(item.closed) !== null && Number.isSafeInteger(item.since)) && text(by) && (reason === null || text(reason, MAX_REASON)) && Array.isArray(wake) && wake.length <= 2 * items.length;
  if (!good) return { served: true, error: "invalid_request" };
  const act = { by, signed: orNull(signed), reason, at: Date.now() };
  const results = store.transact(() => items.map((item) => reopenOne(ctx, { ...item, closed: closeOf(item.closed), due: Number.isSafeInteger(item.due) ? item.due : null, asker: orNull(item.asker), wait: item.wait ?? null }, act)));
  for (const each of wake) {
    const path = ctx.pathOf(each?.noteId);
    if (path !== null && ctx.sees(path) && text(each.bot)) store.botMail?.wake(each.bot, { noteId: each.noteId, note: path, from: text(each.from) ? each.from : "context", thread: orNull(each.thread, 32), topic: orNull(each.topic), version: new Date(act.at).toISOString() });
  }
  store.mailRows.changes.changed({ what: "asks" });
  return { served: true, results };
}
