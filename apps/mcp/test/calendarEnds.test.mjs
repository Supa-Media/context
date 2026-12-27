/**
 * An event's end left out (`src/tools/calendarTimes.js`, `calendarWrite.js`, `calendarGate.js`).
 *
 * 2026-11-27T02:17Z, Tex: `send calendar {action: "create", title: "Coffee with Rowan", start:
 * "2026-11-27T12:00:00-05:00", calendar: "<their address>"}` answered "Not changed: end is a time with its offset ...":
 * the schema showed `end` as optional and the check required it. Tex called again with an end and it worked.
 *
 * Sabotage record: making `resolveEnd` leave a create's end undefined (`defaulted: false`) fails "a create with no
 * end"; dropping the `new_end` the gate writes into the held change fails "a held move".
 */
import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { calendarCopy, readCalendarChange, toolCalendarEvent } from "../src/tools/calendarWrite.js";
import { calendarGate } from "../src/tools/calendarGate.js";
import { addMinutes, keptEnd, resolveEnd, withStartOffset } from "../src/tools/calendarTimes.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";

const NO_END_CREATE = { action: "create", title: "Coffee with Rowan", start: "2026-11-27T12:00:00-05:00", calendar: "nora@example.com" };
const NOW = Date.parse("2026-11-26T12:00:00Z");
// The words leave the year out only while it is this year, and read that from the clock.
mock.timers.enable({ apis: ["Date"], now: NOW });

