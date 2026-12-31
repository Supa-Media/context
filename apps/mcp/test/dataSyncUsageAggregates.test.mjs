/**
 * Team-readable usage aggregates in `data/usage-counts/` (`src/data/sync/usageCounts.js`). Every person here is made up.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { arm, dataObject, NOW, skip, status } from "./dataSyncWorld.mjs";
import { parseSheet } from "../src/sheets/csv.js";
import {
  activeCountRows,
  dailyCountRows,
  guestConversionRows,
  cohortCountRows,
  hiddenSignupDays,
  NO_REF,
  NAMED_REFS,
  returningCountRows,
  signupRefRows,
  signupSourceRows,
  signupSuppression,
} from "../src/data/sync/usageCounts.js";
import { FIRST_STRETCH } from "../src/data/sync/usageGuestChats.js";
import { mondayOf } from "../src/data/sync/usageCohorts.js";
import { REF_TOKEN, SIGNUP_CHANNELS } from "../src/data/sync/runUsage.js";
import { DAY, EXPORT, USAGE_RULES, usageWorld } from "./dataSyncUsageWorld.mjs";

const day = (back) => new Date(NOW - back * DAY).toISOString().slice(0, 10);
const row = (person, back, more = {}) => ({ person, day: day(back), active: "1", staff: "0", ...more });
const AT = "2026-11-25T12:30:00Z";
const isRef = (ref) => REF_TOKEN.test(ref);

test("daily totals count sign-ups and active people per day, last 30 days, small sign-up counts hidden", () => {
  const signups = [row("a", 1), row("b", 1, { staff: "" }), row("s", 1, { staff: "1" }), row("old", 30)];
  const rows = dailyCountRows(signups, [row("a", 1), row("a", 0), row("s", 1, { staff: "1" }), row("c", 1, { active: "0" })], NOW);
  assert.equal(rows.length, 30);
  assert.deepEqual(rows.at(-2), { day: day(1), read_at: rows[0].read_at, sign_ups: "<5", sign_ups_non_staff: "<5", active: "2", active_non_staff: "1" });
  assert.deepEqual([rows.at(-1).sign_ups, rows.at(-1).active], ["<5", "1"]);
});

test("daily sign-ups cannot be differenced against grouped sheets: hidden-group days are blank, small counts read <5", () => {
  const signups = [
    ...Array.from({ length: 6 }, (_, i) => row(`shown${i}`, 2, { ref: "reddit" })),
    ...Array.from({ length: 2 }, (_, i) => row(`hidden${i}`, 2, { ref: "reddit-community" })),
    row("hidden3", 3, { ref: "reddit-community" }),
    ...Array.from({ length: 6 }, (_, i) => row(`other${i}`, 4, { ref: "x-post" })),
    ...Array.from({ length: 2 }, (_, i) => row(`small${i}`, 5, { ref: "x-post" })),
  ];
  const hiddenDays = hiddenSignupDays(signups, { now: NOW, channels: SIGNUP_CHANNELS, isRef, sheets: new Set(["refs"]) });
  assert.ok(hiddenDays.has(day(2)), "day with shown and hidden refs is suppressed");
  assert.ok(hiddenDays.has(day(3)), "day with only the hidden ref is suppressed");
  assert.equal(hiddenDays.has(day(4)), false);
  assert.equal(hiddenDays.has(day(5)), false);
  const byDay = Object.fromEntries(dailyCountRows(signups, [], NOW, { hiddenDays }).map((r) => [r.day, r]));
  assert.deepEqual([byDay[day(2)].sign_ups, byDay[day(2)].sign_ups_non_staff], ["", ""]);
  assert.deepEqual([byDay[day(3)].sign_ups, byDay[day(4)].sign_ups, byDay[day(5)].sign_ups], ["", "6", "<5"]);
  // Without a published grouped sheet there is nothing to subtract from: only the <5 mask applies.
  const alone = Object.fromEntries(dailyCountRows(signups, [], NOW, {
    hiddenDays: hiddenSignupDays(signups, { now: NOW, channels: SIGNUP_CHANNELS, isRef, sheets: new Set() }),
  }).map((r) => [r.day, r]));
  assert.deepEqual([alone[day(2)].sign_ups, alone[day(3)].sign_ups, alone[day(4)].sign_ups], ["8", "<5", "6"]);
});

test("daily sign-ups hide a group hidden only in the non-staff or cohort column", () => {
  const nonStaffHidden = [
    ...Array.from({ length: 6 }, (_, i) => row(`staff${i}`, 1, { ref: "reddit", staff: i === 0 ? "0" : "1" })),
  ];
  const nsDays = hiddenSignupDays(nonStaffHidden, { now: NOW, channels: SIGNUP_CHANNELS, isRef, sheets: new Set(["refs"]) });
  assert.ok(nsDays.has(day(1)), "a ref whose non-staff count is under 5 hides its non-staff signer's day");

  // A mature week with 5 tex sign-ups is shown; a 1-person search cohort is hidden.
  const mature = day(40);
  const cohorts = [
    ...Array.from({ length: 5 }, (_, i) => ({ person: `c${i}`, day: mature, channel: "tex", staff: "0" })),
    { person: "tiny", day: day(41), channel: "search", staff: "0" },
  ];
  const cohortDays = hiddenSignupDays(cohorts, { now: NOW, channels: SIGNUP_CHANNELS, isRef, sheets: new Set(["cohorts"]) });
  assert.equal(cohortDays.has(mature), false);
  assert.ok(cohortDays.has(day(41)), "a cohort group under 5 hides that sign-up's day");

  // A young week (its signed_up cell is still empty in cohorts.csv) is hidden even with 5 people.
  const young = Array.from({ length: 5 }, (_, i) => ({ person: `y${i}`, day: day(1), channel: "tex", staff: "0" }));
  const youngDays = hiddenSignupDays(young, { now: NOW, channels: SIGNUP_CHANNELS, isRef, sheets: new Set(["cohorts"]) });
  assert.ok(youngDays.has(day(1)), "a young cohort week is hidden while signed_up is empty");
});

test("blank staff counts only in the everyone total, never in a non-staff total", () => {
  const activity = [
    ...Array.from({ length: 5 }, (_, i) => row(`n${i}`, 0)),
    row("blank", 0, { staff: "" }),
    row("staff", 0, { staff: "1" }),
  ];
  const active = activeCountRows(activity, NOW).find((r) => r.day === day(0));
  assert.deepEqual([active.active, active.active_non_staff], ["7", "5"]);
  const returning = returningCountRows(activity.map((r) => ({ ...r, returning: "1" })), NOW).find((r) => r.day === day(0));
  assert.deepEqual([returning.returning, returning.returning_non_staff], ["7", "5"]);
});

test("sign-ups by ref: reddit tags and every other ref, staff apart, small groups and blank tokens hidden", () => {
  const signups = [
    ...["r1", "r2", "r3", "r4", "r5"].map((p) => row(p, 2, { ref: "reddit" })),
    ...["c1", "c2"].map((p) => row(p, 2, { ref: "reddit-community" })),
    row("c3", 2, { ref: "reddit-community", staff: "1" }),
    ...["x1", "x2", "x3", "x4", "x5"].map((p) => row(p, 3, { ref: "x-post" })),
    row("x6", 3, { ref: "x-post", staff: "1" }),
    ...["n1", "n2", "n3"].map((p) => row(p, 4, { ref: "" })),
    row("b1", 4, { ref: "Bad Ref!" }),
    row("b2", 4, { ref: "Bad Ref!" }),
  ];
  const rows = signupRefRows(signups, NOW, { isRef });
  const byRef = Object.fromEntries(rows.map((r) => [r.ref, r]));
  assert.deepEqual(Object.keys(byRef).sort(), [NO_REF, "reddit", "reddit-community", "x-post"].sort());
  assert.deepEqual([byRef.reddit.sign_ups, byRef.reddit.sign_ups_non_staff], ["5", "5"]);
  assert.deepEqual([byRef["reddit-community"].sign_ups, byRef["reddit-community"].sign_ups_non_staff], ["<5", "<5"]);
  assert.deepEqual([byRef["x-post"].sign_ups, byRef["x-post"].sign_ups_non_staff], ["6", "5"]);
  assert.deepEqual([byRef[NO_REF].sign_ups, byRef[NO_REF].sign_ups_non_staff], ["5", "5"]);
  assert.equal(rows.some((r) => r.ref === "total" || r.ref === ""), false);
  for (const r of rows) assert.equal(r.read_at, AT);
  const empty = signupRefRows([], NOW, { isRef });
  assert.deepEqual(empty.map((r) => [r.ref, r.sign_ups, r.sign_ups_non_staff, r.read_at]), [
    ["reddit", "<5", "<5", AT],
    ["reddit-community", "<5", "<5", AT],
  ]);
});

test("sign-up sources by product and channel, blanks read unknown, small groups hidden", () => {
  const signups = [
    ...["t1", "t2", "t3", "t4", "t5"].map((p) => row(p, 2, { channel: "tex" })),
    ...["a1", "a2", "a3", "a4"].map((p) => row(p, 2, { channel: "ai" })),
    row("a5", 2, { channel: "ai", staff: "1" }),
    row("s1", 2, { channel: "search" }),
    ...["u1", "u2", "u3"].map((p) => row(p, 3, { channel: "" })),
    ...["v1", "v2", "v3"].map((p) => row(p, 3, { channel: "myspace" })),
  ];
  const rows = signupSourceRows(signups, NOW, SIGNUP_CHANNELS);
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.deepEqual(Object.keys(byId).sort(), ["context:ai", "context:search", "context:unknown", "tex:tex"]);
  assert.deepEqual([byId["tex:tex"].product, byId["tex:tex"].channel, byId["tex:tex"].sign_ups, byId["tex:tex"].sign_ups_non_staff], ["tex", "tex", "5", "5"]);
  assert.deepEqual([byId["context:ai"].product, byId["context:ai"].channel, byId["context:ai"].sign_ups, byId["context:ai"].sign_ups_non_staff], ["context", "ai", "5", "<5"]);
  assert.deepEqual([byId["context:search"].sign_ups, byId["context:unknown"].sign_ups, byId["context:unknown"].sign_ups_non_staff], ["<5", "6", "6"]);
  assert.equal(rows.some((r) => r.channel === "total"), false);
  for (const r of rows) assert.equal(r.read_at, AT);
});

test("returning users count distinct people returning over each 7-day window, staff apart, under 5 hidden", () => {
  const activity = [
    row("a", 0, { returning: "1" }),
    row("b", 1, { returning: "1" }),
    row("c", 2, { returning: "1" }),
    row("d", 3, { returning: "1" }),
    row("e", 4, { returning: "1" }),
    row("f", 6, { returning: "1" }),
    row("s", 0, { returning: "1", staff: "1" }),
    row("old", 7, { returning: "1" }),
    row("caller", 0, { active: "0", returning: "0" }),
    row("future", -1, { returning: "1" }),
  ];
  const rows = returningCountRows(activity, NOW);
  assert.deepEqual(rows.find((r) => r.day === day(0)), { day: day(0), read_at: AT, returning: "7", returning_non_staff: "6" });
  assert.deepEqual(rows.find((r) => r.day === day(7)), { day: day(7), read_at: AT, returning: "<5", returning_non_staff: "<5" });
  assert.equal(rows.some((r) => r.day === day(-1)), false);
  assert.deepEqual(returningCountRows([row("only", 0, { returning: "1" })], NOW), [{ day: day(0), read_at: AT, returning: "<5", returning_non_staff: "<5" }]);
  const held = [{ day: day(10), read_at: "2026-11-20T00:00:00Z", returning: "5", returning_non_staff: "5" }];
  assert.deepEqual(returningCountRows([row("only", 0, { returning: "1" })], NOW, held).find((r) => r.day === day(10)), {
    day: day(10), read_at: AT, returning: "<5", returning_non_staff: "<5",
  });
});

test("team cohorts reuse the cohort counts with read_at, small groups hidden", () => {
  const monday = Date.parse("2026-11-02T00:00:00Z");
  const at = (n) => new Date(monday + n * DAY).toISOString().slice(0, 10);
  const now = monday + 60 * DAY;
  const signups = Array.from({ length: 6 }, (_, i) => ({ person: `a${i}`, day: at(2), channel: "tex", day1_active: "1", ref: "", staff: "0" }));
  const activity = [
    { person: "other", day: at(-30), wrote: "1", called: "0", active: "1" },
    ...Array.from({ length: 5 }, (_, i) => ({ person: `a${i}`, day: at(2 + 9), active: "1" })),
  ];
  const [cohort] = cohortCountRows({ signups, activity, now, channels: SIGNUP_CHANNELS });
  assert.deepEqual(cohort, {
    id: `${at(0)}:tex:tex`,
    week: at(0),
    product: "tex",
    channel: "tex",
    signed_up: "6",
    day1_active: "6",
    week2_active: "5",
    week2_percent: "83",
    week4_active: "<5",
    week4_percent: "",
    read_at: new Date(now).toISOString().replace(/\.\d{3}Z$/, "Z"),
  });
  const [few] = cohortCountRows({ signups: signups.slice(0, 4), activity, now, channels: SIGNUP_CHANNELS });
  assert.deepEqual([few.signed_up, few.day1_active, few.week2_active], ["<5", "<5", "<5"]);
});

test("guest conversions carry read_at and hide counts under 5", () => {
  assert.deepEqual(guestConversionRows([{ start: "2026-11-30", own_chat: "14", guests: 30 }], NOW), [{ start: "2026-11-30", read_at: AT, own_chat: "14" }]);
  for (const value of [0, 4, 4.5, null, undefined, "<5", Number.NaN]) {
    assert.equal(guestConversionRows([{ start: "2026-11-30", own_chat: value }], NOW)[0].own_chat, "<5", String(value));
  }
  assert.equal(guestConversionRows([{ start: "2026-11-30", own_chat: "7" }], NOW)[0].own_chat, "7");
  assert.deepEqual(guestConversionRows([{ start: "next week", own_chat: 9 }], NOW), []);
});

const COUNT_SHEETS = { active: "active.csv", daily: "daily.csv", refs: "signup-refs.csv", sources: "signup-sources.csv", cohorts: "cohorts.csv", returning: "returning.csv", guest: "guest-conversions.csv" };

async function aggregateWorld(exported = structuredClone(EXPORT), { rules = USAGE_RULES, sheets = COUNT_SHEETS } = {}) {
  const w = await usageWorld({ exported, rules });
  const rows = w.alice.object.store.rows;
  rows.put([{ id: "d-counts", path: "data/usage-counts", kind: "folder", at: 40 }]);
  w.countFiles = {};
  let n = 100;
  for (const [name, file] of Object.entries(sheets)) {
    const id = `01900000-0000-7000-8000-${String(++n).padStart(12, "0")}`;
    const key = `files/${id}.csv`;
    rows.put([{ id: `f-count-${name}`, path: `data/usage-counts/${file}`, kind: "file", at: 41 + n, storageKey: key, noteId: id, etag: `e-${name}` }]);
    await w.alice.bucket.put(key, "");
    w.countFiles[name] = key;
  }
  w.countSheet = async (name) => parseSheet((await (await w.alice.bucket.get(w.countFiles[name]))?.text()) ?? "");
  return w;
}

function aggregateExport() {
  const at = mondayOf(NOW) - 35 * DAY + 3_600_000;
  const people = Array.from({ length: 6 }, (_, i) => `uMade${i}`);
  return {
    ...structuredClone(EXPORT),
    activity: [...EXPORT.activity, { day: new Date(at).toISOString().slice(0, 10), person: "b".repeat(16), wrote: true, called: false }],
    signups: [
      ...people.map((userId, i) => ({ at, userId, channel: i === 0 ? "search" : "tex", ref: i === 0 ? "reddit" : i < 3 ? "reddit-community" : i < 5 ? "x-post" : "" })),
      { at: NOW - 3_600_000, userId: "uNew", channel: "direct", ref: "reddit" },
    ],
    texts: people.map((userId) => ({ at: at + 9 * DAY, userId, outcome: "answered" })),
  };
}

test("the hourly run writes every made team sheet with read_at and nobody's id", { skip }, async () => {
  const w = await aggregateWorld(aggregateExport());
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "ok");
  for (const name of ["active", "daily", "refs", "sources", "cohorts", "returning"]) {
    const sheet = await w.countSheet(name);
    assert.ok(sheet.columns.some((c) => c.name === "read_at"), `${name} has read_at`);
    assert.equal(sheet.columns.some((c) => c.name === "person"), false, `${name} has no person`);
    assert.ok(sheet.rows.length > 0, `${name} has rows`);
    for (const r of sheet.rows) assert.equal(r.read_at, AT, `${name} read_at`);
    const text = await (await w.alice.bucket.get(w.countFiles[name])).text();
    for (const made of (await w.usage.sheet("signups")).rows) assert.equal(text.includes(made.person), false);
  }
  const refs = Object.fromEntries((await w.countSheet("refs")).rows.map((r) => [r.ref, r]));
  assert.deepEqual([refs.reddit.sign_ups, refs["reddit-community"].sign_ups, refs["x-post"].sign_ups], ["<5", "<5", "<5"]);
  // Complementary suppression blanks the first non-named ref row; the hidden `<5` rows remain named.
  assert.deepEqual([refs[NO_REF].sign_ups, refs[NO_REF].sign_ups_non_staff], ["", ""]);
  const sources = Object.fromEntries((await w.countSheet("sources")).rows.map((r) => [r.id, r]));
  assert.deepEqual([sources["tex:tex"].sign_ups, sources["tex:tex"].sign_ups_non_staff], ["5", "5"]);
  assert.deepEqual([sources["context:direct"].sign_ups, sources["context:direct"].sign_ups_non_staff], ["", ""]);
  const oldWeek = new Date(mondayOf(NOW) - 35 * DAY).toISOString().slice(0, 10);
  const cohorts = (await w.countSheet("cohorts")).rows.filter((r) => r.week === oldWeek);
  const tex = cohorts.find((r) => r.id === `${oldWeek}:tex:tex`);
  const search = cohorts.find((r) => r.id === `${oldWeek}:context:search`);
  assert.deepEqual([tex.signed_up, tex.week2_active, tex.week2_percent], ["5", "5", "100"]);
  assert.deepEqual(
    [search.signed_up, search.day1_active, search.week2_active, search.week2_percent, search.week4_active, search.week4_percent],
    ["", "", "", "", "", ""],
  );
  const daily = await w.countSheet("daily");
  assert.equal(daily.rows.length, 30);
  // A grouped sign-up sheet is published, so no daily row shows a sign-up count.
  for (const r of daily.rows) assert.deepEqual([r.sign_ups, r.sign_ups_non_staff], ["", ""]);

  // An unchanged run keeps every row's read_at and writes no counts sheet again.
  const before = Object.fromEntries(["active", "daily", "refs", "sources", "cohorts", "returning"].map((name) => [name, w.alice.bucket.objects.get(w.countFiles[name]).etag]));
  const texts = Object.fromEntries(await Promise.all(["active", "daily", "refs", "sources", "cohorts", "returning"].map(async (name) => [name, await (await w.alice.bucket.get(w.countFiles[name])).text()])));
  w.clock.now = NOW + 3_600_000;
  await dataObject(w, "pAlice").instance.alarm();
  for (const [name, etag] of Object.entries(before)) {
    assert.equal(w.alice.bucket.objects.get(w.countFiles[name]).etag, etag, `${name} unchanged`);
    assert.equal(await (await w.alice.bucket.get(w.countFiles[name])).text(), texts[name], `${name} same text`);
  }
});

test("daily sign-up counts are blank on days a hidden grouped group signed up, so grouped sheets cannot be differenced", { skip }, async () => {
  const exported = {
    ...structuredClone(EXPORT),
    signups: [
      ...Array.from({ length: 6 }, (_, i) => ({ at: NOW - 2 * 3_600_000 - i * 1000, userId: `uShown${i}`, channel: "tex", ref: "reddit" })),
      ...Array.from({ length: 2 }, (_, i) => ({ at: NOW - 3_600_000 - i * 1000, userId: `uHidden${i}`, channel: "tex", ref: "reddit-community" })),
    ],
  };
  const w = await aggregateWorld(exported, { sheets: { daily: "daily.csv", refs: "signup-refs.csv" } });
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "ok");
  const daily = await w.countSheet("daily");
  const today = new Date(NOW).toISOString().slice(0, 10);
  const todayRow = daily.rows.find((r) => r.day === today);
  assert.deepEqual([todayRow.sign_ups, todayRow.sign_ups_non_staff], ["", ""]);
  const refs = Object.fromEntries((await w.countSheet("refs")).rows.map((r) => [r.ref, r]));
  assert.deepEqual([refs.reddit.sign_ups, refs["reddit-community"].sign_ups], ["6", "<5"]);
  assert.equal(daily.rows.length, 30);
});

test("team sheets are not written when they were not made, and a wider sheet is refused", { skip }, async () => {
  const w = await aggregateWorld(aggregateExport(), { sheets: { refs: "signup-refs.csv" } });
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "ok");
  assert.ok((await w.countSheet("refs")).rows.length > 0);

  const rules = { ...USAGE_RULES, etag: "m.private-count", notes: [...USAGE_RULES.notes, { path: "data/usage-counts/signup-refs.csv", visibility: "private" }] };
  const narrow = await aggregateWorld(aggregateExport(), { rules, sheets: { refs: "signup-refs.csv" } });
  const armed = await arm(narrow, narrow.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "failed");
  assert.match(armed.body.last.said, /signup-refs\.csv is not team-only/);
  assert.equal((await narrow.countSheet("refs")).rows.length, 0);
});

test("a destination row that is not a valid file row is reported, not silently treated as off", { skip }, async () => {
  const w = await aggregateWorld(aggregateExport(), { sheets: { refs: "signup-refs.csv" } });
  w.alice.object.store.rows.put([{
    id: "f-count-refs", path: "data/usage-counts/signup-refs.csv", kind: "file", at: 999,
    storageKey: "not-a-file-key.csv", noteId: "01900000-0000-7000-8000-000000000101", etag: "e-malformed",
  }]);
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "failed");
  assert.match(armed.body.last.said, /signup-refs\.csv is not a valid file sheet/);
  assert.equal((await w.countSheet("refs")).rows.length, 0);
});

test("the team guest-conversion sheet gets the three-week total with read_at", { skip }, async () => {
  const start = Date.parse(`${FIRST_STRETCH}T00:00:00Z`);
  const HOUR = 3_600_000;
  const text = (ms) => new Date(ms).toISOString().slice(0, 10);
  const weeklyRows = [0, 7, 14].map((d) => [text(start + d * DAY), "9", "<5", "1"].join(","));
  const exported = {
    ...structuredClone(EXPORT),
    guestChats: [{ week: "2026-12-14", guests: 11, ownChat: 8, final: true }, { week: "2026-12-28", guests: 6, ownChat: 6, final: false }],
    guestStretch: { start: FIRST_STRETCH, ownChat: 14 },
  };
  const w = await aggregateWorld(exported, { sheets: { guest: "guest-conversions.csv" } });
  w.clock.now = start + 28 * DAY + HOUR;
  await w.alice.bucket.put(`files/${w.usage.ids.guestChats}.csv`, ["week,guests,own_chat,final", ...weeklyRows].join("\n") + "\n");
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "ok");
  const rows = (await w.countSheet("guest")).rows;
  assert.deepEqual(rows, [{ start: FIRST_STRETCH, read_at: "2026-12-28T01:00:00Z", own_chat: "14" }]);
});

test("guest conversions are not written when guest-chats or guest-chats-3-weeks was refused", { skip }, async () => {
  const start = Date.parse(`${FIRST_STRETCH}T00:00:00Z`);
  const HOUR = 3_600_000;
  const text = (ms) => new Date(ms).toISOString().slice(0, 10);
  const weeklyRows = [0, 7, 14].map((d) => [text(start + d * DAY), "9", "<5", "1"].join(","));
  const exported = {
    ...structuredClone(EXPORT),
    guestChats: [{ week: "2026-12-14", guests: 11, ownChat: 8, final: true }, { week: "2026-12-28", guests: 6, ownChat: 6, final: false }],
    guestStretch: { start: FIRST_STRETCH, ownChat: 14 },
  };
  for (const corrupt of ["guestChats", "guestStretch"]) {
    const w = await aggregateWorld(exported, { sheets: { guest: "guest-conversions.csv" } });
    w.clock.now = start + 28 * DAY + HOUR;
    const header = corrupt === "guestChats" ? "week,guests,own_chat" : "week,guests,own_chat,final";
    const body = corrupt === "guestChats" ? weeklyRows.map((line) => line.split(",").slice(0, 3).join(",")) : weeklyRows;
    await w.alice.bucket.put(`files/${w.usage.ids.guestChats}.csv`, [header, ...body].join("\n") + "\n");
    await w.alice.bucket.put(`files/${w.usage.ids.guestStretch}.csv`, corrupt === "guestStretch" ? "wrong\n1\n" : "");
    const armed = await arm(w, w.alice, "data/usage/about.md");
    assert.equal(armed.body.last.outcome, "failed", `${corrupt} refusal fails the run`);
    assert.match(armed.body.last.said, corrupt === "guestStretch" ? /guest-chats-3-weeks\.csv/ : /guest-chats\.csv/, corrupt);
    assert.equal((await w.countSheet("guest")).rows.length, 0, `${corrupt} refused: guest-conversions not written`);
  }
});

test("guest-conversions.csv is backfilled from an owners-only row written before the team sheet existed", { skip }, async () => {
  const start = Date.parse(`${FIRST_STRETCH}T00:00:00Z`);
  const HOUR = 3_600_000;
  const exported = { ...structuredClone(EXPORT) };
  const w = await aggregateWorld(exported, { sheets: { guest: "guest-conversions.csv" } });
  w.clock.now = start + 29 * DAY + HOUR;
  await w.alice.bucket.put(`files/${w.usage.ids.guestStretch}.csv`, `start,own_chat\n${FIRST_STRETCH},14\n`);
  await w.alice.bucket.put(`files/${w.usage.ids.guestChats}.csv`, "week,guests,own_chat,final\n2026-12-14,11,,1\n");
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "ok");
  const rows = (await w.countSheet("guest")).rows;
  assert.deepEqual(rows, [{ start: FIRST_STRETCH, read_at: new Date(start + 29 * DAY + HOUR).toISOString().replace(/\.\d{3}Z$/, "Z"), own_chat: "14" }]);
});

test("a failed team guest-conversions write is retried from the owners-only row on the next run", { skip }, async () => {
  const start = Date.parse(`${FIRST_STRETCH}T00:00:00Z`);
  const HOUR = 3_600_000;
  const text = (ms) => new Date(ms).toISOString().slice(0, 10);
  const weeklyRows = [0, 7, 14].map((d) => [text(start + d * DAY), "9", "<5", "1"].join(","));
  const exported = {
    ...structuredClone(EXPORT),
    guestChats: [{ week: "2026-12-14", guests: 11, ownChat: 8, final: true }, { week: "2026-12-28", guests: 6, ownChat: 6, final: false }],
    guestStretch: { start: FIRST_STRETCH, ownChat: 14 },
  };
  const w = await aggregateWorld(exported, { sheets: { guest: "guest-conversions.csv" } });
  w.clock.now = start + 28 * DAY + HOUR;
  await w.alice.bucket.put(`files/${w.usage.ids.guestChats}.csv`, ["week,guests,own_chat,final", ...weeklyRows].join("\n") + "\n");
  const put = w.alice.bucket.put.bind(w.alice.bucket);
  let failGuest = true;
  w.alice.bucket.put = async (key, value, options) => {
    if (failGuest && key === w.countFiles.guest) throw new Error("guest counts down");
    return put(key, value, options);
  };
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "failed");
  assert.equal((await w.usage.sheet("guestStretch")).rows[0]?.own_chat, "14");
  assert.equal((await w.countSheet("guest")).rows.length, 0);

  // The owners-only row is already written, so the due stretch is no longer asked for; the team sheet is still filled.
  failGuest = false;
  w.clock.now = start + 29 * DAY + HOUR;
  await dataObject(w, "pAlice").instance.alarm();
  const rows = (await w.countSheet("guest")).rows;
  assert.deepEqual(rows.map((r) => [r.start, r.own_chat]), [[FIRST_STRETCH, "14"]]);
});

test("daily sign-up columns are blank on every row while a grouped sign-up sheet is published", () => {
  const signups = [
    ...Array.from({ length: 6 }, (_, i) => row(`shown${i}`, 2, { ref: "reddit" })),
    ...Array.from({ length: 2 }, (_, i) => row(`hidden${i}`, 3, { ref: "reddit-community" })),
  ];
  const rows = dailyCountRows(signups, [row("active1", 1)], NOW, { blankSignups: true });
  for (const r of rows) assert.deepEqual([r.sign_ups, r.sign_ups_non_staff], ["", ""]);
  assert.equal(rows.find((r) => r.day === day(1)).active, "1");
});

test("hidden sign-up days are found for signup-sources alone, and malformed dates do not crash", () => {
  const signups = [
    ...Array.from({ length: 5 }, (_, i) => row(`tex${i}`, 2, { channel: "tex" })),
    row("tiny", 3, { channel: "search" }),
    row("bad", 4, { day: "2026-99-99", channel: "tex" }),
  ];
  const sourceDays = hiddenSignupDays(signups, { now: NOW, channels: SIGNUP_CHANNELS, isRef, sheets: new Set(["sources"]) });
  assert.equal(sourceDays.has(day(2)), false);
  assert.ok(sourceDays.has(day(3)), "a hidden source group's day is marked without signup-refs.csv");

  const cohorts = [
    { person: "bad", day: "2026-99-99", channel: "tex", staff: "0" },
    ...Array.from({ length: 5 }, (_, i) => ({ person: `y${i}`, day: day(2), channel: "tex", staff: "0" })),
  ];
  assert.doesNotThrow(() => hiddenSignupDays(cohorts, { now: NOW, channels: SIGNUP_CHANNELS, isRef, sheets: new Set(["cohorts"]) }));
  const cohortDays = hiddenSignupDays(cohorts, { now: NOW, channels: SIGNUP_CHANNELS, isRef, sheets: new Set(["cohorts"]) });
  assert.equal(cohortDays.has("2026-99-99"), false);
  assert.equal(cohortDays.has(day(2)), true, "a young cohort week is hidden");
  assert.doesNotThrow(() => cohortCountRows({ signups: cohorts, activity: [], now: NOW, channels: SIGNUP_CHANNELS }));
  assert.equal(cohortCountRows({ signups: [{ person: "bad", day: "2026-99-99", channel: "tex", staff: "0" }], activity: [], now: NOW, channels: SIGNUP_CHANNELS }).length, 0);
  assert.doesNotThrow(() => signupSuppression({ signups: cohorts, now: NOW, channels: SIGNUP_CHANNELS, isRef, sheets: new Set(["refs", "cohorts"]) }));
});

test("blank staff counts only in the everyone totals for daily, refs and sources, never in non-staff", () => {
  const signups = [
    ...Array.from({ length: 5 }, (_, i) => row(`n${i}`, 1, { ref: "reddit", channel: "tex" })),
    row("blank", 1, { staff: "", ref: "reddit", channel: "tex" }),
    row("staff", 1, { staff: "1", ref: "reddit", channel: "tex" }),
  ];
  const d = dailyCountRows(signups, [], NOW).find((r) => r.day === day(1));
  assert.deepEqual([d.sign_ups, d.sign_ups_non_staff], ["7", "5"]);
  const refs = Object.fromEntries(signupRefRows(signups, NOW, { isRef }).map((r) => [r.ref, r]));
  assert.deepEqual([refs.reddit.sign_ups, refs.reddit.sign_ups_non_staff], ["7", "5"]);
  const sources = Object.fromEntries(signupSourceRows(signups, NOW, SIGNUP_CHANNELS).map((r) => [r.id, r]));
  assert.deepEqual([sources["tex:tex"].sign_ups, sources["tex:tex"].sign_ups_non_staff], ["7", "5"]);
});

const MATURE = mondayOf(NOW) - 42 * DAY;
const matureDay = (week, offset) => new Date(MATURE + week * 7 * DAY + offset * DAY).toISOString().slice(0, 10);
const madeSignup = (person, when, more = {}) => ({ person, day: when, ref: "", channel: "ai", staff: "0", ...more });

function crossSheetSignups() {
  return [
    ...Array.from({ length: 6 }, (_, i) => madeSignup(`r${i}`, matureDay(i < 4 ? 0 : 1, 1), { ref: "reddit", channel: "ai" })),
    ...Array.from({ length: 2 }, (_, i) => madeSignup(`c${i}`, matureDay(0, 2), { ref: "reddit-community", channel: "ai" })),
    ...Array.from({ length: 4 }, (_, i) => madeSignup(`x${i}`, matureDay(i === 0 ? 0 : 1, 3), { ref: "x-post", channel: "search" })),
    ...Array.from({ length: 5 }, (_, i) => madeSignup(`b${i}`, matureDay(1, 4), { ref: "best-ref", channel: "social" })),
  ];
}

function domainsOf(observed, { min = 0 } = {}) {
  if (observed === "") return Array.from({ length: 41 - min }, (_, i) => i + min);
  if (observed === "<5") return Array.from({ length: 5 - min }, (_, i) => i + min);
  const n = Number(observed);
  assert.ok(Number.isInteger(n), `unexpected cell ${JSON.stringify(observed)}`);
  return [n];
}

/**
 * Possible values of a cohort row's `signed_up` from what the row publishes: its shown cell, narrowed by any shown
 * numeric active/percent pair (`percent = round(active / signed_up * 100)` allows only some whole counts).
 */
