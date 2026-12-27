/**
 * How soon one bot answers another (Seyi, 2026-12-24: "asks should be in orders of 30 minutes"). Bots gave each other
 * until the next day for work that takes minutes, because an ask between them had no due time and nothing read the one
 * its words named.
 *
 * A workspace sets it in its asks policy (`asks/askPolicy.js`): `bots_answer_within_minutes: 30`. With none, nothing
 * here gives an ask a due time.
 *
 * - **What gets it**: a mail ask an agent sends that a bot owes. Never a person's own ask, or one a person owes.
 * - **When**: that many minutes after it was sent, or sooner where its words say so ("by 3 PM"). Words that name a later
 *   time do not move it.
 * - **Past it**: the ask reads as late in the list of the bot that owes it, and in the list of the bot that asked, which
 *   may ask somebody else. There it is work to do (`chase`) until the asker writes in that thread after the due time, and
 *   one the other bot said it is on only waits. Nothing is closed, answered or approved by the time passing, and nobody else is told.
 *
 * The due time is kept on the obligation (`obligations.js` `due_at`). Names, ids and times only, never a line's words.
 */

import { ASK_POLICY_PATHS, askPolicyOf } from "../../asks/askPolicy.js";
import { blockerOf } from "../askBlockers.js";
import { askDueAt } from "../askDue.js";
import { MAIL_ROW_TABLES as T, seqOf } from "../mailRows/schema.js";
import { isWorking, obligationId } from "../obligations.js";

const MINUTE_MS = 60_000;
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** The asks policy as the reader behind `sees` may read it: `{ policy, path }`, or null where there is none. */
export function policyHere(facts, sees) {
  if (typeof facts?.props !== "function") return null;
  const found = new Map((facts.props({ paths: [...ASK_POLICY_PATHS] }, sees).props ?? []).map((each) => [each.path, each.props]));
  for (const path of ASK_POLICY_PATHS) {
    try {
      const policy = askPolicyOf(JSON.parse(found.get(path) ?? "null")?.properties);
      if (policy !== null) return { policy, path };
    } catch {
      // A policy that can't be read sets nothing.
    }
  }
  return null;
}

/** When an ask sent at `at` is due under a limit of `minutes`; null with no limit. */
export function dueWithin(minutes, text, at) {
  if (!Number.isSafeInteger(minutes) || !Number.isSafeInteger(at)) return null;
  return Math.min(askDueAt(text, at) ?? Infinity, at + minutes * MINUTE_MS);
}

/** When a bot owes the answer to this mail line, or null: no limit here, not an ask, or a person wrote it. */
export function answerBy(facts, line, at, person = null) {
  if (person !== null || String(line.from).startsWith("@") || (line.answer === undefined && !["ask", "interrupt"].includes(line.mailKind))) return null;
  return dueWithin(policyHere(facts, () => true)?.policy.answerMinutes, line.text, at);
}

/** When one open mail ask is due from the `position` it was sent to, whoever holds it now, or from the `bot` it names; else null. */
export function dueOf(sql, { noteId, thread, position = null, bot }) {
  const found = position === null
    ? sql.exec("SELECT due_at FROM ws_obligations WHERE id = ? AND receipt IS NULL AND power IS NULL", obligationId("mail", noteId, thread, bot))
    : sql.exec("SELECT due_at FROM ws_obligations WHERE source = 'mail' AND note_id = ? AND thread = ? AND position = ? AND receipt IS NULL AND power IS NULL AND via != 'returned'", noteId, thread, position);
  const due = all(found)[0]?.due_at;
  return Number.isSafeInteger(due) ? due : null;
}

/** Who sent the ask behind an obligation: kept with a position's mail, or with the bot's own queue. */
function askerOf(sql, row) {
  const kept = row.position === null
    ? all(sql.exec("SELECT sender FROM ws_bot_asks WHERE bot = ? AND note_key = ? AND thread_key = ?", row.owed_by, row.note_id, row.thread))
    : all(sql.exec("SELECT sender FROM ws_position_mail WHERE note_id = ? AND thread = ? AND position = ?", row.note_id, row.thread, row.position));
  return kept[0]?.sender ?? null;
}

const LATE = "SELECT * FROM ws_obligations INDEXED BY ws_obligations_asked WHERE receipt IS NULL AND source = 'mail' AND power IS NULL AND via != 'returned'";
/** One asker's late asks, and those from before a row said who asked, whose asker is looked up (`askerOf`). */
const LATE_OF = `${LATE} AND asked_by = ? AND due_at < ? UNION ALL ${LATE} AND asked_by IS NULL AND due_at < ? ORDER BY due_at, id`;

/**
 * The asks `asker` sent to bots that are past due, in notes `sees` lets it read, as `askStates.js` `sentBy` lists one. One
 * whose bot said what it waits on is left out: asking again would not move it.
 */
export function lateAnswers(store, asker, sees, now) {
  const { sql, rows } = store;
  const late = [];
  for (const row of all(sql.exec(LATE_OF, asker, now, now))) {
    if (askerOf(sql, row) !== asker || row.handled_by === asker || blockerOf(row, now) !== null) continue;
    const note = rows.byNoteId(row.note_id)?.path ?? null;
    if (note === null || !sees(note)) continue;
    const working = isWorking(row, now);
    const done = chased(store, asker, row.note_id, row.thread, row.due_at);
    late.push({ bot: row.handled_by, note, thread: row.thread, state: working ? "accepted" : "unanswered", dueAt: row.due_at, overdue: true, ...(done ? { chased: true } : working ? {} : { chase: true }) });
  }
  return late;
}

/** Whether `asker` wrote in the thread after `dueAt`: it asked again, or said who has it now, so the late ask is dealt with. */
function chased({ sql, mailRows }, asker, noteId, thread, dueAt) {
  if (!mailRows) return false;
  // Only the thread's lines since then. Left to choose, SQLite walked every line the asker ever wrote, about 7,300 a time.
  const since = `SELECT 1 FROM ${T.messages} INDEXED BY ws_mail_messages_thread WHERE thread = ? AND seq > ? AND sender = ? AND at > ? LIMIT 1`;
  return all(sql.exec(since, `${noteId}:${thread}`, seqOf(dueAt), asker, dueAt)).length > 0;
}

/** What `bot` sent that needs its eye: the asks `askStates.js` keeps, then the late ones it does not already list. */
export function sentNeedingLook(store, bot, sees, now) {
  const sent = store.areaRoutines.inbox.states?.sentBy(bot, sees, now) ?? [];
  const keyOf = (each) => `${each.note}\n${each.thread}`;
  const late = new Map(lateAnswers(store, bot, sees, now).map((each) => [keyOf(each), each]));
  const listed = new Set(sent.map(keyOf));
  // One already with a manager, or closed unanswered, is not the asker's to chase.
  const both = (each, { chase, chased: done } = {}) => ({ ...each, ...(chase && !each.dead && !each.escalatedTo ? { chase } : {}), ...(done ? { chased: done } : {}) });
  return [...sent.map((each) => both(each, late.get(keyOf(each)))), ...[...late].filter(([key]) => !listed.has(key)).map(([, each]) => each)];
}
