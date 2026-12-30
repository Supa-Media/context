import assert from "node:assert/strict";
import { test } from "node:test";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { createUsageExportMethods } from "../src/controlPlane/usageExport.js";
import { arm, dataObject, guestRules, NOW, skip, status } from "./dataSyncWorld.mjs";
import { EXPORT, USAGE_RULES, usageWorld } from "./dataSyncUsageWorld.mjs";

const about = "data/usage/about.md";
const path = "data/usage/daily-writes.csv";
const day = new Date(NOW - 86400000).toISOString().slice(0, 10);
const dailyWrites = { rows: [{ day, writes: 1000000 }] };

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
  for (const next of [{ rows: [{ day, writes: 999999 }] }, { rows: [] }, { rows: [{ day, writes: -1 }] }, undefined]) {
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
