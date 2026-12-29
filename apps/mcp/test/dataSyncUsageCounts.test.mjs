/**
 * The totals-only sheet (`src/data/sync/usageCounts.js`, `data/usage-counts/active.csv`). Every person here is made up.
 *
 * Sabotage record (temporary local edits, reverted):
 * 1. `activeCountRows` returning only today's row: "a missed day is written on a later run" fails.
 * 2. `writeActiveCounts` overwriting `read_at` every run: "an unchanged run writes nothing" fails on the new put.
 * 3. `writeActiveCounts` not recomputing past days from the rows held: "a corrected past row is reconciled" fails.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { arm, audits, dataNamespace, dataObject, NOW, skip, status } from "./dataSyncWorld.mjs";
import { R2Store } from "../src/store/r2.js";
import { parseSheet } from "../src/sheets/csv.js";
import { activeCountRows } from "../src/data/sync/usageCounts.js";
import { DAY, EXPORT, KEY, usageWorld } from "./dataSyncUsageWorld.mjs";

const day = (back) => new Date(NOW - back * DAY).toISOString().slice(0, 10);
const row = (person, back, more = {}) => ({ person, day: day(back), active: "1", staff: "0", ...more });
const COUNT_ID = "01900000-0000-7000-8000-000000000099";
const COUNTS_PATH = "data/usage-counts/active.csv";
const AT = "2026-11-25T12:30:00Z";

test("totals for every day held: that day and the 6 before, staff apart, future days left out", () => {
  const rows = activeCountRows([
    row("a", 0), row("a", 1), row("b", 6), row("s", 2, { staff: "1" }),
    row("old", 7), row("later", -1), row("caller", 0, { active: "0" }),
  ], NOW);
  assert.deepEqual(rows.map((counts) => [counts.day, counts.active, counts.active_non_staff]), [
    [day(7), "1", "1"],
    [day(6), "2", "2"],
    [day(2), "3", "2"],
    [day(1), "4", "3"],
    [day(0), "3", "2"],
  ]);
  for (const counts of rows) {
    assert.deepEqual(Object.keys(counts), ["day", "read_at", "active", "active_non_staff"]);
    assert.equal(counts.read_at, AT);
  }
  // A held day whose last activity rows have gone is still reconciled, not left stale.
  const held = [{ day: day(10), read_at: "2026-11-20T00:00:00Z", active: "5", active_non_staff: "5" }];
  const reconciled = activeCountRows([row("a", 0)], NOW, held);
  assert.deepEqual(reconciled.find((counts) => counts.day === day(10)), { day: day(10), read_at: AT, active: "0", active_non_staff: "0" });
  assert.equal(reconciled.some((counts) => counts.day === day(-1)), false);
});

async function countsWorld(exported = structuredClone(EXPORT)) {
  const w = await usageWorld({ exported });
  w.alice.object.store.rows.put([
    { id: "d-counts", path: "data/usage-counts", kind: "folder", at: 40 },
    { id: "f-counts", path: COUNTS_PATH, kind: "file", at: 41, storageKey: `files/${COUNT_ID}.csv`, noteId: COUNT_ID, etag: "e-counts" },
  ]);
  await w.alice.bucket.put(`files/${COUNT_ID}.csv`, "");
  w.countsKey = `files/${COUNT_ID}.csv`;
  w.counts = async () => parseSheet((await (await w.alice.bucket.get(w.countsKey))?.text()) ?? "");
  return w;
}

const totalsOf = async (w) => (await w.counts()).rows.map((r) => [r.day, r.active, r.active_non_staff]);

test("the hourly run writes totals only where the sheet was made, and nobody's id", { skip }, async () => {
  const w = await countsWorld();
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "ok");

  const text = await (await w.alice.bucket.get(w.countsKey)).text();
  const sheet = parseSheet(text);
  assert.deepEqual(sheet.columns.map((c) => c.name), ["day", "read_at", "active", "active_non_staff"]);
  assert.deepEqual(sheet.rows.map((r) => r.day), ["2026-11-24", "2026-11-25"]);
  const activity = (await w.usage.sheet("activity")).rows;
  const expected = activeCountRows(activity, NOW).find((counts) => counts.day === day(0));
  assert.deepEqual([sheet.rows.at(-1).active, sheet.rows.at(-1).active_non_staff], [expected.active, expected.active_non_staff]);
  for (const { person } of activity) assert.ok(!text.includes(person));
});

test("a missed day is written on a later run", { skip }, async () => {
  const exported = structuredClone(EXPORT);
  const w = await countsWorld(exported);
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "ok");
  assert.deepEqual(await totalsOf(w), [["2026-11-24", "1", "1"], ["2026-11-25", "2", "2"]]);
  // No run happened on 2026-11-26; the next one two days later fills both days it now holds.
  exported.activity.push({ day: "2026-11-26", person: "bbbbbbbbbbbbbbbb", wrote: true, called: false });
  exported.activity.push({ day: "2026-11-27", person: "cccccccccccccccc", wrote: true, called: false });
  w.clock.now = NOW + 2 * DAY;
  await dataObject(w, "pAlice").instance.alarm();
  assert.deepEqual(await totalsOf(w), [
    ["2026-11-24", "1", "1"],
    ["2026-11-25", "2", "2"],
    ["2026-11-26", "3", "3"],
    ["2026-11-27", "4", "4"],
  ]);
});

test("a failed last run leaves the missed day for the next run to fill", { skip }, async () => {
  const exported = structuredClone(EXPORT);
  const w = await usageWorld();
  let down = false;
  w.env.DATA_SYNC = w.data = dataNamespace({ env: w.env }, {
    now: () => w.clock.now,
    personKey: KEY,
    usageExport: async () => {
      if (down) throw new Error("down");
      return structuredClone(exported);
    },
    openStore: (answer) => new R2Store(w.buckets.get(answer.binding.workspaceId)),
  });
  w.alice.object.store.rows.put([
    { id: "d-counts", path: "data/usage-counts", kind: "folder", at: 40 },
    { id: "f-counts", path: COUNTS_PATH, kind: "file", at: 41, storageKey: `files/${COUNT_ID}.csv`, noteId: COUNT_ID, etag: "e-counts" },
  ]);
  await w.alice.bucket.put(`files/${COUNT_ID}.csv`, "");
  w.countsKey = `files/${COUNT_ID}.csv`;
  w.counts = async () => parseSheet((await (await w.alice.bucket.get(w.countsKey))?.text()) ?? "");

  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "ok");
  exported.activity.push({ day: "2026-11-26", person: "bbbbbbbbbbbbbbbb", wrote: true, called: false });
  down = true;
  w.clock.now = NOW + DAY;
  await dataObject(w, "pAlice").instance.alarm();
  assert.equal((await w.counts()).rows.some((r) => r.day === "2026-11-26"), false);
  down = false;
  w.clock.now = NOW + DAY + 3_600_000;
  await dataObject(w, "pAlice").instance.alarm();
  assert.deepEqual((await w.counts()).rows.map((r) => [r.day, r.active, r.active_non_staff]).find(([d]) => d === "2026-11-26"), ["2026-11-26", "3", "3"]);
});

test("a cut export's partial row is put right by the next full run", { skip }, async () => {
  const exported = structuredClone(EXPORT);
  const w = await countsWorld(exported);
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "ok");
  const full = [{ day: "2026-11-26", person: "bbbbbbbbbbbbbbbb", wrote: true, called: false }, { day: "2026-11-26", person: "cccccccccccccccc", wrote: true, called: false }];
  // The export is cut: it carries one of the day's two people, and the run says it failed.
  exported.activity.push(full[0]);
  exported.cut = true;
  w.clock.now = NOW + DAY;
  await dataObject(w, "pAlice").instance.alarm();
  assert.equal((await status(w, w.alice, ["data/usage/about.md"])).body.sources[0].last.outcome, "failed");
  const partial = (await w.counts()).rows.find((r) => r.day === "2026-11-26");
  assert.deepEqual([partial.active, partial.active_non_staff], ["3", "3"]);
  // The next full run reads the rest and rewrites that day.
  exported.activity = [...EXPORT.activity, ...full];
  exported.cut = false;
  w.clock.now = NOW + DAY + 3_600_000;
  await dataObject(w, "pAlice").instance.alarm();
  const fixed = (await w.counts()).rows.find((r) => r.day === "2026-11-26");
  assert.deepEqual([fixed.active, fixed.active_non_staff], ["4", "4"]);
  assert.notEqual(fixed.read_at, partial.read_at);
});

test("a corrected past row is reconciled (staff re-mark, test account dropped), and untouched rows keep read_at", { skip }, async () => {
  const exported = structuredClone(EXPORT);
  exported.staffPeople = ["uBea"];
  const w = await countsWorld(exported);
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "ok");
  assert.deepEqual(await totalsOf(w), [["2026-11-24", "1", "1"], ["2026-11-25", "2", "1"]]);
  const first = Object.fromEntries((await w.counts()).rows.map((r) => [r.day, r]));
  // Bea is no longer staff: yesterday's row gains back the non-staff person, and only that row's read_at moves.
  exported.staffPeople = [];
  w.clock.now = NOW + 3_600_000;
  await dataObject(w, "pAlice").instance.alarm();
  assert.deepEqual(await totalsOf(w), [["2026-11-24", "1", "1"], ["2026-11-25", "2", "2"]]);
  let now = Object.fromEntries((await w.counts()).rows.map((r) => [r.day, r]));
  assert.equal(now["2026-11-24"].read_at, first["2026-11-24"].read_at);
  assert.notEqual(now["2026-11-25"].read_at, first["2026-11-25"].read_at);
  // Bea becomes a test account: her past day is dropped from the totals too.
  exported.testPeople = ["uBea"];
  w.clock.now = NOW + 2 * 3_600_000;
  await dataObject(w, "pAlice").instance.alarm();
  assert.deepEqual(await totalsOf(w), [["2026-11-24", "1", "1"], ["2026-11-25", "1", "1"]]);
});

test("an unchanged run writes nothing: no put and no audit entry for the totals sheet", { skip }, async () => {
  const w = await countsWorld();
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "ok");
  const before = w.alice.bucket.objects.get(w.countsKey).etag;
  const auditsFor = () => audits(w.alice).filter((entry) => (entry.paths ?? []).includes(COUNTS_PATH)).length;
  const auditsBefore = auditsFor();
  let puts = 0;
  const put = w.alice.bucket.put.bind(w.alice.bucket);
  w.alice.bucket.put = async (key, value, options) => {
    if (key === w.countsKey) puts += 1;
    return put(key, value, options);
  };
  w.clock.now = NOW + 3_600_000;
  await dataObject(w, "pAlice").instance.alarm();
  assert.equal(puts, 0);
  assert.equal(w.alice.bucket.objects.get(w.countsKey).etag, before);
  assert.equal(auditsFor(), auditsBefore);
  for (const counts of (await w.counts()).rows) assert.equal(counts.read_at, AT);
});
