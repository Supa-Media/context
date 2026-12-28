/**
 * What others closed for the reader (SUPA-292): "Closed for you" on Agent Mail.
 *
 *   closed {} → { closed: [{ …an ask as `asks.js` says it, at, closed_by, reason, rule, reopened }], next }
 *
 * Three kinds of row, newest first, for the last `KEPT_MS`:
 *
 * - **An ask with a receipt**: it was on the reader (they or a position they hold owed it) and somebody else closed or
 *   resolved it. An answer somebody else gave is not a close, and is not here. A close by a standing rule always is, even
 *   signed as the reader: a rule running behind their own page signs so (`asks/ruleRun.js`), and they pressed nothing.
 * - **A thread closed with a plain close line** that last waited on the reader and never had an obligation (`waits.js`).
 * - **An ask opened again**, still open: one closed for the reader, or one the reader closed and somebody pushed back on.
 *   Answered since, it leaves; closed again, it is a plain closed row.
 *
 * It is judged as Asks is: an ask whose note the reader cannot open is left out and counted nowhere, and nobody is named
 * by account id. `at` is when it was closed, or when somebody else opened it again; one the reader opened again keeps the
 * time it was closed, so the row stays in its place.
 */

import mail from "../../../../../packages/shared/src/mail.cjs";
import { ASK_POLICY_PATHS } from "../../asks/askPolicy.js";
import { lastReopens, signerOf } from "../asks/reopens.js";
import { obligations, OBLIGATIONS_KEPT_MS } from "../obligations.js";
import { TEX } from "../texInbox.js";
import { placeOf, seatOfRow } from "../owedList.js";
import { askOf, rowOfWait } from "./asks.js";
import { noteTitle } from "./chatSides.js";
import { MAIL_ROW_TABLES as T, seqOf } from "./schema.js";
import { all, cursorOf, newer, nextOf, pageOf, START } from "./walk.js";

const { mailName } = mail;

/** The mark a person's last look at this list is kept under (`seen.js`). */
export const CLOSED_SEEN = "closed";
/** How long a closed ask is listed: as long as its receipt is kept. */
const KEPT_MS = OBLIGATIONS_KEPT_MS;
/** How far back the line a closed thread last waited on is looked for. */
const ASKED_WITHIN_MS = 3 * KEPT_MS;

const made = new WeakSet();
function ready(sql) {
  if (made.has(sql)) return;
  obligations(sql);
  sql.exec("CREATE INDEX IF NOT EXISTS ws_obligation_receipts_at ON ws_obligation_receipts (at)");
  made.add(sql);
}

/** Whether a name on a row is the reader: their account, their bots, a handle or a position they hold. */
const isReader = (ctx, name) => typeof name === "string" && (ctx.reader.actors.includes(name) || ctx.reader.isMe(name));

/** Whether the reader closed it themselves: signed as them, and by no standing rule. */
const closedByHand = (ctx, { by, rule }) => isReader(ctx, by) && (typeof rule !== "string" || rule === "");

/** Someone as an answer may name them: a position, a handle or a mail name, else the handle they signed with; null for an account nothing here names. */
function nameOf(ctx, { by: who, signed = null }) {
  const { reader } = ctx;
  if (reader.person !== null && who === reader.person) return ctx.id(reader.me[0] ?? null);
  const seat = reader.seats.find((each) => each.kind === "human" && each.actor === who);
  if (seat !== undefined) return ctx.id(seat.id);
  const handle = reader.handlesOf(who)[0];
  if (handle !== undefined) return ctx.id(handle);
  if (typeof signed === "string" && signed.startsWith("@")) return ctx.id(signed);
  if (typeof who !== "string" || ctx.store.members?.member?.(who)) return null;
  return who.startsWith("@") || mailName(who) === who || /^(role:)?pos-\d+$/.test(who) ? ctx.id(who) : null;
}

const OWED = "rowid AS ref, id, source, note_id, thread, position, owed_by, handled_by, power, via, opened_at, due_at, receipt";

/** Whether an ask is on the reader: they owe it, or a position they hold does. */
function onReader(ctx, row, seat) {
  return ctx.reader.actors.includes(row.owed_by) || (seat !== null && ctx.reader.mine.has(seat.id));
}