function cohortSignedUpDomain(row, min = 0) {
  let domain = domainsOf(row.signed_up, { min });
  if (domain.length <= 1) return domain;
  for (const [activeCol, percentCol] of [["week2_active", "week2_percent"], ["week4_active", "week4_percent"]]) {
    const activeText = row[activeCol];
    const percentText = row[percentCol];
    if (percentText === "" || percentText === undefined || percentText === null) continue;
    const percent = Number(percentText);
    if (!Number.isInteger(percent)) continue;
    if (activeText === "" || activeText === "<5" || activeText === undefined) continue;
    const active = Number(activeText);
    if (!Number.isInteger(active)) continue;
    domain = domain.filter((n) => n >= 5 && n >= active && Math.round((active / n) * 100) === percent);
  }
  return domain;
}

/** Every sum reachable by adding one value from each cell's domain. */
function reachableSums(domains) {
  let sums = new Set([0]);
  for (const domain of domains) {
    const next = new Set();
    for (const sum of sums) for (const value of domain) next.add(sum + value);
    sums = next;
  }
  return sums;
}

/** Map each reachable total to, for every cell, the values it can take in an assignment with that total. */
function cellsBySum(cells) {
  const result = new Map();
  if (cells.length === 0) {
    result.set(0, []);
    return result;
  }
  for (let i = 0; i < cells.length; i += 1) {
    const others = reachableSums(cells.filter((_, j) => j !== i).map((cell) => cell.domain));
    for (const value of cells[i].domain) {
      for (const sum of others) {
        const total = sum + value;
        let sets = result.get(total);
        if (sets === undefined) {
          sets = cells.map(() => new Set());
          result.set(total, sets);
        }
        sets[i].add(value);
      }
    }
  }
  return result;
}

