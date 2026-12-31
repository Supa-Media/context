/**
 * Weekly sign-up cohorts (`src/data/sync/usageCohorts.js`, @supa SUPA-350) and the `staff` column of `sign-ups.csv`
 * (SUPA-347). Every person here is made up.
 *
 * Sabotage record (temporary local edits, reverted), by the test each one fails:
 * 1. `shown` or `percent` without its minimum: "a count under 5 reads <5 ...".
 * 2. `cohortRows` keeping staff: "each product and channel is its own row ...".
 * 3. `over` counting from the week's Monday, not its Sunday: "a cell stays empty until ...".
 * 4. `COHORT_SHEET` not `derived`: "the hourly run writes cohorts.csv ..." (the staff-only group stays).
 * 5. Any channel taken as it is: "each product and channel is its own row ...".
 * 6. `known` always true: "days before the app's saves were recorded are empty ...".
 * 7. A held row's blank or 1 written as 0: "sign-ups.csv says who is staff ...".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { arm, dataObject, NOW, skip } from "./dataSyncWorld.mjs";
import { cohortRows, HIDDEN, mondayOf } from "../src/data/sync/usageCohorts.js";
import { SIGNUP_CHANNELS, testPersonIds, USAGE_SHEETS, usageRows } from "../src/data/sync/runUsage.js";
import { usagePersonId } from "../src/usage/person.js";
import { DAY, EXPORT, KEY, usageWorld } from "./dataSyncUsageWorld.mjs";

const MONDAY = Date.parse("2026-11-02T00:00:00Z");
const day = (n) => new Date(MONDAY + n * DAY).toISOString().slice(0, 10);
/** `count` sign-ups on day `n` of the cohort's week, named `<name>0`, `<name>1`... */
const joined = (name, count, n, more = {}) => Array.from({ length: count }, (_, i) => ({ person: `${name}${i}`, day: day(n), channel: "tex", day1_active: "0", ref: "", staff: "0", ...more }));
const active = (name, count, n, more = {}) => Array.from({ length: count }, (_, i) => ({ person: `${name}${i}`, day: day(n), active: "1", ...more }));
/** An app save by somebody else long before, so every day of the cohort's is one that was recorded. */
const SAVED = { person: "other", day: day(-30), wrote: "1", called: "0", active: "1" };
const rowsOf = (signups, activity, now = MONDAY + 60 * DAY, saved = SAVED) => cohortRows({ signups, activity: [saved, ...activity], now, channels: SIGNUP_CHANNELS });

test("a week starts on its Monday, UTC", () => {
  for (const at of ["2026-11-02T00:00:00Z", "2026-11-05T12:00:00Z", "2026-11-08T23:59:59Z"]) assert.equal(mondayOf(Date.parse(at)), MONDAY, at);
  assert.equal(mondayOf(Date.parse("2026-11-01T23:59:59Z")), MONDAY - 7 * DAY);
});

test("a cohort counts who came back in days 8 to 14 and 22 to 28, each person once", () => {
  const signups = joined("a", 10, 2, { day1_active: "1" });
  const activity = [
    ...active("a", 6, 2 + 8), ...active("a", 6, 2 + 11), // the same six, twice in week 2
    ...active("a", 5, 2 + 28),
  ];
  assert.deepEqual(rowsOf(signups, activity), [{
    id: `${day(0)}:tex:tex`, week: day(0), product: "tex", channel: "tex",
    signed_up: "10", day1_active: "10", week2_active: "6", week2_percent: "60", week4_active: "5", week4_percent: "50",
  }]);
});

test("the edges: days 7, 15, 21 and 29 are neither week, and a day with only an AI client's call is not coming back", () => {
  const signups = joined("a", 8, 0);
  const outside = [7, 15, 21, 29].flatMap((n) => active("a", 8, n));
  const called = [8, 22].flatMap((n) => active("a", 8, n, { active: "0" }));
  const [row] = rowsOf(signups, [...outside, ...called]);
  assert.deepEqual([row.week2_active, row.week4_active], [HIDDEN, HIDDEN]);
  for (const [n, name] of [[8, "week2_active"], [14, "week2_active"], [22, "week4_active"], [28, "week4_active"]]) {
    assert.equal(rowsOf(signups, active("a", 8, n))[0][name], "8", `day ${n}`);
  }
});

