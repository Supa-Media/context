/**
 * Team-readable usage aggregates in `data/usage-counts/` (`src/data/sync/usageCounts.js`). Every person here is made up.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { arm, dataObject, NOW, skip } from "./dataSyncWorld.mjs";
import { parseSheet } from "../src/sheets/csv.js";
import {
  activeCountRows,
  dailyCountRows,
  guestConversionRows,
  cohortCountRows,
  hiddenSignupDays,
  NO_REF,
  returningCountRows,
  signupRefRows,
  signupSourceRows,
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

  const cohorts = [
    ...Array.from({ length: 5 }, (_, i) => ({ person: `c${i}`, day: day(1), channel: "tex", staff: "0" })),
    { person: "tiny", day: day(2), channel: "search", staff: "0" },
  ];
  const cohortDays = hiddenSignupDays(cohorts, { now: NOW, channels: SIGNUP_CHANNELS, isRef, sheets: new Set(["cohorts"]) });
  assert.equal(cohortDays.has(day(1)), false);
  assert.ok(cohortDays.has(day(2)), "a cohort group under 5 hides that sign-up's day");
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
  assert.equal(refs[NO_REF].sign_ups, "<5");
  const sources = Object.fromEntries((await w.countSheet("sources")).rows.map((r) => [r.id, r]));
  assert.deepEqual([sources["tex:tex"].sign_ups, sources["tex:tex"].sign_ups_non_staff], ["5", "5"]);
  const oldWeek = new Date(mondayOf(NOW) - 35 * DAY).toISOString().slice(0, 10);
  const cohorts = (await w.countSheet("cohorts")).rows.filter((r) => r.week === oldWeek);
  const tex = cohorts.find((r) => r.id === `${oldWeek}:tex:tex`);
  const search = cohorts.find((r) => r.id === `${oldWeek}:context:search`);
  assert.deepEqual([tex.signed_up, tex.week2_active, tex.week2_percent], ["5", "5", "100"]);
  assert.deepEqual([search.signed_up, search.week2_active], ["<5", "<5"]);
  assert.equal((await w.countSheet("daily")).rows.length, 30);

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

test("a destination row that is not a valid file row leaves that optional sheet off", { skip }, async () => {
  const w = await aggregateWorld(aggregateExport(), { sheets: { refs: "signup-refs.csv" } });
  w.alice.object.store.rows.put([{
    id: "f-count-refs", path: "data/usage-counts/signup-refs.csv", kind: "file", at: 999,
    storageKey: "not-a-file-key.csv", noteId: "01900000-0000-7000-8000-000000000101", etag: "e-malformed",
  }]);
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "ok");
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
