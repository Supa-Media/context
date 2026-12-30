/**
 * A person's standing rules for asks, read from their notes and judged against their open asks (SUPA-292). What a rule
 * note says is `asks/ruleNote.js`, which rule wins is `asks/ruleMatch.js`; this finds the notes and the facts.
 *
 * A rule is a note in the folder of a position the person holds (`organization/positions/<slug>/ask-rules/`), so it
 * holds from the next read after a save, is gone when the note is, and passes to whoever holds the position next. Only
 * notes the reader may open are read, and nothing here writes: a close is `asks/closeAsks.js`, which asks `ruleAllows`
 * before it believes a caller about a rule.
 *
 * Facts that decide a match are read here from the ask's own rows, never taken from the caller. Only who asked and what
 * a page's ask is about come with the ask, as the Asks list worked them out (`mailRows/asks.js`).
 */

import { FINISHED } from "../projectFinished.js";
import { isNotePath } from "../../../../../packages/shared/src/fileKinds.cjs";
import { settle } from "../../asks/ruleMatch.js";
import { readRule, RULES_PART } from "../../asks/ruleNote.js";
import { folderOfSeat, POSITIONS_ROOT } from "../../organization/positionPaths.js";
import { isApproval } from "../mailRows/asks.js";
import { MAIL_ROW_TABLES as T } from "../mailRows/schema.js";
import { mailReader } from "../mailRows/reader.js";
import { seatsOf } from "../mailRows/sameChat.js";
import { all } from "../mailRows/walk.js";
import { seatOf } from "../positionMail.js";
import { readerNamed } from "./named.js";
import { reopensOfRule } from "./reopens.js";
import { closesUnanswered, MAX_UNANSWERED, unansweredAsks, unansweredRule, unansweredSetting } from "./unanswered.js";

/** Rules read for one person at most; more than this is a list nobody keeps in their head. */
export const MAX_RULES = 100;
/** The latest words of an ask's thread looked through for what stops a rule. */
const MAX_LINES = 50;

const name = (value) => typeof value === "string" && value !== "" && value.length <= 512;

/** The positions a person holds, by account. */
const heldBy = (sql, person) => seatsOf(sql).filter((seat) => seat.kind === "human" && seat.actor === person);

/** The live rule notes directly in one position's rules folder. */
function notesIn(sql, folder) {
  const prefix = `${POSITIONS_ROOT}/${folder}/${RULES_PART}/`;
  return all(sql.exec("SELECT id, note_id, path, kind, storage_key FROM ws_rows WHERE path >= ? AND path < ? AND gone = 0 AND kind = 'file' ORDER BY path LIMIT ?", prefix, `${prefix.slice(0, -1)}0`, MAX_RULES)).filter((row) => row.note_id !== null && isNotePath(row.path) && !row.path.slice(prefix.length).includes("/"));
}

/** Every rule of `person`'s this reader may open, usable or not: `{ note, path, position, changed, reopened, …readRule }`. */
export function rulesOf({ sql, store, judge }, person) {
  if (!name(person)) return [];
  const rules = [];
  for (const seat of heldBy(sql, person)) {
    for (const row of notesIn(sql, folderOfSeat(seat))) {
      if (rules.length >= MAX_RULES || !judge.sees({ id: row.id, noteId: row.note_id, path: row.path, kind: row.kind, storageKey: row.storage_key })) continue;
      const object = store.objects.get(row.storage_key ?? `notes/${row.note_id}.md`, {});
      if (!object?.body) continue;
      const changed = Number(object.uploaded) || 0;
      rules.push({ ...readRule(new TextDecoder().decode(object.body), row.path), note: row.note_id, path: row.path, position: seat.id, changed, reopened: reopensOfRule(sql, row.note_id, changed) });
    }
  }
  return rules;
}

/** An ask's own row, by the id the list gives it (`ob-12`, or `wait-<thread id>` for a thread with no obligation). */
function rowOf(sql, id) {
  const ref = /^ob-([1-9]\d{0,15})$/.exec(id)?.[1];
  if (ref !== undefined) return all(sql.exec("SELECT * FROM ws_obligations WHERE rowid = ? AND receipt IS NULL", Number(ref)))[0] ?? null;
  const thread = /^wait-(.+)$/.exec(id)?.[1];
  const row = thread === undefined ? undefined : all(sql.exec(`SELECT id, note_id, since, last_at, waiting_on FROM ${T.threads} WHERE id = ? AND state = 'waiting'`, thread))[0];
  return row === undefined ? null : { source: "mail", note_id: row.note_id, thread: row.id.slice(row.note_id.length + 1), position: row.waiting_on, opened_at: row.since ?? row.last_at, due_at: null };
}