const channelOf = (key, kind) => {
  if (kind === "sources") return String(key);
  if (kind === "cohorts") return String(key).split(":").slice(1).join(":");
  return null;
};

/**
 * Chapters of cells coupled by a shared total: `signup-sources.csv` and `cohorts.csv` share one sum per
 * product/channel (the channel's cohort weeks sum to its source row), so a channel's source row and its cohort rows
 * form one chapter; refs rows and unpaired rows are independent, their totals only tied by the grand total.
 */
function buildChapters(parts) {
  const cellOf = (row, label) => ({ ...row, label, domain: row.domain ?? domainsOf(row.observed, { min: row.min ?? 0 }) });
  const sourcePart = parts.find((p) => p.kind === "sources");
  const cohortPart = parts.find((p) => p.kind === "cohorts");
  const chapters = [];
  if (sourcePart && cohortPart) {
    const sourceRows = sourcePart.rows.map((r) => ({ row: cellOf(r, sourcePart.label), channel: channelOf(r.key, "sources") }));
    const cohortRows = cohortPart.rows.map((r) => ({ row: cellOf(r, cohortPart.label), channel: channelOf(r.key, "cohorts") }));
    const cohortByChannel = new Map();
    for (const entry of cohortRows) {
      if (!cohortByChannel.has(entry.channel)) cohortByChannel.set(entry.channel, []);
      cohortByChannel.get(entry.channel).push(entry.row);
    }
    const pairedChannels = new Set();
    for (const entry of sourceRows) {
      const cohortCells = cohortByChannel.get(entry.channel);
      if (!cohortCells) continue;
      pairedChannels.add(entry.channel);
      const srcCell = entry.row;
      const cohortMap = cellsBySum(cohortCells);
      const map = new Map();
      for (const [sum, cohortSets] of cohortMap) {
        if (!srcCell.domain.includes(sum)) continue;
        map.set(sum, [new Set([sum]), ...cohortSets]);
      }
      chapters.push({ kinds: ["sources", "cohorts"], cells: [srcCell, ...cohortCells], map });
    }
    for (const [channel, cohortCells] of cohortByChannel) {
      if (pairedChannels.has(channel)) continue;
      chapters.push({ kinds: ["cohorts"], cells: cohortCells, map: cellsBySum(cohortCells) });
    }
    for (const entry of sourceRows) {
      if (pairedChannels.has(entry.channel)) continue;
      chapters.push({ kinds: ["sources"], cells: [entry.row], map: cellsBySum([entry.row]) });
    }
  } else if (sourcePart) {
    for (const r of sourcePart.rows) {
      const cell = cellOf(r, sourcePart.label);
      chapters.push({ kinds: ["sources"], cells: [cell], map: cellsBySum([cell]) });
    }
  } else if (cohortPart) {
    for (const r of cohortPart.rows) {
      const cell = cellOf(r, cohortPart.label);
      chapters.push({ kinds: ["cohorts"], cells: [cell], map: cellsBySum([cell]) });
    }
  }
  return chapters;
}

