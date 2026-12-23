/**
 * Asks on a person that nobody has answered for days (SUPA-307). Seyi, 2026-12-23, asked when one should close by
 * itself: "I'd say 3 days". It goes to Closed for you with Reopen, and whoever asked is told why.
 *
 * A workspace turns it on in its asks policy (`asks/askPolicy.js`): `closes_unanswered_after_days: 3`, with
 * `closes_unanswered: preview` to only list what would close (`manage asks { op: "rules" }`). With neither, nothing
 * closes by age.
 *
 * **What closes**: a mail thread that waits on a person, where nobody has written for that many days. Never:
 *   - an approval, or one that a small model says speaks of a yes, money, safety, privacy, access, or held or failed work,
 *     or that it has not read yet (`asks/ageJudge.js`; its verdicts are kept here, in `ws_ask_ages`);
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
import { isApproval } from "../mailRows/asks.js";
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
/** The most of a thread's words the model is given; a longer one stays open. */
const MAX_WORDS = 12_000;
/** The most asks one answer hands over to be read. */
const MAX_UNREAD = 10;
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

const ready = new WeakSet();
/** What the model said of each thread as it stood at `last_at`; a new message there makes it unread again. */
function readyAges(sql) {
  if (ready.has(sql)) return;
  sql.exec("CREATE TABLE IF NOT EXISTS ws_ask_ages (thread TEXT PRIMARY KEY, last_at INTEGER NOT NULL, may INTEGER NOT NULL, at INTEGER NOT NULL)");
  ready.add(sql);
}

/** Whether the model said this thread may close: true, false, or null where it has not read it as it stands. */
function verdictOn(sql, thread) {
  readyAges(sql);
  const row = all(sql.exec("SELECT may FROM ws_ask_ages WHERE thread = ? AND last_at = ?", thread.id, thread.last_at))[0];
  return row === undefined ? null : Number(row.may) === 1;
}

/** `ws.mailrows.aged`: `{ verdicts: [{ thread, last_at, may }] }`, each kept for a waiting thread this reader sees, unchanged since. */
export function keepAges(store, fields, judge, { now = Date.now() } = {}) {
  const verdicts = fields?.verdicts;
  if (!store?.mailRows || !store.sql || !judge) return { served: false };
  if (!Array.isArray(verdicts) || verdicts.length > MAX_UNREAD) return { served: true, error: "invalid_request" };
  readyAges(store.sql);
  let kept = 0;
  for (const { thread: id, last_at: lastAt, may } of verdicts) {
    if (typeof id !== "string" || typeof may !== "boolean") continue;
    const thread = all(store.sql.exec(`SELECT note_id, last_at FROM ${T.threads} WHERE id = ? AND state = 'waiting'`, id))[0];
    const path = thread === undefined || thread.last_at !== lastAt ? null : (store.rows.byNoteId(thread.note_id)?.path ?? null);
    if (path === null || !judge.sees({ path })) continue;
    store.sql.exec("INSERT INTO ws_ask_ages (thread, last_at, may, at) VALUES (?, ?, ?, ?) ON CONFLICT(thread) DO UPDATE SET last_at = excluded.last_at, may = excluded.may, at = excluded.at", id, lastAt, may ? 1 : 0, now);
    kept += 1;
  }
  return { served: true, kept };
}

/** The words of a waiting thread that has gone unanswered long enough, or null where something about it keeps it open. */
function quietWords({ sql, now }, { days }, thread) {
  if (thread.archived !== null || thread.last_at > now - days * DAY_MS || standing(thread, now).state !== "waiting") return null;
  const lines = all(sql.exec(`SELECT sender, text FROM ${T.messages} WHERE thread = ? ORDER BY seq DESC LIMIT ?`, thread.id, MAX_LINES + 1));
  if (lines.length === 0 || lines.length > MAX_LINES || isApproval(sql, thread.id)) return null;
  const words = [`About: ${thread.topic ?? ""}`, ...lines.reverse().map((line) => `${line.sender}: ${line.text}`)].join("\n\n");
  if (words.length > MAX_WORDS) return null;
  readyReopens(sql);
  const short = threadKeyOf(thread.id)?.id ?? null;
  if (short === null || all(sql.exec("SELECT 1 FROM ws_ask_reopens r WHERE r.obligation IN (SELECT id FROM ws_obligations WHERE source = 'mail' AND note_id = ? AND thread = ?) LIMIT 1", thread.note_id, short)).length > 0) return null;
  return words;
}