/** What a rule is judged by, for one ask as the list or the close names it; null for one that is not open. */
function factsOf({ sql, now }, reader, given) {
  const row = name(given?.ask) ? rowOf(sql, given.ask) : null;
  if (row === null) return null;
  const mail = row.source === "mail";
  const id = `${row.note_id}:${row.thread}`;
  const thread = mail ? all(sql.exec(`SELECT topic, opened_by, last_at FROM ${T.threads} WHERE id = ?`, id))[0] ?? null : null;
  const lines = mail ? all(sql.exec(`SELECT id, sender, text FROM ${T.messages} WHERE thread = ? AND at >= ? ORDER BY seq DESC LIMIT ?`, id, row.opened_at, MAX_LINES + 1)) : [];
  const from = mail ? (lines.find((line) => line.id === `${row.note_id}:${row.opened_at}`)?.sender ?? thread?.opened_by ?? null) : (given.from ?? null);
  const names = from === null ? [] : namesOf(reader, from);
  return {
    source: row.source,
    thread: id,
    names,
    topic: mail ? thread?.topic ?? "" : given.topic ?? "",
    // A thread too long to read whole, and a page's comment, are words nobody read.
    words: mail && lines.length > 0 && lines.length <= MAX_LINES ? lines.map((line) => line.text ?? "").join("\n") : null,
    position: row.position == null ? null : (reader.seatFor(reader.idOf(row.position))?.id ?? null),
    since: Number(row.opened_at) || 0,
    lastAt: thread?.last_at ?? null,
    overdue: Number.isSafeInteger(row.due_at) && row.due_at < now,
    reopened: (row.reopened_at ?? null) !== null,
    // An approval waits for a yes that no rule can give, whatever the asks policy says of who else may close it.
    fixed: (row.source !== "mail" && row.source !== "comment") || row.thread === "assignee" || row.thread === FINISHED || String(row.thread).startsWith("lifecycle:") || (mail && isApproval(sql, id)),
  };
}

/** Every way whoever asked may be named in a rule: their id, their shown name, their position and its title. */
function namesOf(reader, from) {
  const id = reader.idOf(from);
  if (id === null) return [];
  const said = reader.describe(id);
  const seat = reader.seatFor(id);
  return [id, from.replace(/^role:/, ""), said.name, said.seat, ...(seat === null ? [] : [seat.id, ...(seat.aliases ?? [])])].filter((each) => name(each));
}

const shown = (rule) => ({ id: rule.note, name: rule.name, note: rule.path });
const answerOf = (found) =>
  found && {
    then: found.then,
    rule: shown(found.rule),
    ...(found.say === undefined ? {} : { say: found.say }),
    ...(found.conflict === undefined ? {} : { conflict: found.conflict.map(shown) }),
    ...(found.fought === true ? { fought: true } : {}),
  };

/** Whether an ask no rule speaks of closes for want of a reply (`unanswered.js`). A rule of theirs this reader can't open that keeps it still does. */
function byAge(ctx, unanswered, person, facts) {
  if (facts.fixed || facts.reopened || facts.source !== "mail" || !closesUnanswered(ctx, unanswered, { threadId: facts.thread, person })) return false;
  return ownRule(ctx, person, facts) === null;
}

const ownRule = (ctx, person, facts) => settle(rulesOf({ ...ctx, judge: { sees: () => true } }, person), facts, ctx.now);

/** Whether a rule of the person's own speaks of an ask that would close by age, so age never closes it. */
function keptByRule(ctx, { ask, from, whose: person }) {
  const facts = factsOf(ctx, mailReader(ctx.store, { userId: person }, ctx.judge), { ask, from });
  return facts === null || ownRule(ctx, person, facts) !== null;
}

/**
 * What `person`'s rules say of each ask, by its id, where one says anything (`settle`). `asks` are the ones waiting on
 * that person, each `{ ask, from?, topic? }`.
 *
 * @param {{ sql: any, store: any, judge: any, now: number }} ctx
 * @returns {Map<string, object>}
 */
export function rulesFor(ctx, { person, asks }) {
  const rules = rulesOf(ctx, person);
  const unanswered = unansweredSetting(ctx.store, ctx.judge);
  const said = new Map();
  if (rules.length === 0 && unanswered?.on !== true) return said;
  const reader = mailReader(ctx.store, { userId: person }, ctx.judge);
  for (const each of asks) {
    const facts = factsOf(ctx, reader, each);
    const found = facts && settle(rules, facts, ctx.now);
    if (found) said.set(each.ask, answerOf(found));
    else if (facts && unanswered?.on === true && byAge(ctx, unanswered, person, facts)) said.set(each.ask, { then: "close", ...unansweredRule(unanswered) });
  }
  return said;
}