/** Every total vector the given chapters can add up to. */
function reachableVectors(chapters, kinds) {
  let vectors = new Map([["", kinds.map(() => 0)]]);
  for (const chapter of chapters) {
    const next = new Map();
    for (const vector of vectors.values()) {
      for (const sum of chapter.map.keys()) {
        const added = kinds.map((kind, i) => vector[i] + (chapter.kinds.includes(kind) ? sum : 0));
        next.set(added.join(","), added);
      }
    }
    vectors = next;
  }
  return [...vectors.values()];
}

/**
 * Every `<5` or blank cell must admit more than one value consistent with every published sheet: each partition's
 * grand total agrees, and for every product/channel shared by `signup-sources.csv` and `cohorts.csv` the channel's
 * cohort weeks sum to its source row (unless the fixtures exclude cohorts from this population).
 */
function assertNotPinned(parts) {
  const refsPart = parts.find((p) => p.kind === "refs");
  const refCells = refsPart
    ? refsPart.rows.map((r) => ({ ...r, label: refsPart.label, domain: r.domain ?? domainsOf(r.observed, { min: r.min ?? 0 }) }))
    : [];
  const refMap = refsPart ? cellsBySum(refCells) : new Map();
  const chapters = buildChapters(parts);
  const kinds = [];
  if (chapters.some((c) => c.kinds.includes("sources"))) kinds.push("sources");
  if (chapters.some((c) => c.kinds.includes("cohorts"))) kinds.push("cohorts");
  const presentKinds = [];
  if (parts.some((p) => p.kind === "sources")) presentKinds.push("sources");
  if (parts.some((p) => p.kind === "cohorts")) presentKinds.push("cohorts");

  const offsets = [];
  let cellCount = 0;
  for (const chapter of chapters) {
    offsets.push(cellCount);
    cellCount += chapter.cells.length;
  }
  const possibleByVector = new Map();
  if (chapters.length === 0) possibleByVector.set("", { vector: kinds.map(() => 0), sets: [] });
  for (let j = 0; j < chapters.length; j += 1) {
    const chapter = chapters[j];
    const others = reachableVectors(chapters.filter((_, k) => k !== j), kinds);
    for (const [sum, chapterSets] of chapter.map) {
      const contribution = kinds.map((kind) => (chapter.kinds.includes(kind) ? sum : 0));
      for (const other of others) {
        const vector = kinds.map((_, i) => other[i] + contribution[i]);
        const key = vector.join(",");
        let entry = possibleByVector.get(key);
        if (entry === undefined) {
          entry = { vector, sets: Array.from({ length: cellCount }, () => new Set()) };
          possibleByVector.set(key, entry);
        }
        for (let i = 0; i < chapterSets.length; i += 1) {
          const target = entry.sets[offsets[j] + i];
          for (const value of chapterSets[i]) target.add(value);
        }
      }
    }
  }

  const feasible = [];
  for (const entry of possibleByVector.values()) {
    const totals = {};
    for (let i = 0; i < kinds.length; i += 1) totals[kinds[i]] = entry.vector[i];
    const matched = presentKinds.map((kind) => totals[kind] ?? 0);
    if (matched.length === 0) matched.push(0);
    const total = matched[0];
    if (matched.some((value) => value !== total)) continue;
    if (refsPart && !refMap.has(total)) continue;
    feasible.push({ entry, total });
  }
  assert.ok(feasible.length > 0, `no consistent assignment for ${parts.map((p) => p.label).join(" vs ")}`);

  const checkCell = (cell, possible) => {
    if (cell.observed !== "<5" && cell.observed !== "") return;
    assert.ok(possible.size > 1, `${cell.label} ${cell.key} is pinned to ${[...possible].join("/")}`);
  };
  if (refsPart) {
    const possible = refCells.map(() => new Set());
    for (const { total } of feasible) {
      const sets = refMap.get(total);
      for (let i = 0; i < refCells.length; i += 1) for (const value of sets[i]) possible[i].add(value);
    }
    refCells.forEach((cell, i) => checkCell(cell, possible[i]));
  }
  const possible = Array.from({ length: cellCount }, () => new Set());
  for (const { entry } of feasible) {
    for (let i = 0; i < cellCount; i += 1) for (const value of entry.sets[i]) possible[i].add(value);
  }
  for (let j = 0; j < chapters.length; j += 1) {
    chapters[j].cells.forEach((cell, i) => checkCell(cell, possible[offsets[j] + i]));
  }
}

