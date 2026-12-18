/**
 * `POST /gateway/calendar/event`: add, edit, move, cancel or answer one event
 * on a primary Google Calendar of the person whose token this is
 * (`lib/calendarWrite.ts`, `lib/calendarEdit.ts`). An existing event is
 * looked for on each of their calendars that may be changed.
 *
 * Body `{ accessToken, expectedWorkspaceId, change, check? }`. Answers
 * `{ ok: true, calendar, guests?, meet? }` (with `check`, nothing changes; a
 * change to an existing event checked names who it would tell, a create its invitees; a
 * create with a Meet answers its link) or `{ ok: false, refused }`.
 *
 * The gateway makes Tex's change to an event nobody else is on at once, and
 * holds any other for the person's yes (`apps/mcp/src/tools/calendarGate.js`).
 * Decided here: the calendar is one of the token's person's own connections
 * that granted `calendar.events`, the limits hold, and a change to an
 * existing event reaches exactly one event, never the shared parts of an
 * invite somebody else organizes (`not_organizer`). One with guests is changed only with
 * `notify_guests`, and then Google tells them (`sendUpdates=all`); otherwise
 * `sendUpdates=none`. A new event invites guests only with it too, and gets a
 * Google Meet with `meet` (`conferenceDataVersion=1`). Nothing of the event is stored or logged; Google's
 * error body can quote it, so only a status is.
 *
 * A create is safe to send twice (a review of a chat, 2026-10-24: "Serving at
 * church" landed twice, the second call sent after the first looked failed).
 * Its Google event id is worked out from the calendar, the title and the
 * moments (`createdEventId`), so the same event asked for again is Google's
 * 409 and answered as the one already there (`existing`); one the person
 * deleted since holds that id still, cancelled, so it is added afresh.
 *
 * A refusal Google gave carries what Google said (`google`: status, reason,
 * message), so Tex tells the person the real reason rather than "try again"
 * (@shyoh, 2026-10-25: a birthday refused "several times", every one the 400
 * of an id Google does not take).
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { json, stringField } from "../gatewayAuth";
import type { CalendarChange, CalendarRefusal, CalendarTime, GoogleEvent } from "../calendarWrite";
import { googleTime, instant, matchingEvents, meetLink, readCalendarChange, searchWindow } from "../calendarWrite";
import { googleReminders } from "../calendarEdit";
import { keptEnd } from "../calendarTimes";
import { EVENTS_ENDPOINT, existingEventRequest, whoHears } from "./calendarEditRequest";

function log(fields: Record<string, string | number | boolean>): void {
  console.log(JSON.stringify({ event: "calendar_write", ...fields }));
}

type Found = { ok: true; event: GoogleEvent; guests: string[]; zone?: string } | { ok: false; refused: CalendarRefusal };

/** The one event a change names on one calendar, or why there is not exactly one. */
async function findEvent(accessToken: string, change: CalendarChange, check: boolean): Promise<Found> {
  const query = new URLSearchParams({ ...searchWindow(change.start), singleEvents: "true", q: change.title, maxResults: "50" });
  let response = await fetch(`${EVENTS_ENDPOINT}?${query}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!response.ok) {
    log({ outcome: "http_error", stage: "find", status: response.status });
    return { ok: false, refused: "unavailable" };
  }
  let listed = (await response.json().catch(() => null)) as { items?: unknown; timeZone?: unknown } | null;
  let matches = matchingEvents(listed?.items, change);
  if (matches.length === 0) {
    // Google's word search misses a title written a little differently; the moment does not.
    query.delete("q");
    response = await fetch(`${EVENTS_ENDPOINT}?${query}`, { headers: { Authorization: `Bearer ${accessToken}` } });
    listed = response.ok ? ((await response.json().catch(() => null)) as { items?: unknown; timeZone?: unknown } | null) : null;
    matches = matchingEvents(listed?.items, change);
  }
  if (matches.length === 0) return { ok: false, refused: "not_found" };
  if (matches.length > 1) return { ok: false, refused: "ambiguous" };
  const event = matches[0]!;
  const heard = whoHears(change, event);
  if (!heard.ok) return heard;
  if (heard.guests.length > 0 && !change.notifyGuests && !check) return { ok: false, refused: "has_guests" };
  // The listing names the calendar's own time zone, read under the event scope
  // already granted; Google's calendars.get would need a wider one.
  return { ok: true, event, guests: heard.guests, ...(typeof listed?.timeZone === "string" ? { zone: listed.timeZone } : {}) };
}

const BASE32HEX = "0123456789abcdefghijklmnopqrstuv";
/** Google's rule for an event id a create names (Calendar API, Events: insert). */
export const GOOGLE_EVENT_ID = /^[0-9a-v]{5,1024}$/;

export type GoogleSaid = { status: number; reason?: string; message?: string };

/**
 * What Google said when it refused, for the person to hear: the status, its
 * reason code, and its message cut to one short line. Only the status and
 * reason are logged, since a message can quote the event.
 */
export async function googleSaid(response: Response): Promise<GoogleSaid> {
  const body = (await response.json().catch(() => null)) as { error?: { message?: unknown; errors?: Array<{ reason?: unknown }> } } | null;
  const reason = body?.error?.errors?.[0]?.reason;
  const message = body?.error?.message;
  return {
    status: response.status,
    ...(typeof reason === "string" && /^[A-Za-z]{1,40}$/.test(reason) ? { reason } : {}),
    ...(typeof message === "string" && message.trim() !== ""
      ? { message: message.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, " ").trim().slice(0, 200) }
      : {}),
  };
}

/**
 * The Google event id a create asks for: the same calendar, title (any case
 * or spacing), start and end always give the same one, in the base32hex
 * Google takes (`GOOGLE_EVENT_ID`). Nothing of the event can be read back from it.
 */
export async function createdEventId(connectionId: string, change: CalendarChange): Promise<string> {
  const title = change.title.trim().replace(/\s+/g, " ").toLowerCase();
  const key = [connectionId, title, instant(change.start), instant(change.end!), (change.recurrence ?? []).join(";")].join("\n");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
  let bits = 0;
  let value = 0;
  // Google takes 5 to 1,024 of base32hex's own characters (0-9, a-v) and
  // nothing else: a prefix like "ctx" ("x" is past "v") made every create a
  // 400 (@shyoh, 2026-10-25).
  let id = "";
  for (const byte of digest.subarray(0, 20)) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      id += BASE32HEX[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return id;
}

/**
 * Google repeats a timed event only in a named IANA time zone; an offset alone is refused ("Missing time zone
 * definition for start time"). A repeating, timed event is sent with the calendar's own zone; anything else is as it was.
 */
export function zoned(at: Record<string, string>, recurrence: string[] | null, zone: string | null): Record<string, string> {
  return recurrence !== null && recurrence.length > 0 && zone !== null && "dateTime" in at ? { ...at, timeZone: zone } : at;
}

/** Whether a create repeats a timed event, which Google takes only with a named zone. */
function needsZone(change: CalendarChange): boolean {
  return change.action === "create" && change.recurrence !== null && change.recurrence.length > 0 && "dateTime" in change.start;
}

/** The calendar's own time zone, as the events listing names it (read under the event scope already granted). */
async function calendarZone(accessToken: string): Promise<string | null> {
  const response = await fetch(`${EVENTS_ENDPOINT}?maxResults=1`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!response.ok) return null;
  const listed = (await response.json().catch(() => null)) as { timeZone?: unknown } | null;
  return typeof listed?.timeZone === "string" && listed.timeZone !== "" ? listed.timeZone : null;
}

/** The one request that adds a new event, under `id` when given. */
export function createRequest(change: CalendarChange, id: string | null, zone: string | null = null): { url: string; method: string; body: string } {
  const quiet = change.notifyGuests ? "?sendUpdates=all" : "?sendUpdates=none";
  return {
    url: `${EVENTS_ENDPOINT}${quiet}${change.meet ? "&conferenceDataVersion=1" : ""}`,
    method: "POST",
    body: JSON.stringify({
      ...(id !== null ? { id } : {}),
      summary: change.title,
      start: zoned(googleTime(change.start), change.recurrence, zone),
      end: zoned(googleTime(change.end!), change.recurrence, zone),
      ...(change.location !== null ? { location: change.location } : {}),
      ...(change.notes !== null ? { description: change.notes } : {}),
      ...(change.guests.length > 0 ? { attendees: change.guests.map((email) => ({ email })) } : {}),
      ...(change.reminders !== null ? { reminders: googleReminders(change.reminders) } : {}),
      ...(change.recurrence !== null ? { recurrence: change.recurrence } : {}),
      ...(change.meet
        ? { conferenceData: { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: "hangoutsMeet" } } } }
        : {}),
    }),
  };
}

/**
 * A move's or an edit's new end when the change named only a new start: the event's own length from the new start
 * (`calendarTimes.ts` `keptEnd`). null when nothing needs one; false when the length cannot be kept (a whole-day event
 * moved to a time, or the other way, or past the longest span), which needs an end.
 */
export function keptLength(change: CalendarChange, event: GoogleEvent): { change: CalendarChange; end: string } | null | false {
  const newStart = change.action === "move" ? change.newStart : change.action === "edit" ? (change.edit?.newStart ?? null) : null;
  const named = change.action === "move" ? change.newEnd !== null : change.edit?.newEnd !== undefined;
  if (newStart === null || named) return null;
  const at = (side: GoogleEvent["start"]) => (typeof side?.date === "string" ? side.date : typeof side?.dateTime === "string" ? side.dateTime : null);
  const end = keptEnd(at(event.start), at(event.end), "date" in newStart ? newStart.date : newStart.dateTime);
  if (end === null) return false;
  const newEnd: CalendarTime = /^\d{4}-\d{2}-\d{2}$/.test(end) ? { date: end } : { dateTime: end };
  const length = instant(newEnd) - instant(newStart);
  if (length <= 0 || length > 14 * 24 * 60 * 60 * 1000) return false;
  return change.action === "move" ? { change: { ...change, newEnd }, end } : { change: { ...change, edit: { ...change.edit, newEnd } }, end };
}

type Writer = { connectionId: Id<"googleConnections">; address: string };

export async function gatewayCalendarWriteHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const expected = stringField(body, "expectedWorkspaceId");
  const change = readCalendarChange(body.change);
  const check = body.check === true;
  if (accessToken === null || expected === null) return json({ ok: false, refused: "not_allowed" });
  if (change === null) return json({ ok: false, refused: "invalid" });

  const claim = async (spend: boolean) =>
    await ctx.runMutation(internal.functions.calendarWrite.claimCalendarWrite, {
      hashedAccessToken: await hashToken(accessToken),
      expectedWorkspaceId: expected,
      action: change.action,
      spend,
    });
  let room = await claim(false);
  // Stored scopes said read-only: Google is asked what the grant really holds before anybody is told to reconnect (`googleScopeCheck.ts`).
  let readOnly: string[] = [];
  if (!room.ok && room.refused === "calendar_read_only") {
    const recheck = await ctx.runAction(internal.functions.googleScopeCheck.recheckCalendarWrite, {
      hashedAccessToken: await hashToken(accessToken),
      expectedWorkspaceId: expected,
    });
    readOnly = recheck.readOnly;
    if (recheck.writable) room = await claim(false);
  }
  if (!room.ok) {
    log({ outcome: "refused", reason: room.refused, check });
    return json({ ok: false, refused: room.refused, ...(room.refused === "calendar_read_only" ? { accounts: readOnly } : {}) });
  }

  try {
    // A new event goes on the calendar named, or the first that may be changed;
    // an existing one is looked for on each in turn, since the person may have connected several.
    const named = change.calendar === null ? room.writers : room.writers.filter((row: Writer) => row.address.toLowerCase() === change.calendar!.toLowerCase());
    if (named.length === 0) {
      log({ outcome: "refused", reason: "other_calendar", check });
      return json({ ok: false, refused: "other_calendar" });
    }
    const writers: Writer[] = change.action === "create" ? [named[0]!] : named;
    if (check && change.action === "create") {
      return json({ ok: true, calendar: named[0]!.address, ...(change.guests.length > 0 ? { guests: change.guests } : {}) });
    }
    let found: Found = { ok: false, refused: "not_found" };
    let writer: Writer | null = null;
    let googleToken: string | null = null;
    for (const candidate of writers) {
      const minted = await ctx.runAction(internal.functions.googleConnect.mintGoogleAccessToken, { role: "agent" as const, connectionId: candidate.connectionId });
      if (minted === null) {
        log({ outcome: "no_token" });
        found = found.ok === false && found.refused === "not_found" ? { ok: false, refused: "unavailable" } : found;
        continue;
      }
      if (change.action === "create") {
        writer = candidate;
        googleToken = minted.accessToken;
        found = { ok: true, event: {}, guests: [] };
        break;
      }
      const here = await findEvent(minted.accessToken, change, check);
      if (here.ok || here.refused !== "not_found") {
        found = here;
        writer = candidate;
        googleToken = minted.accessToken;
        break;
      }
    }
    if (!found.ok || writer === null || googleToken === null) {
      const refused = found.ok ? "unavailable" : found.refused;
      log({ outcome: "refused", reason: refused, action: change.action, check });
      return json({ ok: false, refused });
    }
    // A new start with no new end keeps the event's own length, worked out from the event found here, and named back
    // so the gateway shows (and holds) the whole new time before anybody says yes.
    const kept = keptLength(change, found.event);
    if (kept === false) {
      log({ outcome: "refused", reason: "needs_end", action: change.action, check });
      return json({ ok: false, refused: "needs_end" });
    }
    const ready = kept === null ? change : kept.change;
    const newEnd = kept === null ? {} : { new_end: kept.end };
    // A change to an existing event checked: whether it would tell anybody, so the gateway knows to ask first.
    if (check) return json({ ok: true, calendar: writer.address, guests: found.guests, ...newEnd });
    const eventId = change.action === "create" ? await createdEventId(writer.connectionId, change) : null;
    // A repeating timed event needs a named zone; without one Google would only refuse it, so nothing is sent.
    const zone = needsZone(change) ? await calendarZone(googleToken) : null;
    const request = needsZone(change) && zone === null ? null : change.action === "create" ? createRequest(change, eventId, zone) : await existingEventRequest(ready, found.event, { accessToken: googleToken, calendarZone: found.zone });
    if (request === null) {
      log({ outcome: "http_error", stage: "prepare", action: change.action });
      return json({ ok: false, refused: "unavailable" });
    }
    // Spent before the change is made: one that fails after Google took it
    // still counted, the safe direction for a limit.
    const spent = await claim(true);
    if (!spent.ok) return json({ ok: false, refused: spent.refused });
    const send = async (sent: { url: string; method: string; body?: string }) =>
      await fetch(sent.url, {
        method: sent.method,
        headers: { Authorization: `Bearer ${googleToken}`, "Content-Type": "application/json" },
        ...(sent.body !== undefined ? { body: sent.body } : {}),
      });
    let response = await send(request);
    if (response.status === 409 && eventId !== null) {
      // The same create, already made: the event it made is the answer, unless the person has deleted it since.
      const there = await fetch(`${EVENTS_ENDPOINT}/${eventId}`, { headers: { Authorization: `Bearer ${googleToken}` } });
      const event = there.ok ? ((await there.json().catch(() => null)) as { status?: unknown } | null) : null;
      if (event !== null && event.status !== "cancelled") {
        log({ outcome: "existing", action: change.action });
        const meet = change.meet ? meetLink(event) : null;
        return json({ ok: true, calendar: writer.address, existing: true, ...(meet !== null ? { meet } : {}) });
      }
      // Deleted (cancelled, or gone: Google keeps a deleted id taken either way): added afresh under an id of Google's.
      // A read that failed otherwise may hide the event still there, so nothing more is sent.
      log({ outcome: "id_taken", action: change.action, status: there.status });
      if (event !== null || there.status === 404 || there.status === 410) response = await send(createRequest(change, null, zone));
    } else if (response.status === 400 && eventId !== null) {
      // An id Google will not take must never cost the event: the same create goes once more without one.
      const said = await googleSaid(response);
      log({ outcome: "id_refused", action: change.action, status: said.status, ...(said.reason ? { reason: said.reason } : {}) });
      response = await send(createRequest(change, null, zone));
    }
    log({ outcome: response.ok ? "changed" : "http_error", action: change.action, status: response.status });
    if (response.status === 403 && change.action !== "create") return json({ ok: false, refused: "not_organizer" });
    if (!response.ok) {
      const said = await googleSaid(response);
      log({ outcome: "google_refused", action: change.action, status: said.status, ...(said.reason ? { reason: said.reason } : {}) });
      return json({ ok: false, refused: "unavailable", google: said });
    }
    const meet = change.meet || change.edit?.meet ? meetLink(await response.json().catch(() => null)) : null;
    return json({ ok: true, calendar: writer.address, ...(meet !== null ? { meet } : {}), ...newEnd });
  } catch {
    log({ outcome: "transport_error", action: change.action });
    return json({ ok: false, refused: "unavailable" });
  }
}