test("a create with no end runs Google Calendar's default hour, written in the start's offset, and says so", async () => {
  const read = readCalendarChange(NO_END_CREATE);
  assert.equal(read.error, undefined);
  assert.equal(read.change.end, "2026-11-27T13:00:00-05:00");
  assert.equal(read.filled, "end");
  assert.match(calendarCopy(read.change, NOW), /Friday, November 27, 12 to 1 pm/);
  const sent = [];
  const store = { calendar: { change: async (change) => (sent.push(change), { ok: true, calendar: "nora@example.com" }) } };
  const answer = await toolCalendarEvent(store, NO_END_CREATE);
  assert.equal(answer.isError, undefined);
  assert.equal(sent[0].end, "2026-11-27T13:00:00-05:00");
  assert.match(answer.content[0].text, /It runs 60 minutes \(no end was given; Google Calendar's default\): Friday, November 27, 12 to 1 pm/);
});

test("a whole-day create with no end is that one day", () => {
  const read = readCalendarChange({ action: "create", title: "Offsite", start: "2026-12-03" });
  assert.equal(read.change.end, "2026-12-04");
  assert.match(calendarCopy(read.change, NOW), /Thursday, December 3, all day/);
});

test("duration_minutes is the other way to say the end, and only for a timed start; never with an end", () => {
  assert.equal(readCalendarChange({ ...NO_END_CREATE, duration_minutes: 30 }).change.end, "2026-11-27T12:30:00-05:00");
  assert.equal(readCalendarChange({ ...NO_END_CREATE, start: "2026-11-27T23:30:00-05:00", duration_minutes: 90 }).change.end, "2026-11-28T01:00:00-05:00");
  assert.match(readCalendarChange({ ...NO_END_CREATE, duration_minutes: 30, end: "2026-11-27T12:30:00-05:00" }).error, /not both/);
  assert.match(readCalendarChange({ ...NO_END_CREATE, duration_minutes: 0 }).error, /1 to 20,160/);
  assert.match(readCalendarChange({ ...NO_END_CREATE, duration_minutes: 20_161 }).error, /1 to 20,160/);
  assert.match(readCalendarChange({ ...NO_END_CREATE, duration_minutes: 1.5 }).error, /whole number/);
  assert.match(readCalendarChange({ ...NO_END_CREATE, start: "2026-11-27", duration_minutes: 60 }).error, /with a time/);
  assert.match(readCalendarChange({ action: "cancel", title: "x", start: NO_END_CREATE.start, duration_minutes: 30 }).error, /takes no duration_minutes/);
  assert.match(readCalendarChange({ action: "rsvp", title: "x", start: NO_END_CREATE.start, response: "accepted", duration_minutes: 30 }).error, /takes no duration_minutes/);
});

test("an end written without an offset takes the start's; a given end is never moved", () => {
  assert.equal(readCalendarChange({ ...NO_END_CREATE, end: "2026-11-27T12:30:00" }).change.end, "2026-11-27T12:30:00-05:00");
  assert.equal(readCalendarChange({ ...NO_END_CREATE, end: "2026-11-27T12:30" }).change.end, "2026-11-27T12:30-05:00");
  assert.equal(readCalendarChange({ ...NO_END_CREATE, end: "2026-11-27T12:30:00-05:00" }).filled, undefined);
  assert.equal(readCalendarChange({ ...NO_END_CREATE, start: "2026-11-27T17:00:00Z", end: "2026-11-27T18:00:00" }).change.end, "2026-11-27T18:00:00Z");
  // A start with no offset is still refused: there is nothing to take one from.
  assert.match(readCalendarChange({ ...NO_END_CREATE, start: "2026-11-27T12:00:00" }).error, /start is a time with its offset/);
  // An end before its start is still refused, offset or not.
  assert.match(readCalendarChange({ ...NO_END_CREATE, end: "2026-11-27T11:00:00" }).error, /end is after start/);
  assert.equal(withStartOffset("2026-11-27", "2026-11-27T12:00:00"), "2026-11-27T12:00:00");
});

test("a move or edit with a new start alone asks the control plane to keep the event's length; a new end alone is refused", () => {
  const move = readCalendarChange({ action: "move", title: "Standup", start: "2026-11-27T09:00:00-05:00", new_start: "2026-11-27T10:00:00-05:00" });
  assert.deepEqual(move.change, { action: "move", title: "Standup", start: "2026-11-27T09:00:00-05:00", new_start: "2026-11-27T10:00:00-05:00" });
  assert.match(calendarCopy(move.change, NOW), /To Friday, November 27, 10 am, as long as it is now/);
  const edit = readCalendarChange({ action: "edit", title: "Standup", start: "2026-11-27T09:00:00-05:00", new_start: "2026-11-27T10:00:00-05:00", duration_minutes: 15 });
  assert.equal(edit.change.new_end, "2026-11-27T10:15:00-05:00");
  assert.match(readCalendarChange({ action: "move", title: "Standup", start: "2026-11-27T09:00:00-05:00", new_end: "2026-11-27T10:00:00-05:00" }).error, /new_start is a time/);
  assert.match(readCalendarChange({ action: "edit", title: "Standup", start: "2026-11-27T09:00:00-05:00", new_end: "2026-11-27T10:00:00-05:00" }).error, /new_start is a time/);
});

test("the change answer's kept end is told back, so the person hears the new time whole", async () => {
  const store = { calendar: { change: async () => ({ ok: true, calendar: "nora@example.com", new_end: "2026-11-27T10:45:00-05:00" }) } };
  const answer = await toolCalendarEvent(store, { action: "move", title: "Standup", start: "2026-11-27T09:00:00-05:00", new_start: "2026-11-27T10:00:00-05:00" });
  assert.match(answer.content[0].text, /It keeps its length: Friday, November 27, 10 to 10:45 am/);
});

test("a held move with no new end holds the end the control plane found, so the yes covers the whole new time", async () => {
  const store = createMemoryStore();
  const checks = [];
  store.calendar = { check: async (change) => (checks.push(change), { ok: true, calendar: "nora@example.com", guests: ["Sam"], new_end: "2026-11-27T10:45:00-05:00" }) };
  store.actor = { userId: "u1", clientId: "claude", client: "Claude" };
  const session = { workspaceId: "w1", actorUserId: "u1", actorClientId: "claude_ai", scope: "private", scopes: [], egress: {} };
  const supplied = { action: "move", title: "Standup", start: "2026-11-27T09:00:00-05:00", new_start: "2026-11-27T10:00:00-05:00" };
  const held = await calendarGate(supplied, { store, session, target: { workspaceId: "w1" } });
  assert.equal(held.held, true);
  assert.equal(checks[0].new_end, undefined, "the check asks for the event's own length");
  const listed = await store.list({ prefix: ".context/approvals/" });
  const keys = (listed.objects ?? []).map((entry) => entry.key);
  assert.equal(keys.length, 1);
  const record = JSON.parse(await (await store.get(keys[0])).text());
  assert.equal(record.args.new_end, "2026-11-27T10:45:00-05:00");
  assert.equal(record.args.notify_guests, true);
  assert.match(record.detail, /To Friday, November 27, 10 to 10:45 am/);
  // A check that cannot keep the length (a whole-day event moved to a time) is refused, and nothing is held.
  store.calendar.check = async () => ({ ok: true, calendar: "nora@example.com", guests: [] });
  const refused = await calendarGate({ ...supplied, title: "Offsite" }, { store, session, target: { workspaceId: "w1" } });
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /new_end, or duration_minutes/);
});

test("the time helpers: minutes in the start's offset, a whole day's next day, the event's own length kept", () => {
  assert.equal(addMinutes("2026-11-27T12:00-05:00", 60), "2026-11-27T13:00:00-05:00");
  assert.equal(addMinutes("2026-11-27", 60), null);
  assert.deepEqual(resolveEnd("2026-11-27", undefined, undefined, { defaulted: true }), { end: "2026-11-28", filled: true });
  assert.deepEqual(resolveEnd("2026-11-27T12:00:00Z", undefined, undefined, { defaulted: false }), { end: undefined, filled: false });
  assert.equal(keptEnd("2026-11-27T12:00:00-05:00", "2026-11-27T12:45:00-05:00", "2026-11-28T09:00:00-08:00"), "2026-11-28T09:45:00-08:00");
  assert.equal(keptEnd("2026-11-27", "2026-11-29", "2026-12-01"), "2026-12-03");
  assert.equal(keptEnd("2026-11-27", "2026-11-28", "2026-12-01T10:00:00Z"), null);
  assert.equal(keptEnd("2026-11-27T12:00:00Z", "2026-11-27T12:00:00Z", "2026-12-01T10:00:00Z"), null);
});