function assertSheetsNotRecoverable(signups, { sheets, includeCohortsNonStaff = false, activity = [] }) {
  const names = new Set(sheets);
  const sup = signupSuppression({ signups, now: NOW, channels: SIGNUP_CHANNELS, isRef, sheets: names });
  const built = {};
  if (names.has("refs")) built.refs = signupRefRows(signups, NOW, { isRef, blank: sup.blank.refs });
  if (names.has("sources")) built.sources = signupSourceRows(signups, NOW, SIGNUP_CHANNELS, { blank: sup.blank.sources });
  if (names.has("cohorts")) built.cohorts = cohortCountRows({ signups, activity, now: NOW, channels: SIGNUP_CHANNELS, blank: sup.blank.cohorts });
  const hasStaff1 = signups.some((r) => String(r.staff ?? "") === "1");
  const hasBlankStaff = signups.some((r) => String(r.staff ?? "") !== "0");
  const all = [];
  const nonStaff = [];
  for (const [sheet, rows] of Object.entries(built)) {
    if (sheet === "refs") {
      all.push({ label: "refs.all", kind: "refs", rows: rows.map((r) => ({ key: r.ref, observed: r.sign_ups, min: NAMED_REFS.includes(r.ref) ? 0 : 1 })) });
      nonStaff.push({ label: "refs.non_staff", kind: "refs", rows: rows.map((r) => ({ key: r.ref, observed: r.sign_ups_non_staff, min: NAMED_REFS.includes(r.ref) ? 0 : 1 })) });
    } else if (sheet === "sources") {
      all.push({ label: "sources.all", kind: "sources", rows: rows.map((r) => ({ key: r.id, observed: r.sign_ups, min: 1 })) });
      nonStaff.push({ label: "sources.non_staff", kind: "sources", rows: rows.map((r) => ({ key: r.id, observed: r.sign_ups_non_staff, min: 1 })) });
    } else if (sheet === "cohorts") {
      for (const r of rows) {
        if (r.signed_up !== "") continue;
        assert.deepEqual(
          [r.day1_active, r.week2_active, r.week2_percent, r.week4_active, r.week4_percent],
          ["", "", "", "", ""],
          `blanked cohort row ${r.id} must not publish a derived active or percent cell`,
        );
      }
      const cohortCells = () => rows.map((r) => ({ key: r.id, observed: r.signed_up, min: 1, domain: cohortSignedUpDomain(r, 1) }));
      if (!hasStaff1) all.push({ label: "cohorts.signed_up", kind: "cohorts", rows: cohortCells() });
      if (!hasStaff1 && !hasBlankStaff && includeCohortsNonStaff) {
        nonStaff.push({ label: "cohorts.signed_up", kind: "cohorts", rows: cohortCells() });
      }
    }
  }
  if (all.length >= 2) assertNotPinned(all);
  if (nonStaff.length >= 2) assertNotPinned(nonStaff);
}

