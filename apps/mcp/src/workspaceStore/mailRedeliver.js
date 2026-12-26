/**
 * A bot that joins a note's mail is handed the asks it was named in there before it joined (Hermes, t_yrxi,
 * 2026-12-09): a line to a bot that was not a member never reached it, so once it is a member (joined for a sender in
 * its own inbox, `tools/notes/mailMember.js`, or by its own join) those lines are put in its queue, as new asks.
 *
 * Only lines still owed: named to the bot, not from it, not an ack, close or topic line, in a thread the bot has not
 * written in since and that nobody closed. One per thread, the newest, and at most `MAX_REDELIVERED` per join.
 * Each join is handled once (`ws_bot_mail_joins` keeps the newest join seen per note). Never a message's words.
 */

import mail from "../../../../packages/shared/src/mail.cjs";
import mailThreads from "../../../../packages/shared/src/texShared/mailThreads.cjs";

const { SILENT_KINDS } = mail;
const { settledLines } = mailThreads;

const SCHEMA = ["CREATE TABLE IF NOT EXISTS ws_bot_mail_joins (note_id TEXT PRIMARY KEY, last TEXT NOT NULL)"];
/** Asks one join hands over at most. */
export const MAX_REDELIVERED = 20;
/** A join older than this, noticed only because its note was first watched, hands nothing over. */
const FRESH_JOIN_MS = 60 * 60 * 1000;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const markOf = (event) => `${event.at}|${event.from}`;

/** The lines before index `before` in `events` still owed to `name`, newest per thread, oldest first. */
export function owedTo(events, name, before = events.length, place = null) {
  const byThread = new Map();
  const settled = settledLines(events, place);
  for (let index = 0; index < before; index += 1) {
    const event = events[index];
    if (event.kind !== "mail" || event.to !== name || event.from === name || SILENT_KINDS.includes(event.mailKind) || settled.has(event)) continue;
    byThread.set(event.thread ?? `line:${event.at}`, event);
  }
  const answered = (thread) => events.some((event) => event.thread === thread && (event.from === name || event.mailKind === "close") && event.kind === "mail");
  return [...byThread.values()].filter((line) => line.thread == null || !answered(line.thread)).slice(-MAX_REDELIVERED);
}

/**
 * The joins in `events` not handled yet for `noteId`, each with the index it sits at, and keeps the newest as handled.
 * A note never seen before hands over only joins from the last hour, so a note first watched replays nothing old.
 */
export function newJoins(sql, noteId, events, now = Date.now()) {
  for (const statement of SCHEMA) sql.exec(statement);
  const joins = events.map((event, index) => ({ event, index })).filter(({ event }) => event.kind === "joined");
  if (joins.length === 0) return [];
  const seen = all(sql.exec("SELECT last FROM ws_bot_mail_joins WHERE note_id = ?", noteId))[0]?.last ?? null;
  const newest = joins[joins.length - 1].event;
  if (seen === markOf(newest)) return [];
  sql.exec("INSERT INTO ws_bot_mail_joins (note_id, last) VALUES (?, ?) ON CONFLICT(note_id) DO UPDATE SET last = excluded.last", noteId, markOf(newest));
  const after = seen === null ? -1 : joins.findIndex(({ event }) => markOf(event) === seen);
  if (seen !== null && after >= 0) return joins.slice(after + 1);
  const since = seen === null ? now - FRESH_JOIN_MS : Date.parse(seen.slice(0, seen.indexOf("|")));
  return joins.filter(({ event }) => Date.parse(event.at) > since);
}

/** Who is a member of a note's mail: every name whose newest joined or mail line is not its leave. */
export function membersOf(events) {
  const last = new Map();
  for (const event of events) if (event.kind === "joined" || event.kind === "mail" || event.kind === "left") last.set(event.from, event.kind);
  return [...last].filter(([, kind]) => kind !== "left").map(([name]) => name);
}
