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
 *   no place in the bot's queue (`botInbox.js` `MAX_PER_BOT`) and is not counted as owed by it.
 * - **A new one wakes the assistant** (SUPA-254, Seyi 2026-12-23: "lets have a new ask wake my EA whoever it is"): an ask
 *   that newly shows here, or has a new message, wakes the bot once by its own wake path (`personWake.js`), which reads
 *   this same list, so the wake and the list never disagree. `CONTEXT_PERSON_ASK_WAKE=off` turns the wake off.
 * - `whose` is their account, for the gateway to run their standing rules by (`asks/ruleRun.js`); no answer says it.
 * - An Answer to the person's own ask is not here: only they accept it (SUPA-493).
 * - Judged for the connection checking in, so an ask in a note it can't open is not here. Reviews are the person's to
 *   decide, and an ask the bot made itself is not here.
 * - **Once.** An assistant whose link holds the person's `mail` power also has their role mail routed to its own queue
 *   (`positionMail.js`), and the comments that ask that person's position (`commentRoles.js`). Those are here too, under the person's name, and `listedOnce` takes them out of that queue's
 *   items, so none is shown twice and none is in neither.
 */

import { appAsks } from "../../apps/bindings/asks.js";
import { appDb } from "../../apps/objectDb.js";
import { serveMailRowAsk } from "../mailRows/reads.js";
import { mailReader } from "../mailRows/reader.js";
import { handlesKept } from "../mailRows/sameChat.js";
import { delegateOfPrincipal } from "../principals.js";
import { roleThreadOf } from "../commentRoleKeys.js";
import { cardsIn, withLooks } from "./looks.js";

/** Asks one check-in lists for one person; `more` says how many others wait. */
export const MAX_FOR_PERSON = 20;
/** Pages of the person's list read to fill that. */
const MAX_PAGES = 8;

/** Each assistant bot here and each person it assists, once a pair, as `{ bot, account, handle }`, as `peopleOf` finds them. */
export function assisted(store) {
  const where = cardsIn(store);
  if (where === null) return [];
  const found = new Map();
  for (const { handle, account } of handlesKept(store.sql)) {
    const bot = delegateOfPrincipal(where, handle);
    const key = JSON.stringify([bot, account]);
    if (bot !== null && !found.has(key)) found.set(key, { bot, account, handle });
  }
  return [...found.values()];
}

/** Each person whose assistant is `bot`, once, as `{ account, handle }`. */
function peopleOf(store, bot) {
  const where = cardsIn(store);
  if (where === null) return [];
  const found = new Map();
  for (const { handle, account } of handlesKept(store.sql)) if (!found.has(account) && delegateOfPrincipal(where, handle) === bot) found.set(account, { account, handle });
  return [...found.values()];
}

/** One person's asks as their assistant `bot` is shown them, before the list's cut (`personWake.js` reads these). */
export function asksOf(store, bot, { account, handle }, judge, now) {
  const who = { userId: account, grantId: null, helper: null, handles: [handle] };
  const reader = mailReader(store, who, judge);
  const waiting = [];
  // Each page walked every open ask again: eight pages were most of what a check-in read (SUPA-476).
  const walk = {};
  let next;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const answer = serveMailRowAsk(store, { ...who, ask: "asks", ...(next === undefined ? {} : { next }) }, judge, { now, walk });
    if (answer.served !== true || answer.error !== undefined) break;
    const asks = answer.you.filter((each) => each.source !== "review" && each.answer === undefined && each.from !== bot &&
      !appAsks.of(each.key)?.queued?.(appDb(store.sql), bot, store.rows.byPath(each.note)?.noteId, each.key));
    waiting.push(...withLooks(store, reader, asks, { now }).filter((each) => each.looked === null));
    // The person's own come first, so a page that reaches somebody else's is the last with any.
    if (answer.next === null || answer.directs.length + answer.team.length > 0) break;
    next = answer.next;
  }
  return waiting;
}

const waitingOn = (store, bot, judge, now) =>
  !store?.mailRows || !store.sql || !judge ? [] : peopleOf(store, bot).map((person) => ({ person, waiting: asksOf(store, bot, person, judge, now) })).filter(({ waiting }) => waiting.length > 0);

export const threadOf = ({ thread, key }) => (thread === null ? (roleThreadOf(key) ?? key) : thread.slice(thread.indexOf(":") + 1));

const shownFor = (found, now) =>
  found.map(({ person, waiting }) => {
    const asks = waiting.slice(0, MAX_FOR_PERSON).map((each) => ({
      ask: each.ask, source: each.source, note: each.note, thread: threadOf(each), topic: each.topic, from: each.from, at: each.since, due: each.due_at, overdue: each.overdue,
    }));
    return { person: person.handle, whose: person.account, seen: now, asks, more: waiting.length - asks.length };
  });

export const asksForPeople = (store, bot, judge, { now = Date.now() } = {}) => shownFor(waitingOn(store, bot, judge, now), now);

/** The same, with `items` (the bot's own queue, `botInbox.js` `check`) less the ones listed under a person. */
export function listedOnce(store, bot, judge, items, { now = Date.now() } = {}) {
  const found = waitingOn(store, bot, judge, now);
  const key = (account, note, thread) => JSON.stringify([account, note, thread]);
  const theirs = new Set(found.flatMap(({ person, waiting }) => waiting.filter((each) => each.source === "mail" || roleThreadOf(each.key) !== null).map((each) => key(person.account, each.note, threadOf(each)))));
  return { forPeople: shownFor(found, now), items: items.filter((item) => !item.owedBy || !theirs.has(key(item.owedBy, item.note, item.thread))) };
}
