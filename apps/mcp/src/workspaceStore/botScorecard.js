/**
 * Each bot's scorecard, read off its mail history (`projects/bot-scorecard`, Seyi's spec of 2026-12-01, greenlit by
 * Billy for Product the same day): how much it is asked, how often and how fast it answers, and what is still open.
 *
 * Every number is counted from the bots' event log (`botEvents.js`) and the live queue (`botInbox.js`), with no model
 * in the loop, so the same log always gives the same card. There is no combined score: workload, responsiveness and
 * the open queue stay separate numbers (Seyi: "Do not introduce a combined performance score yet").
 *
 * What counts as a request is Billy's rule (Product, 2026-12-01): a line to one named bot is an ask, a line to
 * everyone is a note, whatever its sender tagged it. Lines logged before the log kept whom a line went to
 * (context#84) fall back to the sender's own tag. Notes to everyone and routines are counted beside the requests,
 * never scored, so a bot is not rewarded for traffic.
 *
 * A request is resolved by the first answer or close in its note after it arrived: an answer is the bot writing there,
 * a close is a won't-reply or finished work (`botInbox.js` `close`, `closeAsk`). Time to answer counts answers only. A
 * request whose item the queue dropped unanswered (two weeks, or past its cap) is neither answered nor still open.
 *
 * Days are New York days, as the routines' are. Each event is counted only where the reader may read its note.
 *
 * What still waits is the queue's own rule, `isOwedAsk` (`botInbox.js`), the same one counts and check-ins read.
 */

import { isOwedAsk } from "./botInbox.js";
import { percentile } from "./obligationLog.js";
import { recentEvents } from "./recentEvents.js";

/** The windows each card reports, in days. */
export const SCORECARD_WINDOWS = Object.freeze([1, 7, 30]);
export const SCORECARD_ZONE = "America/New_York";
const DAY_MS = 24 * 60 * 60 * 1000;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** A day further back than the longest window, so a request answered inside it that arrived just before still pairs. */
const SPAN_MS = (Math.max(...SCORECARD_WINDOWS) + 1) * DAY_MS;
const logs = new WeakMap();
/** The bots' events the cards count, held between asks (`recentEvents.js`). A bot reading its mail is not one. */
function eventsOf(sql, at) {
  if (!logs.has(sql)) {
    logs.set(sql, recentEvents(sql, { table: "ws_bot_events", columns: ["bot", "event", "note_key", "note", "mail_kind", "addressed"], span: SPAN_MS, keep: (row) => row.event !== "read" }));
  }
  const { events, since } = logs.get(sql).read(at);
  return events.filter((event) => event.at >= since);
}

const dayFormats = new Map();
/** A zone's day formatter, made once: making one costs far more than using it. Throws for a zone nobody knows. */
function dayFormat(zone) {
  if (!dayFormats.has(zone)) dayFormats.set(zone, new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }));
  return dayFormats.get(zone);
}

/** `at`'s calendar day in `zone`, `YYYY-MM-DD`. */
export function dayIn(at, zone = SCORECARD_ZONE) {
  try {
    return dayFormat(zone).format(new Date(at));
  } catch {
    return new Date(at).toISOString().slice(0, 10);
  }
}

/** Every zone's day turns on a quarter hour. */
const QUARTER_MS = 15 * 60 * 1000;
/** `dayIn` for many times at once, worked out once a quarter hour. A month of bots' mail asks it for every line (Dev2, 2026-12-26). */
function daysIn(zone) {
  const kept = new Map();
  return (at) => {
    const quarter = Math.floor(at / QUARTER_MS);
    if (!kept.has(quarter)) kept.set(quarter, dayIn(quarter * QUARTER_MS, zone));
    return kept.get(quarter);
  };
}

/** Whether an `asked` event is a request: to one named bot, or, logged before that was kept, tagged an ask. */
export function isRequest(event) {
  if (event.event !== "asked" || event.mailKind === "routine") return false;
  return event.addressed === "one" || ((event.addressed === null || event.addressed === undefined) && event.mailKind === "ask");
}

/** The `p`th percentile (0 to 1) of sorted `values`, nearest rank; null for none. One copy, shared with the obligation log. */
export { percentile };

/**
 * Requests paired with what resolved them, from one bot's events oldest first: `[{at, outcome, doneAt, key}]`, where
 * `outcome` is "answered", "closed" or null for none yet. Also the lines that are not requests.
 */