const COLUMNS = "id, note_id, topic, state, waiting_on, since, closes_at, last_at, last_from, closed_by, reason, archived";

/** Whether this thread's ask on `person` closes by age now. */
export function closesUnanswered(ctx, setting, { threadId, person }) {
  const thread = all(ctx.sql.exec(`SELECT ${COLUMNS} FROM ${T.threads} WHERE id = ?`, threadId))[0];
  if (thread === undefined || thread.state !== "waiting") return false;
  return peopleNamed(ctx.sql).get(thread.waiting_on)?.account === person && quietWords(ctx, setting, thread) !== null && verdictOn(ctx.sql, thread) === true;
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
 * The asks on a person past the days that this reader may see, oldest first. `closing` are the ones that close by age now:
 * `[{ ask, from, topic, note, waiting_on, last_at, whose }]`. `kept` counts the ones the model said stay. `unread` are
 * the first few it has yet to read, `[{ thread, last_at, words }]`, and `waiting` counts all of those. `from` keeps the
 * ones one bot asked, `whose` the ones on one person. An account and the words are for the gateway alone.
 */
export function unansweredAsks({ sql, store, judge, now }, setting, { from = null, whose = null } = {}) {
  obligations(sql);
  const names = peopleNamed(sql);
  const rows = all(sql.exec(`SELECT ${COLUMNS} FROM ${T.threads} INDEXED BY ws_mail_threads_waits WHERE state = 'waiting' AND waiting_on IN (SELECT value FROM json_each(?)) AND last_at <= ?`, JSON.stringify([...names.keys()]), now - setting.days * DAY_MS));
  const found = { closing: [], kept: 0, unread: [], waiting: 0 };
  for (const thread of rows.sort((a, b) => a.last_at - b.last_at)) {
    const on = names.get(thread.waiting_on);
    if ((from !== null && thread.last_from !== from) || (whose !== null && on.account !== whose)) continue;
    const path = store.rows.byNoteId(thread.note_id)?.path ?? null;
    if (path === null || !judge.sees({ path })) continue;
    const words = quietWords({ sql, now }, setting, thread);
    const ask = words === null ? null : askIn(sql, thread, on);
    if (ask === null) continue;
    const may = verdictOn(sql, thread);
    if (may === true) found.closing.push({ ask, from: thread.last_from, topic: thread.topic, note: path, waiting_on: on.seat ?? thread.waiting_on, last_at: thread.last_at, whose: on.account });
    else if (may === false) found.kept += 1;
    else if ((found.waiting += 1) <= MAX_UNREAD) found.unread.push({ thread: thread.id, last_at: thread.last_at, words });
  }
  return found;
}

/** What a bot asked that closes by age now, by the person asked, and what is still to be read, for its own check-in to do behind its answer. */
export function unansweredFrom(store, bot, judge, { now = Date.now() } = {}) {
  if (!store?.mailRows || !store.sql || !judge) return null;
  const setting = unansweredSetting(store, judge);
  if (setting === null) return null;
  const { closing, unread } = unansweredAsks({ sql: store.sql, store, judge, now }, setting, { from: bot });
  const asks = setting.on ? closing.slice(0, MAX_UNANSWERED) : [];
  if (asks.length === 0 && unread.length === 0) return null;
  const { rule } = unansweredRule(setting);
  return { rule: rule.id, days: setting.days, asks: asks.map(({ ask, topic, note, whose }) => ({ ask, topic, note, whose })), unread };
}
