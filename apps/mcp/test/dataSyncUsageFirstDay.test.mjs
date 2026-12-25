/**
 * `sign-ups.csv`'s `ai_day1`, `ai_minutes` and `staff` (SUPA-349): who connected an AI app within 24 hours of signing
 * up (`src/data/sync/runUsage.js`, `apps/convex/functions/lib/firstDayConnections.ts`).
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { mergeSynced } from "../src/data/sync/keep.js";
import { arm, skip } from "./dataSyncWorld.mjs";
import { EXPORT, usageWorld } from "./dataSyncUsageWorld.mjs";
import { testPersonIds, usageRows, USAGE_SHEETS } from "../src/data/sync/runUsage.js";
import { evaluate } from "../src/data/formula/evaluate.js";
import { parseSheet } from "../src/sheets/csv.js";
import { deriveSearchQualityKey } from "../src/search/quality.js";
import { usagePersonId } from "../src/usage/person.js";

const KEY = await deriveSearchQualityKey("r".repeat(64), "context-usage-person-v1");
const NOW = Date.parse("2026-12-24T15:00:00Z");
const MINUTE = 60_000;
const DAY = 86_400_000;
const id = (userId) => usagePersonId(KEY, userId);
const read = (formula, text) => evaluate(formula, { every: "30 days", now: NOW, rowsOf: () => parseSheet(text) }).value;
const SPEC = USAGE_SHEETS.signups;

async function rowsOf(exported, { held = [], staff = [] } = {}) {
  const rows = await usageRows({ activity: [], texts: [], signups: [], ...exported }, { key: KEY, held: { activity: new Map(), signups: new Map(held.map((row) => [row.person, row])) }, now: NOW, staff: await testPersonIds(KEY, staff) });
  return new Map(rows.signups.map((row) => [row.person, row]));
}
const cells = (row) => [row.ai_day1, row.ai_minutes, row.staff];

test("1 with the minutes for a connection inside 24 hours, 0 without one, both empty until the 24 hours are over", async () => {
  const entries = [
    { userId: "uIn", at: NOW - 3 * DAY, aiAt: NOW - 2 * DAY - MINUTE },
    { userId: "uLate", at: NOW - 3 * DAY, aiAt: NOW - 2 * DAY + MINUTE },
    { userId: "uTexOnly", at: NOW - 2 * DAY },
    { userId: "uToday", at: NOW - DAY + MINUTE },
    { userId: "uTodayIn", at: NOW - 60 * MINUTE, aiAt: NOW - 48 * MINUTE },
    { userId: "uStaff", at: NOW - 2 * DAY, aiAt: NOW - 2 * DAY + MINUTE },
  ];
  const rows = await rowsOf({ signups: entries.map(({ userId, at }) => ({ userId, at })), firstDay: entries }, { staff: ["uStaff"] });
  assert.deepEqual(cells(rows.get(await id("uIn"))), ["1", "1439", "0"]);
  assert.deepEqual(cells(rows.get(await id("uLate"))), ["0", "", "0"]);
  assert.deepEqual(cells(rows.get(await id("uTexOnly"))), ["0", "", "0"]);
  assert.deepEqual(cells(rows.get(await id("uToday"))), ["", "", "0"]);
  assert.deepEqual(cells(rows.get(await id("uTodayIn"))), ["", "", "0"]);
  assert.deepEqual(cells(rows.get(await id("uStaff"))), ["1", "1", "1"]);
});

test("a held sign-up the run no longer exports is filled, its other cells kept; one the sheet never held is not added", async () => {
  const person = await id("uOld");
  const day = new Date(NOW - 20 * DAY).toISOString().slice(0, 10);
  const rows = await rowsOf(
    { firstDay: [{ userId: "uOld", at: NOW - 20 * DAY, aiAt: NOW - 20 * DAY + 5 * MINUTE }, { userId: "uUnknown", at: NOW - 20 * DAY }] },
    { held: [{ person, day, channel: "tex", day1_active: "1", ref: "x-contextdotlc" }] },
  );
  assert.deepEqual([...rows.values()], [{ person, day, channel: "tex", day1_active: "1", ref: "x-contextdotlc", ai_day1: "1", ai_minutes: "5", staff: "0" }]);
});

test("a connection once written stays, and an older control plane's export clears nothing", async () => {
  const person = await id("uBea");
  const held = [{ person, day: "2026-12-22", channel: "tex", day1_active: "0", ref: "", ai_day1: "1", ai_minutes: "7", staff: "0" }];
  const made = { userId: "uBea", at: NOW - 2 * DAY };
  assert.deepEqual(cells((await rowsOf({ signups: [made], firstDay: [made] }, { held })).get(person)), ["1", "7", "0"]);
  assert.deepEqual(cells((await rowsOf({ signups: [made] }, { held })).get(person)), ["1", "7", "0"]);
});

test("a sheet made before gains the columns, and the share leaves out staff, first days still running and old rows", async () => {
  const entries = [
    { userId: "uA", at: NOW - 3 * DAY, aiAt: NOW - 3 * DAY + 10 * MINUTE },
    { userId: "uB", at: NOW - 3 * DAY },
    { userId: "uToday", at: NOW - 60 * MINUTE },
    { userId: "uStaff", at: NOW - 3 * DAY, aiAt: NOW - 3 * DAY + MINUTE },
  ];
  const incoming = [...(await rowsOf({ signups: entries, firstDay: entries }, { staff: ["uStaff"] })).values()];
  const before = SPEC.columns.filter((column) => !["ai_day1", "ai_minutes", "staff"].includes(column.name));
  const sheet = { columns: before, rows: [{ person: "f".repeat(16), day: "2026-12-10", channel: "tex", day1_active: "0", ref: "" }] };
  const merged = mergeSynced({ path: "sign-ups.csv", sheet, columns: SPEC.columns, incoming, key: SPEC.key, dateColumn: SPEC.date, now: NOW, keepDays: SPEC.keepDays, addedColumns: SPEC.added });
  assert.equal(merged.ok, true);
  assert.equal(merged.rows, 5);
  assert.equal(read("count(usage/sign-ups.person where ai_day1 = 1 and staff = 0) / count(usage/sign-ups.person where ai_day1 >= 0 and staff = 0)", merged.text), 0.5);
  assert.equal(read("median(usage/sign-ups.ai_minutes where ai_day1 = 1 and staff = 0)", merged.text), 10);
});

test("accounts still in their first 24 hours are in neither half of the share, connected or not", async () => {
  const done = Array.from({ length: 9 }, (_, n) => ({ userId: `uDone${n}`, at: NOW - (n + 2) * DAY }));
  const early = { userId: "uEarly", at: NOW - 60 * MINUTE, aiAt: NOW - 48 * MINUTE };
  const entries = [...done, early, { userId: "uWaiting", at: NOW - 60 * MINUTE }];
  const incoming = [...(await rowsOf({ signups: entries, firstDay: entries })).values()];
  const merged = mergeSynced({ path: "sign-ups.csv", sheet: { columns: SPEC.columns, rows: [] }, columns: SPEC.columns, incoming, key: SPEC.key, dateColumn: SPEC.date, now: NOW, keepDays: SPEC.keepDays, addedColumns: SPEC.added });
  assert.equal(merged.ok, true);
  assert.equal(merged.rows, 11);
  assert.equal(read("count(usage/sign-ups.person where ai_day1 = 1 and staff = 0) / count(usage/sign-ups.person where ai_day1 >= 0 and staff = 0)", merged.text), 0);
});

test("a 1 written during the first day before this rule is emptied, and is back once the day is over", async () => {
  const person = await id("uEarly");
  const row = { person, day: "2026-12-24", channel: "tex", day1_active: "0", ref: "", ai_day1: "1", ai_minutes: "12", staff: "0" };
  const early = { userId: "uEarly", at: NOW - 60 * MINUTE, aiAt: NOW - 48 * MINUTE };
  assert.deepEqual(cells((await rowsOf({ signups: [early], firstDay: [early] }, { held: [row] })).get(person)), ["", "", "0"]);
  const over = { userId: "uEarly", at: early.at - DAY, aiAt: early.aiAt - DAY };
  assert.deepEqual(cells((await rowsOf({ signups: [over], firstDay: [over] }, { held: [{ ...row, ai_day1: "", ai_minutes: "" }] })).get(person)), ["1", "12", "0"]);
});

const heldOne = (person, at) => ({ person, day: new Date(at).toISOString().slice(0, 10), channel: "tex", day1_active: "1", ref: "", ai_day1: "1", ai_minutes: "5", staff: "0" });

test("a 1 our desktop app caused is corrected: 0 with no AI app, the AI app's own minutes with one (SUPA-347)", async () => {
  const person = await id("uDesk");
  const at = NOW - 20 * DAY;
  const run = async (entry, more = {}) => cells((await rowsOf({ firstDay: [{ userId: "uDesk", at, ...entry }] }, { held: [{ ...heldOne(person, at), ...more }] })).get(person));
  const desktopAt = at + 5 * MINUTE;
  assert.deepEqual(await run({ desktopAt }), ["0", "", "0"]);
  assert.deepEqual(await run({ desktopAt, aiAt: at + 60 * MINUTE }), ["1", "60", "0"]);
  // Once corrected it stays so, run after run.
  assert.deepEqual(await run({ desktopAt }, { ai_day1: "0", ai_minutes: "" }), ["0", "", "0"]);
  assert.deepEqual(await run({ desktopAt, aiAt: at + 60 * MINUTE }, { ai_minutes: "60" }), ["1", "60", "0"]);
});

test("a 1 the desktop app did not cause stays, though its grant is gone (SUPA-347)", async () => {
  const person = await id("uKept");
  const at = NOW - 20 * DAY;
  const run = async (entry) => cells((await rowsOf({ firstDay: [{ userId: "uKept", at, ...entry }] }, { held: [heldOne(person, at)] })).get(person));
  assert.deepEqual(await run({ desktopAt: at + 9 * MINUTE }), ["1", "5", "0"]);
  assert.deepEqual(await run({}), ["1", "5", "0"]);
});

test("a run that could not tell the desktop app apart keeps what the sheet holds and leaves a new sign-up blank (SUPA-347)", async () => {
  const at = NOW - 20 * DAY;
  const person = await id("uHeld");
  const signups = [{ userId: "uHeld", at }, { userId: "uNew", at: NOW - 2 * DAY }];
  const rows = await rowsOf({ signups, firstDay: [], firstDayCut: true }, { held: [heldOne(person, at)] });
  assert.deepEqual(cells(rows.get(person)), ["1", "5", "0"]);
  assert.deepEqual(cells(rows.get(await id("uNew"))), ["", "", "0"]);
});

test("such a run still writes the sheets, and says why this figure stood still (SUPA-347)", { skip }, async () => {
  const said = async (more) => {
    const w = await usageWorld({ exported: { ...structuredClone(EXPORT), ...more } });
    const { last } = (await arm(w, w.alice, "data/usage/about.md")).body;
    assert.equal(last.outcome, "ok");
    assert.equal((await w.usage.sheet("signups")).rows.length, 1);
    return last.said ?? "";
  };
  assert.match(await said({ firstDay: [], firstDayCut: true }), /ai_day1 and ai_minutes in sign-ups\.csv weren't updated/);
  assert.doesNotMatch(await said({}), /ai_day1/);
});
