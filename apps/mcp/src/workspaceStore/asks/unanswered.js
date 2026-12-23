/**
 * Asks on a person that nobody has answered for days (SUPA-307). Seyi, 2026-12-23, asked when one should close by
 * itself: "I'd say 3 days". It goes to Closed for you with Reopen, and whoever asked is told why.
 *
 * A workspace turns it on in its asks policy (`asks/askPolicy.js`): `closes_unanswered_after_days: 3`, with
 * `closes_unanswered: preview` to only list what would close (`manage asks { op: "rules" }`). With neither, nothing
 * closes by age.
 *
 * **What closes**: a mail thread that waits on a person, where nobody has written for that many days. Never:
 *   - an approval, by its `[approval]` mark or its words, or words about a yes, money, safety, privacy, access, held or failed work (`asks/keepOpen.js`);
 *   - a thread somebody opened again after a close;
 *   - a review, a project's step, or an ask on a page, whose words are not read here;
 *   - a thread too long to read whole, or between two bots.
 * A person's own standing rule for the ask is asked first, so "ask me" keeps it (`rules.js`).
 *
 * **Who closes it**: nobody holds a permission to close asks while nobody is there. It runs behind the person's own
 * Asks and their assistant's check-in as a standing rule does (`asks/ruleRun.js`), and behind the check-in of the bot
 * that asked, which may always close its own ask.
 *
 * Nothing here writes: `asks/closeAsks.js` closes, and asks this again before it does.
 */

import { ASK_POLICY_PATHS, askPolicyOf } from "../../asks/askPolicy.js";
import { keepsOpen } from "../../asks/keepOpen.js";
import { standing } from "../mailRows/reads.js";
import { handlesKept, seatsOf } from "../mailRows/sameChat.js";
import { MAIL_ROW_TABLES as T } from "../mailRows/schema.js";
import { threadKeyOf } from "../mailRows/seen.js";
import { all } from "../mailRows/walk.js";
import { obligations } from "../obligations.js";
import { refOf } from "../owedList.js";
import { readyReopens } from "./reopens.js";

const DAY_MS = 86_400_000;
/** The most of one thread's messages that are read for what keeps it open. */
const MAX_LINES = 50;
/** The most asks one answer lists. */
export const MAX_UNANSWERED = 50;

/** The workspace's setting as this reader may see it: `{ days, on, note, id }`, or null where there is none. */
export function unansweredSetting(store, judge) {
  if (typeof store.facts?.props !== "function") return null;
  const found = new Map(store.facts.props({ paths: [...ASK_POLICY_PATHS] }, (path) => judge.sees({ path })).props.map((each) => [each.path, each.props]));
  for (const path of ASK_POLICY_PATHS) {
    let policy = null;
    try {
      policy = askPolicyOf(JSON.parse(found.get(path) ?? "null")?.properties);
    } catch {
      // A policy that can't be read closes nothing.
    }
    if (policy === null) continue;
    const id = store.rows.byPath(path)?.noteId ?? null;
    return policy.unanswered === null || id === null ? null : { ...policy.unanswered, note: path, id };
  }
  return null;
}

/** The rule a close by age is made under, as a standing rule is named. */
export const unansweredRule = ({ days, note, id }) => ({
  rule: { id, name: `No reply for ${days} ${days === 1 ? "day" : "days"}`, note },
  say: `No reply for ${days} ${days === 1 ? "day" : "days"}. Reopen it if you still need an answer.`,
});

/** Every way a mail line names a person here, each with their account and the position it is, if one. */
function peopleNamed(sql) {
  const names = new Map();
  const people = handlesKept(sql);
  for (const { handle, account } of people) names.set(handle, { account, seat: null });
  for (const seat of seatsOf(sql)) {
    if (seat.kind !== "human" || typeof seat.actor !== "string" || seat.actor === "") continue;
    for (const name of [seat.id, ...(seat.aliases ?? [])]) for (const form of [name, `role:${name}`]) names.set(form, { account: seat.actor, seat: seat.id });
  }
  return names;
}

