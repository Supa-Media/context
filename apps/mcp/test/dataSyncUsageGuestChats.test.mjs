/**
 * Group-chat guests who start their own chat, the gateway's half (`src/data/sync/usageGuestChats.js`, @supa SUPA-348).
 * The counting is the control plane's (`apps/convex/__tests__/guestOwnChats.test.ts`).
 *
 * Sabotage record (temporary local edits, reverted): asking whether or not the sheet is there fails "with no
 * guest-chats.csv ..."; writing a count as answered fails "a small count is hidden here too";
 * saying "the next run reads the rest" of a cut guest count, or failing the run for it, fails "a cut guest count alone leaves the run partial";
 * `own_chat` kept in the weekly sheet's columns fails "the weekly sheet stops writing own_chat ...".
 * In `dueStretch`: due from day 27, or until day 31, fails "a total is due on day 28 and 29 ..."; no look at the rows
 * written fails "a written total is never written again"; no look at a week's own count fails "a week that shows ...";
 * an empty one let through, or a missing week, fails "a weekly sheet that can't be checked ...".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { arm, dataObject, NOW, skip } from "./dataSyncWorld.mjs";
import { createUsageExportMethods } from "../src/controlPlane/usageExport.js";
import { cutSaid, dueStretch, FIRST_STRETCH, guestChatRows, guestStretchRows, LAST_WEEKLY_OWN_CHAT } from "../src/data/sync/usageGuestChats.js";
import { USAGE_SHEETS } from "../src/data/sync/runUsage.js";
import { DAY, EXPORT, USAGE_RULES, usageWorld } from "./dataSyncUsageWorld.mjs";

const WEEKS = [
  { week: "2026-11-16", guests: 9, ownChat: 5, final: false },
  { week: "2026-11-23", guests: null, ownChat: null, final: false },
];

test("a small count is hidden here too, whatever the control plane answered, and nothing else it says is written", () => {
  assert.deepEqual(guestChatRows([{ week: "2026-11-16", guests: 12, ownChat: 3, final: true, phone: "+12125552000" }]), [{ week: "2026-11-16", guests: "12", final: "1" }]);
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
  const rows = async () => (await w.usage.sheet("guestChats")).rows.map((row) => [row.week, row.guests, row.final]);
  assert.deepEqual(await rows(), [["2026-11-16", "9", "0"], ["2026-11-23", "<5", "0"]]);
  exported.guestChats = [{ week: "2026-11-23", guests: 6, ownChat: 5, final: true }];
  w.clock.now = NOW + DAY;
  await dataObject(w, "pAlice").instance.alarm();
  assert.deepEqual(await rows(), [["2026-11-16", "9", "0"], ["2026-11-23", "6", "1"]]);
});

test("a cut guest count alone leaves the run partial and the sheet as it was, in its own words", { skip }, async () => {
  const exported = { ...structuredClone(EXPORT), guestChats: structuredClone(WEEKS) };
  const w = await usageWorld({ exported });
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "ok");
  const before = (await w.usage.sheet("guestChats")).rows;
  assert.equal(before.length, 2);
  // A count cut by the chat or row limit answers no week, and the rows written before stay exactly as they were.
  Object.assign(exported, { guestChats: [], cut: true, guestChatsCut: true, listsCut: false });
  w.clock.now = NOW + DAY;
  await dataObject(w, "pAlice").instance.alarm();
  assert.equal(w.guestReads.length, 2);
  const { last } = (await arm(w, w.alice, "data/usage/about.md")).body;
  assert.equal(last.outcome, "partial");
  assert.match(last.said, /weeks in guest-chats\.csv weren't updated/);
  assert.doesNotMatch(last.said, /reads the rest/);
  assert.deepEqual((await w.usage.sheet("guestChats")).rows, before);
  assert.match(cutSaid({ cut: true, guestChatsCut: true, listsCut: true }), /reads the rest\..*guest-chats\.csv weren't updated/);
  for (const others of [{ cut: true }, { cut: true, guestChatsCut: false, listsCut: true }]) assert.doesNotMatch(cutSaid(others), /guest-chats/);
});

test("a cut of the other lists, or one an older control plane reports, still fails the run", { skip }, async () => {
  for (const cut of [{ cut: true, guestChatsCut: true, listsCut: true }, { cut: true, guestChatsCut: true }]) {
    const w = await usageWorld({ exported: { ...structuredClone(EXPORT), guestChats: [], ...cut } });
    const armed = await arm(w, w.alice, "data/usage/about.md");
    assert.equal(armed.body.last.outcome, "failed", JSON.stringify(cut));
  }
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
  await usageExport(1, 2, undefined, true, "2026-11-30");
  assert.deepEqual(bodies.map(([path]) => path), Array(3).fill("/gateway/usage/export"));
  assert.deepEqual(bodies.map(([, body]) => body), [{ since: 1, bugsSince: 2, guestChats: true }, { since: 1, bugsSince: 2 }, { since: 1, bugsSince: 2, guestChats: true, guestStretch: "2026-11-30" }]);
});

// The total over three weeks (`guest-chats-3-weeks.csv`).

const START = Date.parse(`${FIRST_STRETCH}T00:00:00Z`);
const HOUR = 3_600_000;
const text = (ms) => new Date(ms).toISOString().slice(0, 10);
/** The weekly sheet's rows for the three weeks from `start`, with these `own_chat` cells. */
const weekly = (own = ["<5", "<5", "<5"], start = START) => own.map((own_chat, i) => ({ week: text(start + i * 7 * DAY), guests: "9", own_chat, final: "1" }));
const due = (days, over = {}) => dueStretch({ now: START + days * DAY, weekly: weekly(), written: [], ...over });
const LATER = START + 42 * DAY;

