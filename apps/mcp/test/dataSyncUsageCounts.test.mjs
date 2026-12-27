/**
 * The totals-only sheet (`src/data/sync/usageCounts.js`, `data/usage-counts/active.csv`). Every person here is made up.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { arm, dataObject, NOW, skip } from "./dataSyncWorld.mjs";
import { parseSheet } from "../src/sheets/csv.js";
import { activeCountRows } from "../src/data/sync/usageCounts.js";
import { DAY, usageWorld } from "./dataSyncUsageWorld.mjs";

const day = (back) => new Date(NOW - back * DAY).toISOString().slice(0, 10);
const row = (person, back, more = {}) => ({ person, day: day(back), active: "1", staff: "0", ...more });

test("totals count each person once over today and the 6 days before, staff apart", () => {
  const [counts] = activeCountRows([
    row("a", 0), row("a", 1), row("b", 6), row("s", 2, { staff: "1" }),
    row("old", 7), row("later", -1), row("caller", 0, { active: "0" }),
  ], NOW);
  assert.deepEqual([counts.day, counts.active, counts.active_non_staff], [day(0), "3", "2"]);
  assert.deepEqual(Object.keys(counts), ["day", "read_at", "active", "active_non_staff"]);
});

test("the hourly run writes totals only where the sheet was made, and nobody's id", { skip }, async () => {
  const w = await usageWorld();
  const rows = w.alice.object.store.rows;
  const id = "01900000-0000-7000-8000-000000000099";
  rows.put([
    { id: "d-counts", path: "data/usage-counts", kind: "folder", at: 40 },
    { id: "f-counts", path: "data/usage-counts/active.csv", kind: "file", at: 41, storageKey: `files/${id}.csv`, noteId: id, etag: "e-counts" },
  ]);
  await w.alice.bucket.put(`files/${id}.csv`, "");
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "ok");
  await dataObject(w, "pAlice").instance.alarm();

  const text = await (await w.alice.bucket.get(`files/${id}.csv`)).text();
  const sheet = parseSheet(text);
  assert.deepEqual(sheet.columns.map((c) => c.name), ["day", "read_at", "active", "active_non_staff"]);
  assert.equal(sheet.rows.length, 1);
  const activity = (await w.usage.sheet("activity")).rows;
  assert.ok(activity.length > 0);
  assert.equal(sheet.rows[0].active, activeCountRows(activity, NOW)[0].active);
  for (const { person } of activity) assert.ok(!text.includes(person));
});
