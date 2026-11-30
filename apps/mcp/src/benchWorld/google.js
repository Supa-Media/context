/**
 * A BENCH WORLD'S GMAIL AND CALENDAR: what a world person's mail and calendar hold, and what Tex did to them.
 *
 * A real person's mail and calendar are read live from Google by the control plane (`/gateway/email/*`,
 * `/gateway/calendar/*`), which holds the token. A world has neither, so a plan may give each person a `google`
 * stand-in, kept in their own person object (`/bench/google`, `searchBench/store.js`), and the world's control plane
 * (`controlPlane.js`) answers those routes from it in the control plane's own shapes:
 *
 * - `email/search` matches a Gmail query over the stand-in's messages, newest first: words, "phrases", `from:`,
 *   `to:`, `cc:`, `subject:`, `-` negation, `OR`, `{any of these}`, and `after:`/`before:` (YYYY/MM/DD). Every other
 *   operator (`in:`, `label:`, `has:`, ...) matches everything.
 * - `email/read` answers one message by id.
 * - `calendar/days` renders the days through the gateway's own live renderer (`communications/calendarLive.js`), its
 *   Google answer drawn from the stand-in's events.
 * - `email/send`, `email/draft` and `calendar/event` change nothing outside: each is kept in the person's outbox,
 *   which `changes` reads back. A created event joins the calendar, a cancelled one leaves it, a moved one moves.
 *
 * The words of a world's mail and calendar are the plan's, invented by its caller: no real mailbox is reached.
 */

import { readCalendarDays } from "../communications/calendarLive.js";
import { keptEnd } from "../tools/calendarTimes.js";

export const MAX_MESSAGES = 500;
export const MAX_EVENTS = 500;
const MAX_BODY = 64_000;
const MAX_LINE = 1_000;
export const MAX_OUTBOX = 500;
const ADDRESS = /^[^\s@<>]{1,64}@[^\s@<>]{1,190}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

export class GoogleRefused extends Error {}
const refuse = (message) => {
  throw new GoogleRefused(message);
};

const line = (value, name, most = MAX_LINE) => {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.length > most) refuse(`${name} is text, at most ${most} characters`);
  return value;
};
const list = (value, name) => {
  const items = value === undefined ? [] : Array.isArray(value) ? value : [value];
  if (items.length > 50 || !items.every((item) => typeof item === "string" && item.length <= 320)) refuse(`${name} is up to 50 addresses`);
  return items;
};

/** A plan's `google` for one person, checked: `{address, mail, events}`, or null when the plan gives none. */
export function checkGoogle(google, person) {
  if (google === undefined || google === null) return null;
  if (typeof google !== "object" || Array.isArray(google)) refuse(`${person}'s google is { address, mail?, events? }`);
  const address = typeof google.address === "string" ? google.address.trim().toLowerCase() : "";
  if (!ADDRESS.test(address)) refuse(`${person}'s google.address is one email address`);
  const mail = google.mail ?? [];
  const events = google.events ?? [];
  if (!Array.isArray(mail) || mail.length > MAX_MESSAGES) refuse(`google.mail is up to ${MAX_MESSAGES} messages`);
  if (!Array.isArray(events) || events.length > MAX_EVENTS) refuse(`google.events is up to ${MAX_EVENTS} events`);
  const ids = new Set();
  const fresh = (id, i, kind) => {
    const value = id === undefined ? `${kind}${i + 1}` : id;
    if (typeof value !== "string" || !ID.test(value) || ids.has(value)) refuse(`a ${kind} id is unique, letters, digits, _ and -`);
    ids.add(value);
    return value;
  };
  return {
    address,
    mail: mail.map((m, i) => {
      if (!m || typeof m !== "object") refuse("a message is { from, subject, date, body, to?, cc?, id? }");
      const date = typeof m.date === "string" && Number.isFinite(Date.parse(m.date)) ? new Date(m.date).toISOString() : refuse("a message's date is a time, like 2026-11-20T15:00:00Z");
      const body = line(m.body, "a message's body", MAX_BODY);
      return { id: fresh(m.id, i, "m"), threadId: typeof m.threadId === "string" && ID.test(m.threadId) ? m.threadId : null, date, from: line(m.from, "from"), to: list(m.to ?? address, "to"), cc: list(m.cc, "cc"), subject: line(m.subject, "subject"), body };
    }),
    events: events.map((e, i) => checkEvent(e, fresh(e?.id, i, "e"))),
  };
}