test("complementary suppression blanks one label-chosen row per grouped sheet and no pair can recover a hidden group", () => {
  const signups = crossSheetSignups();
  const all = new Set(["refs", "sources", "cohorts"]);
  const sup = signupSuppression({ signups, now: NOW, channels: SIGNUP_CHANNELS, isRef, sheets: all });
  assert.deepEqual([...sup.blank.refs], ["best-ref"]);
  assert.deepEqual([...sup.blank.sources], ["context:ai", "context:search"]);
  assert.deepEqual([...sup.blank.cohorts], [`${new Date(MATURE).toISOString().slice(0, 10)}:context:ai`]);
  for (const sheets of [["refs", "sources"], ["refs", "cohorts"], ["sources", "cohorts"], ["refs", "sources", "cohorts"]]) {
    assertSheetsNotRecoverable(signups, { sheets, includeCohortsNonStaff: true });
  }

  // With a blank staff mark, non-staff partitions are a different population; the non-staff columns cannot be
  // differenced either, and the all/eligible sheets cannot recover a hidden all or cohort count.
  const mixed = [
    ...Array.from({ length: 5 }, (_, i) => madeSignup(`s0r${i}`, matureDay(0, 1), { ref: "reddit", channel: "ai", staff: "0" })),
    ...Array.from({ length: 2 }, (_, i) => madeSignup(`s0c${i}`, matureDay(0, 2), { ref: "reddit-community", channel: "ai", staff: "0" })),
    ...Array.from({ length: 6 }, (_, i) => madeSignup(`br${i}`, matureDay(1, 1), { ref: "reddit", channel: "search", staff: "" })),
  ];
  assertSheetsNotRecoverable(mixed, { sheets: ["refs", "sources", "cohorts"] });

  // Staff 1 rows leave the cohort population; refs and sources still cannot be differenced.
  const withStaff1 = [
    ...Array.from({ length: 5 }, (_, i) => madeSignup(`z${i}`, matureDay(0, 1), { ref: "reddit", channel: "ai", staff: "0" })),
    ...Array.from({ length: 2 }, (_, i) => madeSignup(`w${i}`, matureDay(0, 2), { ref: "reddit-community", channel: "ai", staff: "0" })),
    ...Array.from({ length: 3 }, (_, i) => madeSignup(`st${i}`, matureDay(1, 1), { ref: "best-ref", channel: "search", staff: "1" })),
  ];
  assertSheetsNotRecoverable(withStaff1, { sheets: ["refs", "sources"] });

  // Tiny populations where every group is under 5 cannot be pinned either: every sheet's blank cell leaves the
  // population total and each hidden group ambiguous.
  const tiny = [
    madeSignup("a1", matureDay(0, 1), { ref: "reddit", channel: "ai" }),
    madeSignup("a2", matureDay(0, 1), { ref: "reddit", channel: "ai" }),
    madeSignup("b1", matureDay(0, 2), { ref: "reddit-community", channel: "search" }),
    madeSignup("b2", matureDay(0, 2), { ref: "reddit-community", channel: "social" }),
  ];
  assertSheetsNotRecoverable(tiny, { sheets: ["refs", "sources", "cohorts"], includeCohortsNonStaff: true });
});

