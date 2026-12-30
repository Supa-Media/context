import assert from "node:assert/strict";
import { test } from "node:test";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { createUsageExportMethods } from "../src/controlPlane/usageExport.js";
import { arm, dataObject, guestRules, NOW, skip, status } from "./dataSyncWorld.mjs";
import { EXPORT, USAGE_RULES, usageWorld } from "./dataSyncUsageWorld.mjs";

const about = "data/usage/about.md";
const path = "data/usage/daily-writes.csv";
const day = new Date(NOW - 86400000).toISOString().slice(0, 10);
const dailyWrites = { rows: [{ day, reads: 400, writes: 1000000 }] };

test("only the optional flag asks for the daily account totals", async () => {
  const plane = createUsageExportMethods({ post: (_, body) => body });
  assert.deepEqual(await plane.usageExport(1), { since: 1 });
  assert.deepEqual(await plane.usageExport(1, undefined, undefined, false, undefined, false, true), { since: 1, dailyWrites: true });
});

test("daily writes replay by UTC day, revise a count and never turn a missing or invalid report into zero", { skip }, async () => {
  const exported = { ...EXPORT, dailyWrites };
  const w = await usageWorld({ exported });
  const armed = await arm(w, w.alice, about);
  assert.equal(armed.body.last.outcome, "ok");
  assert.deepEqual(w.writeReads, [true]);
  assert.deepEqual(w.performanceReads, [undefined]);
  assert.equal((await w.usage.sheet("dailyWrites")).rows[0].writes, "1000000");
  assert.equal((await w.usage.sheet("dailyWrites")).rows[0].reads, "400");
  for (const next of [{ rows: [{ day, reads: 480, writes: 999999 }] }, { rows: [] }, { rows: [{ day, writes: -1 }] }, undefined]) {
    exported.dailyWrites = next;
    w.clock.now += 3600000;
    await dataObject(w, "pAlice").instance.alarm();
    const { sources } = (await status(w, w.alice, [about])).body;
    if (next?.rows[0]?.writes !== 999999) assert.match(sources[0].line, /^Partly synced: .*Daily writes/);
    assert.deepEqual((await w.usage.sheet("dailyWrites")).rows.map((r) => [r.day, r.writes]), [[day, "999999"]]);
  }
});

test("guest access widening while reading counts withholds the write and the next export", { skip }, async () => {
  const w = await usageWorld({ exported: { ...EXPORT, dailyWrites }, duringExport: async (context) => {
    const guest = guestRules(USAGE_RULES);
    await workspaceClient(context.env, context.alice.pwid).rules.put({ ...guest, notes: [...guest.notes, { path, visibility: "people:0123" }] }, "guest");
  } });
  assert.equal((await arm(w, w.alice, about)).body.last.outcome, "partial");
  w.clock.now += 3600000;
  await dataObject(w, "pAlice").instance.alarm();
  assert.deepEqual(w.writeReads, [true, undefined]);
  assert.equal((await w.usage.sheet("dailyWrites")).rows.length, 0);
  assert.ok((await w.usage.sheet("activity")).rows.length);
});

test("member-open daily writes path never asks for counts, even if missing", { skip }, async () => {
  for (const without of [[], ["dailyWrites"]]) {
    const w = await usageWorld({ exported: { ...EXPORT, dailyWrites }, without, rules: { ...USAGE_RULES, notes: [...USAGE_RULES.notes, { path, visibility: "team" }] } });
    assert.equal((await arm(w, w.alice, about)).body.last.outcome, "partial");
    assert.deepEqual(w.writeReads, [undefined]);
    assert.ok((await w.usage.sheet("activity")).rows.length);
  }
});

test("the cycle resets on the 20th, estimates excess operations, revises dependent dates and leaves gaps unknown", async () => {
  const { operationTotals } = await import("../src/data/sync/usageAppSheets.js");
  const at = (day, writes, reads) => ({ day, writes: String(writes), reads: String(reads) });
  const rows = [at("2026-11-19", 20, 100), at("2026-11-20", 50000000, 25000000000), at("2026-11-21", 1000000, 2000000), at("2026-11-23", 1, 3)];
  assert.deepEqual(operationTotals([], rows).map(r => r.overage), ["", "0", "1.002", ""]);
  const revised = operationTotals(rows, [at("2026-11-20", 0, 0), at("2026-11-22", 5, 7)]);
  assert.equal(revised.find(r => r.day === "2026-11-21").overage, "0");
  assert.equal(revised.find(r => r.day === "2026-11-23").cyclewrites, "1000006");
  assert.equal(revised.find(r => r.day === "2026-11-23").cyclereads, "2000010");
  assert.equal(operationTotals([{ day: "2026-11-20", writes: "1" }], [rows[2]])[1].overage, "");
});

test("source dates match trimmed sheet keys and ambiguous dates are refused", async () => {
  const { operationTotals } = await import("../src/data/sync/usageAppSheets.js");
  const held = { day: "2026-11-20 ", writes: "42", reads: "20" };
  const corrected = { day: "2026-11-20", writes: "99999", reads: "22" };
  const rows = operationTotals([held], [corrected]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].cyclewrites, "99999");
  assert.throws(() => operationTotals([held, corrected], []), /Duplicate/);
});

test("missing historical inputs clear previous estimates including that day", async () => {
  const { operationTotals } = await import("../src/data/sync/usageAppSheets.js");
  const history = [{ day: "2026-11-20", writes: "50000001", reads: "", cyclewrites: "50000001", cyclereads: "5000", overage: "0.000001" }];
  const rows = operationTotals(history, [{ day: "2026-11-21", writes: "1", reads: "9" }]);
  assert.deepEqual(rows.map(({ cyclewrites, cyclereads, overage }) => [cyclewrites, cyclereads, overage]), [["", "", ""], ["", "", ""]]);
  assert.equal(rows[0].writes, "50000001");
});