function checkEvent(e, id) {
  if (!e || typeof e !== "object") refuse("an event is { title, start, end, location?, notes?, guests? }");
  const allDay = typeof e.start === "string" && DAY.test(e.start);
  const timeOk = (value) => typeof value === "string" && (allDay ? DAY.test(value) : INSTANT.test(value) && Number.isFinite(Date.parse(value)));
  if (!timeOk(e.start) || !timeOk(e.end ?? e.start)) refuse("an event's start and end are both days (2026-11-20) or both times with offsets (2026-11-20T15:00:00-05:00)");
  return { id, title: line(e.title, "an event's title"), start: e.start, end: e.end ?? e.start, location: line(e.location, "location"), notes: line(e.notes, "notes", MAX_BODY), guests: list(e.guests, "guests") };
}

/** One stand-in event as Google's events list answers it, for the live renderer. */
function googleEvent(event, address) {
  const allDay = DAY.test(event.start);
  const end = allDay && event.end === event.start ? nextDay(event.start) : event.end;
  return {
    id: event.id,
    status: "confirmed",
    summary: event.title,
    ...(event.location ? { location: event.location } : {}),
    ...(event.notes ? { description: event.notes } : {}),
    start: allDay ? { date: event.start } : { dateTime: event.start },
    end: allDay ? { date: end } : { dateTime: end },
    organizer: { email: address, self: true },
    attendees: event.guests.map((email) => ({ email, responseStatus: "needsAction" })),
  };
}

const nextDay = (day) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** The Gmail query a search asks, as a test of one message. */
export function matcherOf(query) {
  const tokens = String(query).match(/-?\{[^}]*\}|-?"[^"]*"|-?\([^)]*\)|\S+/g) ?? [];
  const clauses = [];
  let pending = null;
  for (const token of tokens) {
    if (token === "AND") continue;
    if (token === "OR") {
      pending = clauses.pop() ?? null;
      continue;
    }
    const test = termOf(token);
    if (pending !== null) {
      const left = pending;
      clauses.push((m) => left(m) || test(m));
      pending = null;
    } else clauses.push(test);
  }
  if (pending !== null) clauses.push(pending);
  return (message) => clauses.every((clause) => clause(message));
}

const textOf = (m) => `${m.from}\n${m.to.join(" ")}\n${m.cc.join(" ")}\n${m.subject}\n${m.body}`.toLowerCase();
const has = (haystack, needle) => needle === "" || haystack.toLowerCase().includes(needle.toLowerCase());
const unquote = (word) => word.replace(/^"|"$/g, "");
const dayOf = (value) => (/^\d{4}[/-]\d{1,2}[/-]\d{1,2}$/.test(value) ? Date.parse(value.replaceAll("/", "-").replace(/-(\d)(?=-|$)/g, "-0$1")) : NaN);

function termOf(token) {
  if (token.startsWith("-")) {
    const inner = termOf(token.slice(1));
    return (m) => !inner(m);
  }
  if (token.startsWith("{") || token.startsWith("(")) {
    const inner = token.slice(1, -1).match(/"[^"]*"|\S+/g) ?? [];
    const tests = inner.filter((t) => t !== "OR").map(termOf);
    return token.startsWith("{") ? (m) => tests.some((t) => t(m)) : (m) => tests.every((t) => t(m));
  }
  const field = /^(from|to|cc|bcc|subject|after|before|newer|older):(.*)$/i.exec(token);
  if (field) {
    const [, name, raw] = field;
    const value = unquote(raw);
    switch (name.toLowerCase()) {
      case "from":
        return (m) => has(m.from, value);
      case "to":
        return (m) => m.to.some((a) => has(a, value));
      case "cc":
      case "bcc":
        return (m) => m.cc.some((a) => has(a, value));
      case "subject":
        return (m) => has(m.subject, value);
      case "after":
      case "newer": {
        const at = dayOf(value);
        return Number.isFinite(at) ? (m) => Date.parse(m.date) >= at : () => true;
      }
      default: {
        const at = dayOf(value);
        return Number.isFinite(at) ? (m) => Date.parse(m.date) < at : () => true;
      }
    }
  }
  if (/^[a-z_]+:/i.test(token)) return () => true;
  const word = unquote(token);
  return (m) => has(textOf(m), word);
}