test("channel source rows are blanked too so a hidden cohort week cannot be recovered by subtraction", () => {
  const week0 = new Date(MATURE).toISOString().slice(0, 10);
  const week1 = new Date(MATURE + 7 * DAY).toISOString().slice(0, 10);
  const signups = [
    ...Array.from({ length: 6 }, (_, i) => madeSignup(`pai${i}`, matureDay(0, i), { ref: "xpost", channel: "ai" })),
    ...Array.from({ length: 5 }, (_, i) => madeSignup(`ps0${i}`, matureDay(0, i), { ref: "xpost", channel: "search" })),
    ...Array.from({ length: 2 }, (_, i) => madeSignup(`ps1${i}`, matureDay(1, i), { ref: "xpost", channel: "search" })),
  ];
  const sup = signupSuppression({ signups, now: NOW, channels: SIGNUP_CHANNELS, isRef, sheets: new Set(["sources", "cohorts"]) });
  assert.deepEqual([...sup.blank.sources].sort(), ["context:ai", "context:search"]);
  assert.deepEqual([...sup.blank.cohorts], [`${week0}:context:ai`]);
  const sources = Object.fromEntries(signupSourceRows(signups, NOW, SIGNUP_CHANNELS, { blank: sup.blank.sources }).map((r) => [r.id, r]));
  const cohorts = Object.fromEntries(cohortCountRows({ signups, activity: [], now: NOW, channels: SIGNUP_CHANNELS, blank: sup.blank.cohorts }).map((r) => [r.id, r]));
  assert.deepEqual([sources["context:ai"].sign_ups, sources["context:search"].sign_ups], ["", ""]);
  assert.deepEqual([cohorts[`${week0}:context:search`].signed_up, cohorts[`${week1}:context:search`].signed_up], ["5", "<5"]);
  assertSheetsNotRecoverable(signups, { sheets: ["sources", "cohorts"] });
  assertSheetsNotRecoverable(signups, { sheets: ["refs", "sources", "cohorts"], includeCohortsNonStaff: true });

  // The model catches the earlier publication: source 7 shown, cohort week 5 shown and a hidden <5 week -> 7 - 5 = 2.
  const leaky = [
    { label: "sources.all", kind: "sources", rows: [
      { key: "context:ai", observed: "", min: 1 },
      { key: "context:search", observed: "7", min: 1 },
    ] },
    { label: "cohorts.signed_up", kind: "cohorts", rows: [
      { key: `${week0}:context:ai`, observed: "", min: 1 },
      { key: `${week0}:context:search`, observed: "5", min: 1 },
      { key: `${week1}:context:search`, observed: "<5", min: 1 },
    ] },
  ];
  assert.throws(() => assertNotPinned(leaky), /cohorts\.signed_up .*context:search is pinned to 2/);
});

