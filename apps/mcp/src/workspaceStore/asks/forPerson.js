/**
 * A person's asks in their assistant's own inbox (SUPA-292). Seyi, 2026-12-23: "assistant should go through my ask the
 * same way it gets through its ask, there is already a regular cadence it goes through its inbox ... but for my asks it
 * should stop showing in its inbox when it marks something as ready for me".
 *
 *   asksForPeople(store, bot, judge, { now }) → [{ person: "@ada", whose, seen, asks: [{ ask, note, thread, topic, … }], more }]
 *
 * - **Whose**: the people whose card names this bot in `delegate:` (`principals.js`), the one place a person says which
 *   bot is their assistant. Nobody else's inbox shows them.
 * - **Which**: the asks waiting on that person that nobody has left for them since the last message (`looks.js`), late
 *   ones first, then newest. Closing one or leaving it takes it off; a new message, or asking again, brings it back.
 * - **A view, never a handover.** Nothing is written: the ask stays the person's and on their page the whole time, takes
 *   no place in the bot's queue (`botInbox.js` `MAX_PER_BOT`), is not counted as owed by it and wakes nobody.
 * - `whose` is their account, for the gateway to run their standing rules by (`asks/ruleRun.js`); no answer says it.
 * - Judged for the connection checking in, so an ask in a note it can't open is not here. Reviews are the person's to
 *   decide, and an ask the bot made itself or already holds for them is in neither place twice.
 */

import { serveMailRowAsk } from "../mailRows/reads.js";
import { mailReader } from "../mailRows/reader.js";
import { handlesKept } from "../mailRows/sameChat.js";
import { all } from "../mailRows/walk.js";
import { delegateOfPrincipal } from "../principals.js";
import { withLooks } from "./looks.js";

/** Asks one check-in lists for one person; `more` says how many others wait. */
export const MAX_FOR_PERSON = 20;
/** Pages of the person's list read to fill that. */
const MAX_PAGES = 8;

/** Each person whose assistant is `bot`, once, as `{ account, handle }`. */
function peopleOf(store, bot) {
  const where = { bots: store.areaRoutines?.bots, facts: store.facts, areasRoot: store.facts?.jobs?.({}, null, () => true)?.jobs?.areas ?? null };
  if (!where.bots || !where.facts || where.areasRoot === null) return [];
  const found = new Map();
  for (const { handle, account } of handlesKept(store.sql)) if (!found.has(account) && delegateOfPrincipal(where, handle) === bot) found.set(account, { account, handle });
  return [...found.values()];
}

/** The open asks this bot already handles for someone, which its own queue lists. */
const handledBy = (sql, bot) => new Set(all(sql.exec("SELECT rowid AS ref FROM ws_obligations WHERE receipt IS NULL AND handled_by = ?", bot)).map((row) => `ob-${row.ref}`));

function asksOf(store, bot, { account, handle }, judge, now) {
  const who = { userId: account, grantId: null, helper: null, handles: [handle] };
  const reader = mailReader(store, who, judge);
  const held = handledBy(store.sql, bot);
  const waiting = [];
  let next;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const answer = serveMailRowAsk(store, { ...who, ask: "asks", ...(next === undefined ? {} : { next }) }, judge, { now });
    if (answer.served !== true || answer.error !== undefined) break;
    const asks = answer.you.filter((each) => each.source !== "review" && each.from !== bot && !held.has(each.ask));
    waiting.push(...withLooks(store, reader, asks, { now }).filter((each) => each.looked === null));
    // The person's own come first, so a page that reaches somebody else's is the last with any.
    if (answer.next === null || answer.directs.length + answer.team.length > 0) break;
    next = answer.next;
  }
  return waiting;
}

export function asksForPeople(store, bot, judge, { now = Date.now() } = {}) {
  if (!store?.mailRows || !store.sql || !judge) return [];
  return peopleOf(store, bot).flatMap((person) => {
    const waiting = asksOf(store, bot, person, judge, now);
    if (waiting.length === 0) return [];
    const asks = waiting.slice(0, MAX_FOR_PERSON).map(({ ask, source, note, thread, key, topic, from, since, due_at, overdue }) => ({
      ask, source, note, thread: thread === null ? key : thread.slice(thread.indexOf(":") + 1), topic, from, at: since, due: due_at, overdue,
    }));
    return [{ person: person.handle, whose: person.account, seen: now, asks, more: waiting.length - asks.length }];
  });
}