test("a count under 5 reads <5, zero included, and no percentage gives it back", () => {
  const [few] = rowsOf(joined("a", 4, 0), active("a", 4, 8));
  assert.deepEqual([few.signed_up, few.day1_active, few.week2_active, few.week2_percent, few.week4_active, few.week4_percent], [HIDDEN, HIDDEN, HIDDEN, "", HIDDEN, ""]);
  const [many] = rowsOf(joined("a", 20, 0), active("a", 4, 8));
  assert.deepEqual([many.signed_up, many.week2_active, many.week2_percent], ["20", HIDDEN, ""]);
});

test("a cell stays empty until the week's last sign-up has had its days in full", () => {
  const signups = joined("a", 6, 6); // the Sunday
  const at = (days, ms = 0) => rowsOf(signups, active("a", 6, 6 + 8), MONDAY + days * DAY + ms)[0];
  assert.equal(at(7, -1).signed_up, "");
  assert.equal(at(7).signed_up, "6");
  assert.equal(at(8, -1).day1_active, "");
  assert.equal(at(8).day1_active, HIDDEN);
  assert.deepEqual([at(21, -1).week2_active, at(21, -1).week2_percent], ["", ""]);
  assert.deepEqual([at(21).week2_active, at(21).week2_percent], ["6", "100"]);
  assert.equal(at(35, -1).week4_active, "");
  assert.equal(at(35).week4_active, HIDDEN);
});

test("days before the app's saves were recorded are empty, never a week nobody came back", () => {
  const cells = (n, mark = { wrote: "1" }) => {
    const [row] = rowsOf(joined("a", 6, 0), active("a", 6, 9, { texted: "1" }), undefined, { person: "other", day: day(n), active: "1", ...mark });
    return [row.signed_up, row.day1_active, row.week2_active, row.week2_percent, row.week4_active];
  };
  assert.deepEqual(cells(0), ["6", HIDDEN, "6", "100", HIDDEN]);
  assert.deepEqual(cells(1), ["6", "", "6", "100", HIDDEN]);
  assert.deepEqual(cells(8), ["6", "", "6", "100", HIDDEN]);
  assert.deepEqual(cells(9), ["6", "", "", "", HIDDEN]);
  assert.deepEqual(cells(23), ["6", "", "", "", ""]);
  assert.deepEqual(cells(0, { called: "1" }), cells(0), "an AI client's call was recorded from the same day");
  assert.deepEqual(cells(0, { texted: "1" }), ["6", "", "", "", ""], "texts alone were filled in afterwards");
});

test("each product and channel is its own row, a blank or unknown channel reads unknown, and staff are left out", () => {
  const rows = rowsOf([
    ...joined("t", 5, 0), ...joined("s", 5, 0, { channel: "search" }), ...joined("b", 3, 0, { channel: "" }),
    ...joined("h", 2, 0, { channel: "somebody's name" }), ...joined("z", 9, 0, { staff: "1" }), ...joined("n", 5, 7, { channel: "search" }),
  ], []);
  assert.deepEqual(rows.map((row) => [row.week, row.product, row.channel, row.signed_up]), [
    [day(0), "context", "search", "5"], [day(0), "context", "unknown", "5"], [day(0), "tex", "tex", "5"], [day(7), "context", "search", "5"],
  ]);
});

test("a week partly past what the sheets keep is not counted again from the people left", () => {
  const signups = joined("a", 6, 6);
  assert.equal(rowsOf(signups, [], MONDAY + 400 * DAY).length, 1);
  assert.equal(rowsOf(signups, [], MONDAY + 400 * DAY + 1).length, 0);
});