/** Whether a waiting thread has gone unanswered long enough, and nothing about it keeps it open. */
function goneQuiet({ sql, now }, { days }, thread) {
  if (thread.archived !== null || thread.last_at > now - days * DAY_MS || standing(thread, now).state !== "waiting") return false;
  const lines = all(sql.exec(`SELECT text FROM ${T.messages} WHERE thread = ? ORDER BY seq DESC LIMIT ?`, thread.id, MAX_LINES + 1));
  if (lines.length === 0 || lines.length > MAX_LINES) return false;
  if (keepsOpen([thread.topic, ...lines.map((line) => line.text)].join("\n"))) return false;
  readyReopens(sql);
  const short = threadKeyOf(thread.id)?.id ?? null;
  return short !== null && all(sql.exec("SELECT 1 FROM ws_ask_reopens r WHERE r.obligation IN (SELECT id FROM ws_obligations WHERE source = 'mail' AND note_id = ? AND thread = ?) LIMIT 1", thread.note_id, short)).length === 0;
}

const COLUMNS = "id, note_id, topic, state, waiting_on, since, closes_at, last_at, last_from, closed_by, reason, archived";

/** Whether this thread's ask on `person` closes by age now. */
export function closesUnanswered(ctx, setting, { threadId, person }) {
  const thread = all(ctx.sql.exec(`SELECT ${COLUMNS} FROM ${T.threads} WHERE id = ?`, threadId))[0];
  if (thread === undefined || thread.state !== "waiting") return false;
  return peopleNamed(ctx.sql).get(thread.waiting_on)?.account === person && goneQuiet(ctx, setting, thread);
}

/** The id the Asks list gives a waiting thread's ask on someone, or null where theirs was settled and the thread still waits. */
function askIn(sql, thread, { account, seat }) {
  const short = threadKeyOf(thread.id).id;
  const theirs = all(sql.exec("SELECT rowid AS ref, position, owed_by, opened_at, receipt FROM ws_obligations WHERE source = 'mail' AND note_id = ? AND thread = ?", thread.note_id, short)).filter((row) => row.owed_by === account || row.owed_by === thread.waiting_on || (seat !== null && row.position === seat));
  const open = theirs.find((row) => row.receipt === null);
  if (open !== undefined) return refOf(open.ref);
  return theirs.some((row) => row.opened_at >= (thread.since ?? thread.last_at)) ? null : `wait-${thread.id}`;
}

/**
 * Every ask on a person that closes by age now and this reader may see, oldest first: `[{ ask, from, topic, note,
 * waiting_on, last_at, whose }]`. `from` keeps the ones one bot asked. `whose` is an account, for the gateway alone.
 */
export function unansweredAsks({ sql, store, judge, now }, setting, { from = null } = {}) {
  obligations(sql);
  const names = peopleNamed(sql);
  const rows = all(sql.exec(`SELECT ${COLUMNS} FROM ${T.threads} INDEXED BY ws_mail_threads_waits WHERE state = 'waiting' AND waiting_on IN (SELECT value FROM json_each(?)) AND last_at <= ?`, JSON.stringify([...names.keys()]), now - setting.days * DAY_MS));
  return rows
    .filter((thread) => from === null || thread.last_from === from)
    .sort((a, b) => a.last_at - b.last_at)
    .flatMap((thread) => {
      const path = store.rows.byNoteId(thread.note_id)?.path ?? null;
      if (path === null || !judge.sees({ path }) || !goneQuiet({ sql, now }, setting, thread)) return [];
      const on = names.get(thread.waiting_on);
      const ask = askIn(sql, thread, on);
      return ask === null ? [] : [{ ask, from: thread.last_from, topic: thread.topic, note: path, waiting_on: on.seat ?? thread.waiting_on, last_at: thread.last_at, whose: on.account }];
    });
}

/** What a bot asked that closes by age now, by the person asked, for its own check-in to close behind its answer. */
export function unansweredFrom(store, bot, judge, { now = Date.now() } = {}) {
  if (!store?.mailRows || !store.sql || !judge) return null;
  const setting = unansweredSetting(store, judge);
  if (setting === null || !setting.on) return null;
  const asks = unansweredAsks({ sql: store.sql, store, judge, now }, setting, { from: bot }).slice(0, MAX_UNANSWERED);
  if (asks.length === 0) return null;
  const { rule } = unansweredRule(setting);
  return { rule: rule.id, days: setting.days, asks: asks.map(({ ask, topic, note, whose }) => ({ ask, topic, note, whose })) };
}