test("a total is due on day 28 and 29 after its Monday, on dates 21 days apart, and one missed is never made up", () => {
  assert.equal(new Date(START).getUTCDay(), 1);
  const all = Array.from({ length: 60 }, (_, i) => ({ week: text(START + (i - 10) * 7 * DAY), own_chat: "<5" }));
  const asked = new Map();
  for (let hour = -60 * 24; hour < 200 * 24; hour += 1) {
    const start = due(hour / 24, { weekly: all });
    if (start !== null) asked.set(start, [...(asked.get(start) ?? []), hour]);
  }
  assert.deepEqual([...asked.keys()], Array.from({ length: 9 }, (_, i) => text(START + i * 21 * DAY)));
  [...asked.values()].forEach((hours, i) => {
    const first = (i * 21 + 28) * 24;
    assert.deepEqual(hours, Array.from({ length: 48 }, (_, h) => first + h));
  });
});

test("a written total is never written again, and a sheet made again, empty, keeps to the same dates", () => {
  assert.equal(due(28.5, { written: [{ start: FIRST_STRETCH, own_chat: "<5" }] }), null);
  assert.equal(due(28.5, { written: [{ start: "2026-11-09", own_chat: "7" }] }), FIRST_STRETCH);
  for (const days of [30, 35, 42, 48.9]) assert.equal(due(days), null, String(days));
});

test("a week that shows its own count of 5 or more stops the total, whichever week it is and whenever it was written", () => {
  for (const own of [["5", "<5", "<5"], ["<5", "12", "<5"], ["<5", "<5", "5"], ["<5", "0", "<5"], ["?", "<5", "<5"]]) assert.equal(due(28, { weekly: weekly(own) }), null, own.join());
  const rows = [...weekly(), { week: FIRST_STRETCH, own_chat: "6" }];
  assert.equal(due(28, { weekly: rows }), null, "a second row for the same week");
  assert.equal(due(42 + 28, { weekly: weekly(["", "7", ""], LATER) }), null);
});

test("a weekly sheet that can't be checked stops the total: gone, a week short, or a week whose count was wiped", () => {
  assert.equal(due(28), FIRST_STRETCH);
  for (const rows of [null, undefined, [], weekly().slice(1), weekly().slice(0, 2)]) assert.equal(due(28, { weekly: rows }), null);
  assert.equal(due(28, { written: null }), null);
  for (const own of [["", "<5", "<5"], ["<5", "<5", undefined]]) assert.equal(due(28, { weekly: weekly(own) }), null);
  // Weeks from after the weekly sheet stopped writing it are empty, and that hides nothing.
  assert.ok(text(LATER) > LAST_WEEKLY_OWN_CHAT);
  assert.equal(due(42 + 28, { weekly: weekly(["", undefined, ""], LATER) }), text(LATER));
});

test("the total's row is a date and a count, hidden under 5 here too, and only for the Monday asked for", () => {
  const row = (ownChat, start = FIRST_STRETCH) => guestStretchRows({ start, ownChat, guests: 40, phone: "+12125552000" }, FIRST_STRETCH);
  assert.deepEqual(row(5), [{ start: FIRST_STRETCH, own_chat: "5" }]);
  for (const count of [0, 3, 4, null, undefined, "7", 5.5]) assert.deepEqual(row(count), [{ start: FIRST_STRETCH, own_chat: "<5" }], String(count));
  assert.deepEqual(row(9, "2026-12-07"), []);
  assert.deepEqual(guestStretchRows({ start: FIRST_STRETCH, ownChat: 9 }, null), []);
  assert.deepEqual(guestStretchRows(undefined, FIRST_STRETCH), []);
});

/** A world on day 28, its weekly sheet holding `rows` as an earlier version wrote them. */
async function stretchWorld({ rows = weekly(), answer = { guestStretch: { start: FIRST_STRETCH, ownChat: 14 } }, ...options } = {}) {
  const exported = { ...structuredClone(EXPORT), guestChats: [{ week: "2026-12-14", guests: 11, ownChat: 8, final: true }, { week: "2026-12-28", guests: 6, ownChat: 6, final: false }], ...answer };
  const w = await usageWorld({ exported, ...options });
  w.exported = exported;
  w.clock.now = START + 28 * DAY + HOUR;
  if (rows !== null && !options.without?.includes("guestChats")) await w.alice.bucket.put(`files/${w.usage.ids.guestChats}.csv`, ["week,guests,own_chat,final", ...rows.map((row) => [row.week, row.guests, row.own_chat, row.final].join())].join("\n") + "\n");
  w.totals = async () => (await w.usage.sheet("guestStretch")).rows.map((row) => ({ ...row }));
  w.weeks = async () => (await w.usage.sheet("guestChats")).rows.map((row) => [row.week, row.guests, row.own_chat ?? ""]);
  return w;
}