const snippetOf = (body) => body.replace(/\s+/g, " ").trim().slice(0, 200);

/** `email/search`, as `gatewayRoutes/personMail.ts` answers it. */
export function searchMail(google, { query, limit, address }) {
  if (address !== undefined && address !== null && address !== google.address) return { ok: false, refused: "not_allowed" };
  const take = Math.min(Math.max(Number.isInteger(limit) ? limit : 10, 1), 50);
  const test = matcherOf(query ?? "");
  const results = google.mail
    .filter(test)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, take)
    .map((m) => ({ address: google.address, id: m.id, threadId: m.threadId ?? m.id, date: m.date, from: m.from, to: m.to.join(", "), subject: m.subject, snippet: snippetOf(m.body) }));
  return { ok: true, results, mailboxes: [mailboxOf(google)] };
}

/** The mailbox a world person's mail stands for, where synced mail would be filed. */
export const mailboxOf = (google) => ({ address: google.address, folder: "inbox/email" });

/** `email/read`. */
export function readMail(google, { address, id, attachment }) {
  if (typeof address === "string" && address.toLowerCase() !== google.address) return { ok: false, refused: "not_found" };
  if (attachment !== undefined) return { ok: false, refused: "not_found" };
  const m = google.mail.find((message) => message.id === id);
  if (!m) return { ok: false, refused: "not_found" };
  return { ok: true, message: { address: google.address, id: m.id, threadId: m.threadId ?? m.id, date: m.date, from: m.from, to: m.to.join(", "), subject: m.subject, body: m.body, truncated: false, attachments: [] } };
}

/** `calendar/days`: each asked day rendered as the live read renders a Google calendar's. */
export async function calendarDays(google, { date, days, account }, timeZone) {
  if (account !== undefined && account !== google.address) return { ok: false, refused: "other_calendar" };
  const items = google.events.map((event) => googleEvent(event, google.address));
  const zone = typeof timeZone === "string" && timeZone !== "" ? timeZone : "UTC";
  const fetchImpl = async () => Response.json({ items, timeZone: zone });
  const read = await readCalendarDays({ fetchImpl, accessToken: "bench-world", account: google.address, from: date, days, nonce: `world:${google.address}` });
  return { ok: true, days: read.days.map((day) => ({ address: google.address, date: day.date, text: day.text })), unanswered: [], reconnect: [], aiAccess: [] };
}

const sameStart = (event, start) => event.start === start || (Number.isFinite(Date.parse(event.start)) && Date.parse(event.start) === Date.parse(start));

/**
 * `calendar/event`: the change as Google would make it to the stand-in's events, `{answer, events}`; `events` is
 * null when nothing changed. A check changes nothing.
 */