/** Every row of the list with a time after `since`, newest first, before any of it is said in full. */
function closes(ctx, since) {
  const { sql, store, judge, reader } = ctx;
  if (reader.actors.length === 0) return [];
  ready(sql);
  const place = (row) => placeOf(row, (noteId) => store.rows.byNoteId(noteId)?.path ?? null, (path) => judge.sees({ path }));
  const found = [];
  const add = (row, close, reopened = null) => {
    const path = place(row);
    if (path === null) return;
    const seat = seatOfRow(reader.seats, row);
    found.push({ id: String(row.ref), at: reopened === null || isReader(ctx, reopened.by) ? close.at : reopened.at, row, path, seat, close, reopened });
  };

  for (const receipt of all(sql.exec("SELECT * FROM ws_obligation_receipts WHERE at > ? AND kind IN ('close', 'resolve')", since))) {
    if (closedByHand(ctx, receipt)) continue;
    const row = all(sql.exec(`SELECT ${OWED} FROM ws_obligations WHERE id = ? AND receipt = ?`, receipt.obligation, receipt.id))[0];
    if (row === undefined || !onReader(ctx, row, seatOfRow(reader.seats, row))) continue;
    add(row, { by: receipt.by, signed: signerOf(sql, row.note_id, receipt), at: receipt.at, reason: receipt.reason ?? null, rule: receipt.rule ?? null, ruleName: receipt.rule_name ?? null });
  }

  for (const { thread, asked } of threadsOnReader(ctx, since)) {
    if (all(sql.exec("SELECT 1 FROM ws_obligations WHERE source = 'mail' AND note_id = ? AND thread = ? LIMIT 1", thread.note_id, thread.id.slice(thread.note_id.length + 1))).length > 0) continue;
    add(rowOfWait({ id: thread.id, noteId: thread.note_id, waitingOn: asked.recipient, at: asked.at }), { by: thread.closed_by, at: thread.since, reason: thread.reason, rule: null, ruleName: null });
  }

  for (const again of lastReopens(sql, since)) {
    const row = all(sql.exec(`SELECT ${OWED} FROM ws_obligations WHERE id = ? AND receipt IS NULL`, again.obligation))[0];
    if (row === undefined) continue;
    const mine = closedByHand(ctx, { by: again.closed_by, rule: again.rule });
    // The reader's own close, opened again by the reader, is nobody's business but theirs.
    if (mine ? isReader(ctx, again.by) : !onReader(ctx, row, seatOfRow(reader.seats, row))) continue;
    add(row, { by: again.closed_by, signed: again.closed_signed, at: again.closed_at, reason: again.close_reason, rule: again.rule, ruleName: again.rule_name }, { by: again.by, signed: again.signed, reason: again.reason, at: again.at });
  }
  return found.sort(newer);
}

/**
 * The closed threads that last waited on the reader and were closed by someone else. Only lines sent to the reader are
 * walked, off the index on who a line is to.
 */
function threadsOnReader(ctx, since) {
  const { sql, reader, now } = ctx;
  const closed = [];
  const forms = JSON.stringify(reader.forms);
  const lines = all(
    sql.exec(
      `SELECT m.thread, MAX(m.seq) AS seq FROM ${T.messages} m INDEXED BY ws_mail_messages_recipient WHERE m.recipient IN (SELECT value FROM json_each(?)) AND m.seq > ? AND m.kind NOT IN ('ack', 'close', 'topic') GROUP BY m.thread`,
      forms, seqOf(now - ASKED_WITHIN_MS),
    ),
  );
  for (const { thread: id, seq } of lines) {
    const thread = all(sql.exec(`SELECT id, note_id, closed_by, reason, since, archived FROM ${T.threads} WHERE id = ? AND state = 'closed' AND closed_by IS NOT NULL AND since > ?`, id, since))[0];
    if (thread === undefined || isReader(ctx, thread.closed_by) || !ctx.sees(thread)) continue;
    // Anything said after that line, by the reader or anyone, moved the thread on: it no longer waited on them.
    if (all(sql.exec(`SELECT 1 FROM ${T.messages} WHERE thread = ? AND seq > ? AND kind NOT IN ('ack', 'close', 'topic') LIMIT 1`, id, seq)).length > 0) continue;
    const asked = all(sql.exec(`SELECT sender, recipient, at FROM ${T.messages} WHERE seq = ?`, seq))[0];
    if (isReader(ctx, asked.sender)) continue;
    closed.push({ thread, asked });
  }
  return closed;
}

/** The standing rule a close was made by: its note's title now, with where it is; or the name it had, once it is gone or not the reader's to open. */
function ruleOf(ctx, { rule, ruleName }) {
  if (typeof rule !== "string" || rule === "") return null;
  const live = ctx.store.rows.byNoteId(rule);
  // The workspace's own setting for asks nobody answers (`asks/unanswered.js`): the note is its policy, whose title says something else.
  if (ASK_POLICY_PATHS.includes(live?.path)) return { name: ruleName ?? "", path: ctx.judge.sees(live) ? ctx.uses(rule) : null, company: true };
  if (live !== null && live !== undefined && ctx.judge.sees(live)) return { name: noteTitle(ctx, rule) ?? ruleName ?? "", path: ctx.uses(rule) };
  return typeof ruleName === "string" && ruleName !== "" ? { name: ruleName, path: null } : null;
}

export function readClosed(ctx, { next }) {
  const from = cursorOf(next);
  if (from === null) return { served: true, error: "invalid_request" };
  const found = closes(ctx, ctx.now - KEPT_MS).filter((each) => from === START || newer(from, each) < 0);
  const { items, last, more } = pageOf(found, (each) => each);
  const closed = items.map((each) => {
    const { ask, source, thread, chat, title, with: sides, note, key, topic, from: asker } = askOf(ctx, each, each.row, ctx.now);
    return {
      ask, source, thread, chat, title, with: sides, note, key, topic,
      from: asker,
      at: each.at,
      closed_by: nameOf(ctx, each.close),
      reason: each.close.reason ?? null,
      rule: ruleOf(ctx, each.close),
      reopened: each.reopened === null ? null : { by: nameOf(ctx, each.reopened), reason: each.reopened.reason ?? null },
    };
  });
  return { closed, next: more ? nextOf(last.at, last.id) : null };
}

/** How many of them the reader has not seen, less what Tex finished in its own inbox: closed, or opened again by somebody else, since they last looked. None are new to someone who has never looked at any mail. */
export function newCloses(ctx) {
  const seen = ctx.seen(CLOSED_SEEN);
  return seen === null ? 0 : closes(ctx, Math.max(seen, ctx.now - KEPT_MS)).filter((each) => each.at > seen && !(each.row.handled_by === TEX && ctx.reader.texSeats.size > 0)).length;
}