test("sign-ups.csv says who is staff, on the rows it already held too, and keeps the rest of a held row", async () => {
  assert.deepEqual(USAGE_SHEETS.signups.added, ["ref", "ai_day1", "ai_minutes", "staff", "site", "referrer", "utm_source", "utm_medium", "path"]);
  const [sam, bea, old, blank] = await Promise.all(["uSam", "uBea", "uOld", "uBlank"].map((id) => usagePersonId(KEY, id)));
  const held = new Map([
    [sam, { person: sam, day: "2026-11-01", channel: "search", day1_active: "1", ref: "x-post", staff: "" }],
    [old, { person: old, day: "2026-11-02", channel: "unknown", day1_active: "0", staff: "1" }],
    [blank, { person: blank, day: "2026-10-02", channel: "", day1_active: "0", ai_day1: "1", ai_minutes: "9", staff: "" }],
  ]);
  const { signups } = await usageRows({ signups: [{ at: NOW, userId: "uBea" }] }, { key: KEY, held: { activity: new Map(), signups: held }, now: NOW, staff: await testPersonIds(KEY, ["uSam"]) });
  const byPerson = new Map(signups.map((row) => [row.person, row]));
  assert.deepEqual(byPerson.get(sam), { person: sam, day: "2026-11-01", channel: "search", day1_active: "1", ref: "x-post", staff: "1" });
  assert.equal(byPerson.get(old).staff, "1", "on no list, an account since deleted among them: the mark stays");
  assert.deepEqual(byPerson.get(blank), held.get(blank), "nobody can judge it: blank, never 0");
  assert.equal(byPerson.get(bea).staff, "0");
  assert.equal(signups.length, 4);
});

/** Six made-up people who signed up by text the Monday 5 weeks before NOW's week, five of them back on day 9. */
function cohortExport() {
  const at = mondayOf(NOW) - 35 * DAY + 3_600_000;
  const people = Array.from({ length: 6 }, (_, i) => `uMade${i}`);
  return {
    ...structuredClone(EXPORT),
    activity: [...EXPORT.activity, { day: new Date(at).toISOString().slice(0, 10), person: "b".repeat(16), wrote: true, called: false }],
    signups: people.map((userId) => ({ at, userId, channel: "tex" })),
    texts: people.slice(0, 5).map((userId) => ({ at: at + 9 * DAY, userId, outcome: "answered" })),
  };
}

test("the hourly run writes cohorts.csv, no person in it, and rewrites it whole", { skip }, async () => {
  const exported = cohortExport();
  const w = await usageWorld({ exported });
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "ok");
  const [row, ...rest] = (await w.usage.sheet("cohorts")).rows;
  assert.equal(rest.length, 0);
  assert.deepEqual([row.product, row.channel, row.signed_up, row.week2_active, row.week2_percent], ["tex", "tex", "6", "5", "83"]);
  const text = await (await w.alice.bucket.get(`files/${w.usage.ids.cohorts}.csv`)).text();
  for (const userId of exported.signups.map((made) => made.userId)) {
    assert.equal(text.includes(userId), false);
    assert.equal(text.includes(await usagePersonId(KEY, userId)), false);
  }
  // Later runs read back two days, so these people are only in the sheet; now all are staff, and their row leaves.
  exported.staffPeople = exported.signups.map((made) => made.userId);
  exported.signups = [];
  exported.texts = [];
  w.clock.now = NOW + 3_600_000;
  await dataObject(w, "pAlice").instance.alarm();
  assert.deepEqual((await w.usage.sheet("cohorts")).rows, []);
  assert.deepEqual((await w.usage.sheet("signups")).rows.map((held) => held.staff), Array(6).fill("1"));
});

test("with no cohorts.csv the other sheets are written and nothing is counted: its off switch", { skip }, async () => {
  const w = await usageWorld({ exported: cohortExport(), without: ["cohorts"] });
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "partial");
  assert.match(armed.body.last.said, /cohorts\.csv is missing, so weekly sign-up cohorts weren't written/);
  assert.equal((await w.usage.sheet("signups")).rows.length, 6);
});
