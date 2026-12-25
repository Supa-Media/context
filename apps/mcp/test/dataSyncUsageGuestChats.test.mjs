/**
 * Group-chat guests who start their own chat, the gateway's half (`src/data/sync/usageGuestChats.js`, @supa SUPA-348).
 * The counting is the control plane's (`apps/convex/__tests__/guestOwnChats.test.ts`).
 *
 * Sabotage record (temporary local edits, reverted): asking whether or not the sheet is there fails "with no
 * guest-chats.csv ..."; writing a count as answered fails "a small count is hidden here too";
 * saying "the next run reads the rest" of a cut guest count fails "a cut guest count fails the run in its own words".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { arm, dataObject, NOW, skip } from "./dataSyncWorld.mjs";
import { createUsageExportMethods } from "../src/controlPlane/usageExport.js";
import { cutSaid, guestChatRows } from "../src/data/sync/usageGuestChats.js";
import { DAY, EXPORT, USAGE_RULES, usageWorld } from "./dataSyncUsageWorld.mjs";

const WEEKS = [
  { week: "2026-11-16", guests: 9, ownChat: 5, final: false },
  { week: "2026-11-23", guests: null, ownChat: null, final: false },
];

test("a small count is hidden here too, whatever the control plane answered, and nothing else it says is written", () => {
  assert.deepEqual(guestChatRows([{ week: "2026-11-16", guests: 12, ownChat: 3, final: true, phone: "+12125552000" }]), [{ week: "2026-11-16", guests: "12", own_chat: "<5", final: "1" }]);
  for (const count of [0, 4, null, undefined, "7", 5.5, Number.NaN]) assert.equal(guestChatRows([{ week: "2026-11-16", guests: count }])[0].guests, "<5", String(count));
  for (const week of ["2026-11-17", "next week", "2026-99-99", 7, undefined]) assert.deepEqual(guestChatRows([{ week, guests: 9, ownChat: 9 }]), [], String(week));
  assert.deepEqual(guestChatRows(undefined), []);
});

test("the run writes a row a week, settles it later, and keeps the weeks no longer answered", { skip }, async () => {
  const exported = { ...structuredClone(EXPORT), guestChats: structuredClone(WEEKS) };
  const w = await usageWorld({ exported });
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "ok");
  assert.equal(w.guestReads[0], true);
  const rows = async () => (await w.usage.sheet("guestChats")).rows.map((row) => [row.week, row.guests, row.own_chat, row.final]);
  assert.deepEqual(await rows(), [["2026-11-16", "9", "5", "0"], ["2026-11-23", "<5", "<5", "0"]]);
  exported.guestChats = [{ week: "2026-11-23", guests: 6, ownChat: 5, final: true }];
  w.clock.now = NOW + DAY;
  await dataObject(w, "pAlice").instance.alarm();
  assert.deepEqual(await rows(), [["2026-11-16", "9", "5", "0"], ["2026-11-23", "6", "5", "1"]]);
});

test("a cut guest count fails the run in its own words, and only the other lists are said to be read on", { skip }, async () => {
  const w = await usageWorld({ exported: { ...structuredClone(EXPORT), guestChats: structuredClone(WEEKS), cut: true, guestChatsCut: true, listsCut: false } });
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "failed");
  assert.match(armed.body.last.said, /guest-chats\.csv is incomplete/);
  assert.doesNotMatch(armed.body.last.said, /reads the rest/);
  assert.match(cutSaid({ cut: true, guestChatsCut: true, listsCut: true }), /reads the rest\..*guest-chats\.csv is incomplete/);
  for (const others of [{ cut: true }, { cut: true, guestChatsCut: false, listsCut: true }]) assert.doesNotMatch(cutSaid(others), /guest-chats/);
});

test("with no guest-chats.csv the count is never asked for: its off switch", { skip }, async () => {
  const w = await usageWorld({ exported: { ...EXPORT, guestChats: WEEKS }, without: ["guestChats"] });
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "partial");
  assert.deepEqual(w.guestReads, [false]);
  assert.match(armed.body.last.said, /guest-chats\.csv is missing/);
});

test("a guest-chats.csv others can open stops the run before anything is read", { skip }, async () => {
  const rules = { ...USAGE_RULES, etag: "m.open", notes: [...USAGE_RULES.notes, { path: "data/usage/guest-chats.csv", visibility: "team" }] };
  const w = await usageWorld({ rules });
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last?.outcome, "stopped", JSON.stringify(armed.body));
  assert.match(armed.body.last.said, /guest-chats\.csv can be opened by more than/);
  assert.deepEqual(w.guestReads, []);
});

test("the gateway asks the control plane only when the run does", async () => {
  const bodies = [];
  const { usageExport } = createUsageExportMethods({ post: async (path, body) => bodies.push([path, body]) });
  await usageExport(1, 2, undefined, true);
  await usageExport(1, 2, undefined, false);
  assert.deepEqual(bodies, [["/gateway/usage/export", { since: 1, bugsSince: 2, guestChats: true }], ["/gateway/usage/export", { since: 1, bugsSince: 2 }]]);
});