export function pairRequests(events) {
  const pending = new Map();
  const requests = [];
  const others = [];
  for (const event of events) {
    if (event.event === "asked") {
      if (isRequest(event)) {
        const request = { at: event.at, outcome: null, doneAt: null, key: event.noteKey };
        requests.push(request);
        pending.set(event.noteKey, [...(pending.get(event.noteKey) ?? []), request]);
      } else {
        others.push({ at: event.at, kind: event.mailKind === "routine" ? "routine" : "note" });
      }
      continue;
    }
    if (event.event !== "answered" && event.event !== "closed") continue;
    const waiting = pending.get(event.noteKey) ?? [];
    const left = [];
    for (const request of waiting) {
      if (request.at > event.at) {
        left.push(request);
        continue;
      }
      request.outcome = event.event;
      request.doneAt = event.at;
    }
    if (left.length === 0) pending.delete(event.noteKey);
    else pending.set(event.noteKey, left);
  }
  return { requests, others };
}

/** One window's numbers for one bot. */
function windowOf(days, requests, others, at) {
  const from = at - days * DAY_MS;
  const asked = requests.filter((request) => request.at >= from);
  const answeredIn = requests.filter((request) => request.outcome === "answered" && request.doneAt >= from);
  const times = answeredIn.map((request) => request.doneAt - request.at).sort((a, b) => a - b);
  const sum = times.reduce((total, ms) => total + ms, 0);
  return {
    days,
    requests: asked.length,
    answers: answeredIn.length,
    requestsPerDay: Math.round((asked.length / days) * 10) / 10,
    answersPerDay: Math.round((answeredIn.length / days) * 10) / 10,
    // Of the requests that arrived in the window, what became of each.
    answered: asked.filter((request) => request.outcome === "answered").length,
    closed: asked.filter((request) => request.outcome === "closed").length,
    waiting: asked.filter((request) => request.outcome === null && request.open).length,
    averageMs: times.length === 0 ? null : Math.round(sum / times.length),
    medianMs: percentile(times, 0.5),
    p90Ms: percentile(times, 0.9),
    notes: others.filter((other) => other.at >= from && other.kind === "note").length,
    routines: others.filter((other) => other.at >= from && other.kind === "routine").length,
  };
}

/**
 * Every bot's card as `sees` lets this reader read it: `[{bot, open, oldestAt, windows, days}]`. `open` is how many
 * requests still wait in its queue and `oldestAt` when the oldest arrived; `days` is the last 30 New York days, oldest
 * first, `{day, requests, answers}`.
 *
 * @param {any} sql
 * @param {{sees?: (path: string) => boolean, at?: number, zone?: string}} options
 */
export function botScorecards(sql, { sees = () => true, at = Date.now(), zone = SCORECARD_ZONE } = {}) {
  const longest = Math.max(...SCORECARD_WINDOWS);
  const seen = new Map();
  const visible = (path) => {
    if (!seen.has(path)) seen.set(path, sees(path) === true);
    return seen.get(path);
  };
  const byBot = new Map();
  for (const row of eventsOf(sql, at)) {
    if (!visible(row.note)) continue;
    const events = byBot.get(row.bot) ?? [];
    events.push({ event: row.event, noteKey: row.note_key, mailKind: row.mail_kind ?? null, addressed: row.addressed ?? null, at: row.at });
    byBot.set(row.bot, events);
  }
  // What still waits in each queue: a request with no answer is open only while its item is still owed (`isOwedAsk`).
  const queued = new Set(all(sql.exec("SELECT * FROM ws_bot_asks")).filter((row) => visible(row.note) && isOwedAsk(row)).map((row) => `${row.bot}\n${row.note_key}`));
  const dayOf = daysIn(zone);
  const dayKeys = [];
  for (let back = longest - 1; back >= 0; back -= 1) {
    const day = dayOf(at - back * DAY_MS);
    if (!dayKeys.includes(day)) dayKeys.push(day);
  }
  const cards = [];
  for (const [bot, events] of [...byBot].sort(([a], [b]) => a.localeCompare(b))) {
    const { requests, others } = pairRequests(events);
    for (const request of requests) request.open = request.outcome === null && queued.has(`${bot}\n${request.key}`);
    const open = requests.filter((request) => request.open);
    const perDay = new Map(dayKeys.map((day) => [day, { day, requests: 0, answers: 0 }]));
    for (const request of requests) {
      const asked = perDay.get(dayOf(request.at));
      if (asked) asked.requests += 1;
      const answered = request.outcome === "answered" ? perDay.get(dayOf(request.doneAt)) : undefined;
      if (answered) answered.answers += 1;
    }
    cards.push({
      bot,
      open: open.length,
      oldestAt: open.length === 0 ? null : Math.min(...open.map((request) => request.at)),
      windows: SCORECARD_WINDOWS.map((days) => windowOf(days, requests, others, at)),
      days: [...perDay.values()],
    });
  }
  return cards;
}