test("a blanked cohort row also blanks its active and percentage cells so signed_up cannot be recovered", () => {
  const week0 = new Date(MATURE).toISOString().slice(0, 10);
  const signups = [
    ...Array.from({ length: 10 }, (_, i) => madeSignup(`r${i}`, matureDay(0, 1), { ref: "reddit", channel: "ai" })),
    ...Array.from({ length: 5 }, (_, i) => madeSignup(`c${i}`, matureDay(0, 1), { ref: "reddit-community", channel: "ai" })),
    ...Array.from({ length: 8 }, (_, i) => madeSignup(`t${i}`, matureDay(0, 1), { ref: "tiktok", channel: "search" })),
    ...Array.from({ length: 2 }, (_, i) => madeSignup(`s${i}`, matureDay(0, 1), { ref: "starter", channel: "search" })),
    ...Array.from({ length: 2 }, (_, i) => madeSignup(`x${i}`, matureDay(0, 1), { ref: "xpost", channel: "social" })),
  ];
  // Nine of the 15 week-0 ai sign-ups return in week 2: active 9 beside percent 60 would recover signed_up 15 alone.
  const activity = [
    { person: "t0", day: matureDay(0, 1), active: "1", staff: "0", wrote: "1" },
    ...signups.slice(0, 9).map((s) => ({ person: s.person, day: matureDay(0, 9), active: "1", staff: "0", wrote: "1" })),
  ];
  const sup = signupSuppression({ signups, now: NOW, channels: SIGNUP_CHANNELS, isRef, sheets: new Set(["refs", "cohorts"]) });
  assert.deepEqual([...sup.blank.cohorts], [`${week0}:context:ai`]);
  const rows = cohortCountRows({ signups, activity, now: NOW, channels: SIGNUP_CHANNELS, blank: sup.blank.cohorts });
  const blanked = rows.find((r) => r.id === `${week0}:context:ai`);
  assert.deepEqual(
    [blanked.signed_up, blanked.day1_active, blanked.week2_active, blanked.week2_percent, blanked.week4_active, blanked.week4_percent],
    ["", "", "", "", "", ""],
  );
  const search = rows.find((r) => r.id === `${week0}:context:search`);
  assert.deepEqual([search.signed_up, search.week2_active], ["10", "<5"]);
  assert.deepEqual(cohortSignedUpDomain({ signed_up: "", week2_active: "9", week2_percent: "60", week4_active: "", week4_percent: "" }, 1), [15]);
  for (const sheets of [["refs", "cohorts"], ["sources", "cohorts"], ["refs", "sources", "cohorts"]]) {
    assertSheetsNotRecoverable(signups, { sheets, activity });
  }
});

test("with one grouped sign-up sheet only, <5 masking applies and no row is blanked", () => {
  const signups = crossSheetSignups();
  const sup = signupSuppression({ signups, now: NOW, channels: SIGNUP_CHANNELS, isRef, sheets: new Set(["refs"]) });
  assert.equal(sup.anyHidden, true);
  assert.equal(sup.blank.refs.size, 0);
  const refs = Object.fromEntries(signupRefRows(signups, NOW, { isRef, blank: sup.blank.refs }).map((r) => [r.ref, r]));
  assert.deepEqual([refs.reddit.sign_ups, refs["reddit-community"].sign_ups, refs["x-post"].sign_ups, refs["best-ref"].sign_ups], ["6", "<5", "<5", "5"]);
});

function staleExport() {
  const at = NOW - 2 * 3_600_000;
  return {
    ...structuredClone(EXPORT),
    signups: [
      ...Array.from({ length: 6 }, (_, i) => ({ at: at - i * 1000, userId: `uReddit${i}`, channel: "tex", ref: "reddit" })),
      ...Array.from({ length: 2 }, (_, i) => ({ at: at - 20_000 - i * 1000, userId: `uCommunity${i}`, channel: "tex", ref: "reddit-community" })),
    ],
  };
}

async function addCountSheet(w, name, file, seq) {
  const id = `01900000-0000-7000-8000-${String(500 + seq).padStart(12, "0")}`;
  const key = `files/${id}.csv`;
  w.alice.object.store.rows.put([{
    id: `f-count-${name}-${seq}`, path: `data/usage-counts/${file}`, kind: "file", at: 600 + seq,
    storageKey: key, noteId: id, etag: `e-${name}-${seq}`,
  }]);
  await w.alice.bucket.put(key, "");
  w.countFiles[name] = key;
  return key;
}

test("a held-back activity sheet leaves stale daily.csv alone and writes no grouped sign-up sheets", { skip }, async () => {
  const w = await aggregateWorld(staleExport(), { sheets: { daily: "daily.csv" } });
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "ok");
  const today = new Date(NOW).toISOString().slice(0, 10);
  let daily = await w.countSheet("daily");
  assert.deepEqual([daily.rows.find((r) => r.day === today).sign_ups, daily.rows.find((r) => r.day === today).sign_ups_non_staff], ["8", "8"]);
  const dailyText = await (await w.alice.bucket.get(w.countFiles.daily)).text();

  // Teammates make the grouped sheets; the next run cannot refresh daily.csv because activity.csv is held back.
  const refsKey = await addCountSheet(w, "refs", "signup-refs.csv", 1);
  const sourcesKey = await addCountSheet(w, "sources", "signup-sources.csv", 2);
  const activityKey = `files/${w.usage.ids.activity}.csv`;
  const activityText = await (await w.alice.bucket.get(activityKey)).text();
  await w.alice.bucket.put(activityKey, "wrong\n1\n");
  w.clock.now = NOW + 3_600_000;
  await dataObject(w, "pAlice").instance.alarm();
  const held = (await status(w, w.alice, ["data/usage/about.md"])).body.sources[0].last;
  assert.equal(held.outcome, "failed");
  assert.match(held.said, /daily\.csv was not refreshed because .*activity\.csv was held back, so the team sign-up sheets were not written/);
  assert.equal(await (await w.alice.bucket.get(refsKey)).text(), "");
  assert.equal(await (await w.alice.bucket.get(sourcesKey)).text(), "");
  assert.equal(await (await w.alice.bucket.get(w.countFiles.daily)).text(), dailyText);

  // The next good run writes grouped sheets and blanks every daily sign-up cell in the same run.
  await w.alice.bucket.put(activityKey, activityText);
  w.clock.now = NOW + 2 * 3_600_000;
  await dataObject(w, "pAlice").instance.alarm();
  const fixed = (await status(w, w.alice, ["data/usage/about.md"])).body.sources[0].last;
  assert.equal(fixed.outcome, "ok");
  daily = await w.countSheet("daily");
  for (const r of daily.rows) assert.deepEqual([r.sign_ups, r.sign_ups_non_staff], ["", ""]);
  const refs = Object.fromEntries((await w.countSheet("refs")).rows.map((r) => [r.ref, r]));
  const sources = Object.fromEntries((await w.countSheet("sources")).rows.map((r) => [r.id, r]));
  assert.deepEqual([refs.reddit.sign_ups, refs["reddit-community"].sign_ups], ["", "<5"]);
  assert.deepEqual([sources["tex:tex"].sign_ups, sources["tex:tex"].sign_ups_non_staff], ["", ""]);
});

test("a refused daily.csv blocks grouped sign-up sheets in the same run", { skip }, async () => {
  const w = await aggregateWorld(staleExport(), { sheets: { daily: "daily.csv", refs: "signup-refs.csv", sources: "signup-sources.csv" } });
  const rules = {
    ...USAGE_RULES,
    etag: "m.daily-private",
    notes: [...USAGE_RULES.notes, { path: "data/usage-counts/daily.csv", visibility: "private" }],
  };
  const narrow = await aggregateWorld(staleExport(), { rules, sheets: { daily: "daily.csv", refs: "signup-refs.csv", sources: "signup-sources.csv" } });
  const armed = await arm(narrow, narrow.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "failed");
  assert.match(armed.body.last.said, /daily\.csv is not team-only/);
  assert.match(armed.body.last.said, /signup-refs\.csv was not written because .*daily\.csv was refused/);
  assert.equal((await narrow.countSheet("refs")).rows.length, 0);
  assert.equal((await narrow.countSheet("sources")).rows.length, 0);
  assert.equal((await narrow.countSheet("daily")).rows.length, 0);
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "ok");
});