/** Whether `rule` (its note's id) closes this ask for this person now: `{ matches, name, say }`. */
export function ruleAllows(ctx, { rule, person, ask }) {
  const found = rulesFor(ctx, { person, asks: [ask] }).get(ask?.ask);
  if (found?.then !== "close" || found.rule.id !== rule) return { matches: false, name: null, say: null };
  return { matches: true, name: found.rule.name, say: found.say };
}

/**
 * Whose rules are asked for: `person`, an account; or `for`, a name as the Asks list takes it, the caller's own when left
 * out. Naming a position answers that position's rules alone.
 */
function whose(store, fields, judge) {
  if (fields.person !== undefined) return name(fields.person) ? { person: fields.person } : null;
  const caller = { userId: fields.userId ?? null, grantId: fields.grantId ?? null, helper: fields.helper ?? null, handles: Array.isArray(fields.handles) ? fields.handles.filter(name) : [] };
  const named = fields.for === undefined ? caller : name(fields.for) ? readerNamed(store, fields.for, caller) : null;
  const person = named && mailReader(store, named, judge).person;
  if (!person) return null;
  const seat = fields.for === undefined || fields.for.trim().startsWith("@") ? null : seatOf(seatsOf(store.sql), fields.for.trim().toLowerCase().replace(/^role:/, ""));
  return { person, position: seat?.id };
}

/**
 * What closes by age here, and the asks of everyone's that would close now: `{ after_days, on, note, count, asks, kept,
 * unread }`. `kept` and `unread` count the ones past the days that stay, as said and as not read yet.
 */
function preview(ctx, setting, { closing, kept, waiting }) {
  const mine = closing.filter((each) => !keptByRule(ctx, each));
  return { after_days: setting.days, on: setting.on, note: setting.note, count: mine.length, asks: mine.slice(0, MAX_UNANSWERED).map(({ whose: _whose, ...ask }) => ask), kept: kept + closing.length - mine.length, unread: waiting };
}

/** `ws.mailrows.rules`: `{ person | for?, asks? }` → the rules, where a new one goes, and what they say of those asks. */
export function serveAskRules(store, fields, judge, { now = Date.now() } = {}) {
  const { asks = [] } = fields ?? {};
  if (!store?.mailRows || !store.sql || !judge) return { served: false };
  if (!Array.isArray(asks) || asks.length > 50) return { served: true, error: "invalid_request" };
  const found = whose(store, fields ?? {}, judge);
  if (found === null) return { served: true, error: fields?.person === undefined ? "nobody" : "invalid_request" };
  const { person, position } = found;
  const here = (id) => position === undefined || position === id;
  const ctx = { sql: store.sql, store, judge, now };
  const rules = rulesOf(ctx, person).filter((rule) => here(rule.position)).map(({ note, path, ...rule }) => ({ id: note, note: path, ...rule }));
  const folders = heldBy(store.sql, person).filter((seat) => here(seat.id)).map((seat) => ({ position: seat.id, folder: `${POSITIONS_ROOT}/${folderOfSeat(seat)}/${RULES_PART}` }));
  const setting = unansweredSetting(store, judge);
  // A run behind somebody's own asks reads theirs; asked for the rules, everyone's that this reader sees.
  const aged = setting === null ? null : unansweredAsks(ctx, setting, { whose: fields?.person ?? null });
  return { served: true, folders, rules, ...(aged === null ? {} : { unanswered: preview(ctx, setting, aged), unread: aged.unread }), said: Object.fromEntries(rulesFor(ctx, { person, asks })) };
}

/** What a bot asked that closes by age now, by the person asked, and what is still to be read, for its own check-in to do behind its answer. */
export function unansweredFrom(store, bot, judge, { now = Date.now() } = {}) {
  if (!store?.mailRows || !store.sql || !judge) return null;
  const setting = unansweredSetting(store, judge);
  if (setting === null) return null;
  const ctx = { sql: store.sql, store, judge, now };
  const { closing, unread } = unansweredAsks(ctx, setting, { from: bot });
  const asks = setting.on ? closing.filter((each) => !keptByRule(ctx, each)).slice(0, MAX_UNANSWERED) : [];
  if (asks.length === 0 && unread.length === 0) return null;
  const { rule } = unansweredRule(setting);
  return { rule: rule.id, days: setting.days, asks: asks.map(({ ask, topic, note, whose }) => ({ ask, topic, note, whose })), unread };
}