export function changeCalendar(google, { change, check }) {
  const calendar = google.address;
  if (!change || typeof change !== "object") return { answer: { ok: false, refused: "invalid" }, events: null };
  if (change.calendar !== undefined && change.calendar !== calendar) return { answer: { ok: false, refused: "other_calendar" }, events: null };
  const matches = change.action === "create" ? [] : google.events.filter((e) => e.title.toLowerCase() === String(change.title).toLowerCase() && sameStart(e, change.start));
  if (change.action !== "create" && matches.length === 0) return { answer: { ok: false, refused: "not_found" }, events: null };
  if (matches.length > 1) return { answer: { ok: false, refused: "ambiguous" }, events: null };
  const target = matches[0];
  // A new start with no new end keeps the event's own length, as the control plane works it out (`calendarTimes.js`).
  const kept = target && change.new_start !== undefined && change.new_end === undefined ? keptEnd(target.start, target.end, change.new_start) : null;
  if (target && change.new_start !== undefined && change.new_end === undefined && kept === null) return { answer: { ok: false, refused: "needs_end" }, events: null };
  const keptAnswer = kept !== null ? { new_end: kept } : {};
  if (check === true) return { answer: { ok: true, calendar, guests: [], ...keptAnswer }, events: null };
  let events = google.events;
  if (change.action === "create") {
    const existing = google.events.find((e) => e.title === change.title && sameStart(e, change.start));
    if (existing) return { answer: { ok: true, calendar, guests: [], existing: true }, events: null };
    events = [...events, { id: `c${Date.now().toString(36)}${events.length}`, title: change.title, start: change.start, end: change.end ?? change.start, location: change.location ?? "", notes: change.notes ?? "", guests: change.guests ?? [] }];
  } else if (change.action === "cancel") {
    events = events.filter((e) => e !== target);
  } else if (change.action === "move") {
    events = events.map((e) => (e === target ? { ...e, start: change.new_start, end: change.new_end ?? kept ?? change.new_start } : e));
  } else if (change.action === "edit") {
    events = events.map((e) =>
      e === target
        ? {
            ...e,
            ...(change.new_title ? { title: change.new_title } : {}),
            ...(change.end ? { end: change.end } : {}),
            ...(change.location !== undefined ? { location: change.location } : {}),
            ...(change.notes !== undefined ? { notes: change.notes } : {}),
            guests: [...new Set([...e.guests.filter((g) => !(change.remove_guests ?? []).includes(g)), ...(change.add_guests ?? [])])],
          }
        : e,
    );
  }
  // An rsvp changes nothing the stand-in holds: it is kept in the outbox only.
  return { answer: { ok: true, calendar, guests: [], ...keptAnswer }, events };
}

/** `email/send` and `email/draft`: who it goes from. A check sends nothing. */
export function mailFrom(google, email) {
  if (email?.from !== undefined && email.from !== "" && String(email.from).toLowerCase() !== google.address) return { ok: false, refused: "not_their_address" };
  return { ok: true, from: google.address };
}

/** What the outbox keeps of one email or calendar change. */
export function outboxEntry(route, body, at) {
  if (route === "/gateway/calendar/event") return { kind: "calendar", at, change: body.change };
  const email = body.email && typeof body.email === "object" ? body.email : {};
  return { kind: route === "/gateway/email/draft" ? "draft" : "email", at, email };
}

/**
 * `/bench/google` in a world person's own object (`searchBench/store.js`): `op` `put` (`{google, timeZone}`, the plan's),
 * `get`, `events` (the calendar after a change), `record` (`{entry}`, kept in the outbox) and `outbox` (`{after}`,
 * the entries kept since). `bench` is the object: its `meta` and `setMeta`.
 */
export function serveWorldGoogle(bench, input) {
  const held = () => bench.meta()["world:google"] ?? null;
  switch (input?.op) {
    case "put":
      bench.setMeta("world:google", { ...input.google, timeZone: input.timeZone ?? null });
      bench.setMeta("world:outbox", []);
      return { ok: true };
    case "get":
      return { google: held() };
    case "events": {
      const google = held();
      if (google === null || !Array.isArray(input.events) || input.events.length > MAX_EVENTS) return { ok: false };
      bench.setMeta("world:google", { ...google, events: input.events });
      return { ok: true };
    }
    case "record": {
      const outbox = bench.meta()["world:outbox"] ?? [];
      if (outbox.length >= MAX_OUTBOX) return { ok: false, full: true };
      const seq = (outbox.at(-1)?.seq ?? 0) + 1;
      bench.setMeta("world:outbox", [...outbox, { ...input.entry, seq }]);
      return { ok: true, seq };
    }
    case "outbox": {
      const after = Number.isInteger(input.after) ? input.after : 0;
      return { entries: (bench.meta()["world:outbox"] ?? []).filter((entry) => entry.seq > after) };
    }
    default:
      return { ok: false };
  }
}
