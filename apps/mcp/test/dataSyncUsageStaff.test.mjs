/**
 * Staff in the usage sheets (SUPA-188, Sayo through Billy, 2026-12-08): every `activity.csv` row of a staff, test or
 * synthetic account is kept and marked `staff`, so Active humans (non-staff) can leave them out
 * (`src/data/sync/runUsage.js`, `apps/convex/functions/lib/staffAccounts.ts`).
 *
 * Sabotage record (temporary local edits, reverted): `usageRows` writing `staff` "0" for everyone fails "a staff
 * person's rows are marked"; reading `staff` from the held row instead of the export's list fails "a person no longer
 * staff".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { testPersonIds, usageRows, USAGE_SHEETS } from "../src/data/sync/runUsage.js";
import { deriveSearchQualityKey } from "../src/search/quality.js";
import { usagePersonId } from "../src/usage/person.js";

const KEY = await deriveSearchQualityKey("r".repeat(64), "context-usage-person-v1");
const NOW = Date.parse("2026-12-08T15:00:00Z");
const DAY = 86_400_000;

const exported = { activity: [], texts: [{ at: NOW - 60_000, userId: "uStaff", outcome: "answered" }, { at: NOW - 50_000, userId: "uBea", outcome: "answered" }], signups: [] };

test("activity.csv has a staff column, added to a sheet made before it", () => {
  assert.ok(USAGE_SHEETS.activity.columns.some((column) => column.name === "staff"));
  assert.deepEqual(USAGE_SHEETS.activity.added, ["staff"]);
});

test("a staff person's rows are marked, the ones the sheet already held included, and nobody else's", async () => {
  const staffPerson = await usagePersonId(KEY, "uStaff");
  const bea = await usagePersonId(KEY, "uBea");
  const yesterday = new Date(NOW - DAY).toISOString().slice(0, 10);
  const held = new Map([[`${yesterday}:${staffPerson}`, { id: `${yesterday}:${staffPerson}`, day: yesterday, person: staffPerson, texted: "1", wrote: "0", called: "0", staff: "" }]]);
  const staff = await testPersonIds(KEY, ["uStaff"]);
  const rows = await usageRows(exported, { key: KEY, held: { activity: held, signups: new Map() }, now: NOW, staff });
  const theirs = rows.activity.filter((row) => row.person === staffPerson);
  assert.equal(theirs.length, 2, "kept, today's and yesterday's");
  for (const row of theirs) assert.equal(row.staff, "1");
  for (const row of rows.activity.filter((row) => row.person === bea)) assert.equal(row.staff, "0");
});

test("a person no longer staff reads 0 again, and with no list everyone reads 0", async () => {
  const staffPerson = await usagePersonId(KEY, "uStaff");
  const today = new Date(NOW).toISOString().slice(0, 10);
  const held = new Map([[`${today}:${staffPerson}`, { id: `${today}:${staffPerson}`, day: today, person: staffPerson, texted: "1", wrote: "0", called: "0", staff: "1" }]]);
  const rows = await usageRows(exported, { key: KEY, held: { activity: held, signups: new Map() }, now: NOW });
  for (const row of rows.activity) assert.equal(row.staff, "0");
});