test("the weekly sheet stops writing own_chat: what it says stays, a new week has none, and guests goes on", { skip }, async () => {
  assert.deepEqual(USAGE_SHEETS.guestChats.columns.map((column) => column.name), ["week", "guests", "final"]);
  for (const without of [[], ["guestStretch"]]) {
    const w = await stretchWorld({ rows: weekly(["5", "<5", "<5"]), without });
    // A sheet not made yet makes the run partial (`runUsage.js`).
    assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, without.length === 0 ? "ok" : "partial");
    assert.deepEqual(await w.weeks(), [["2026-11-30", "9", "5"], ["2026-12-07", "9", "<5"], ["2026-12-14", "11", "<5"], ["2026-12-28", "6", ""]]);
  }
});

test("the run writes a total once, and no later answer changes it", { skip }, async () => {
  const w = await stretchWorld();
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "ok", JSON.stringify(armed.body));
  assert.deepEqual(w.stretchReads, [FIRST_STRETCH]);
  assert.deepEqual(await w.totals(), [{ start: FIRST_STRETCH, own_chat: "14" }]);
  w.exported.guestStretch = { start: FIRST_STRETCH, ownChat: 20 };
  w.clock.now += HOUR;
  await dataObject(w, "pAlice").instance.alarm();
  assert.deepEqual(w.stretchReads, [FIRST_STRETCH, undefined]);
  assert.deepEqual(await w.totals(), [{ start: FIRST_STRETCH, own_chat: "14" }]);
});

test("beside a week that shows 5 or more no total is asked for or written, and the run doesn't say why", { skip }, async () => {
  const w = await stretchWorld({ rows: weekly(["<5", "5", "<5"]) });
  const { last } = (await arm(w, w.alice, "data/usage/about.md")).body;
  assert.equal(last.outcome, "ok");
  assert.doesNotMatch(last.said ?? "", /3-weeks/);
  assert.deepEqual([w.stretchReads, await w.totals()], [[undefined], []]);
});

test("without either sheet no total is asked for, and guests is counted as before", { skip }, async () => {
  for (const [without, counted] of [["guestStretch", true], ["guestChats", false]]) {
    const w = await stretchWorld({ without: [without] });
    assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "partial", without);
    assert.deepEqual([w.guestReads, w.stretchReads], [[counted], [undefined]], without);
  }
});

test("a guest-chats.csv that can't be read stops the run before a total is asked for", { skip }, async () => {
  const w = await stretchWorld();
  const { bucket } = w.alice;
  const get = bucket.get.bind(bucket);
  bucket.get = async (key, ...rest) => {
    if (key === `files/${w.usage.ids.guestChats}.csv`) throw new Error("storage is down");
    return await get(key, ...rest);
  };
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "failed");
  assert.deepEqual([w.stretchReads, await w.totals()], [[], []]);
});

test("a total cut short is not written, and the run says so as a partial run", { skip }, async () => {
  const w = await stretchWorld({ answer: { guestStretchCut: true } });
  const { last } = (await arm(w, w.alice, "data/usage/about.md")).body;
  assert.equal(last.outcome, "partial");
  assert.match(last.said, /guest-chats-3-weeks.csv has no new row/);
  assert.deepEqual(await w.totals(), []);
});

test("a guest-chats-3-weeks.csv others can open stops the run before anything is read, made or not", { skip }, async () => {
  const rules = { ...USAGE_RULES, etag: "m.open", notes: [...USAGE_RULES.notes, { path: "data/usage/guest-chats-3-weeks.csv", visibility: "team" }] };
  for (const without of [[], ["guestStretch"]]) {
    const w = await stretchWorld({ rules, without });
    const { last } = (await arm(w, w.alice, "data/usage/about.md")).body;
    assert.equal(last.outcome, "stopped");
    assert.match(last.said, /guest-chats-3-weeks.csv can be opened by more than/);
    assert.deepEqual([w.reads, w.guestReads, w.stretchReads], [[], [], []]);
  }
});

test("a folder others can open stops the run before anything is read", { skip }, async () => {
  const rules = { ...USAGE_RULES, etag: "m.folder", folders: USAGE_RULES.folders.map((rule) => (rule.prefix === "data/usage" ? { ...rule, visibility: "team" } : rule)) };
  assert.notDeepEqual(rules.folders, USAGE_RULES.folders);
  const w = await stretchWorld({ rules });
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "stopped");
  assert.deepEqual([w.reads, w.stretchReads], [[], []]);
});
