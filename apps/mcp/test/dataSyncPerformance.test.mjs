import assert from "node:assert/strict";
import { test } from "node:test";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { arm, dataObject, guestRules, NOW, skip, status } from "./dataSyncWorld.mjs";
import { EXPORT, USAGE_RULES, usageWorld } from "./dataSyncUsageWorld.mjs";

test("hourly performance replays by key and retains history without fabricating missing readings", { skip }, async () => {
  const hour = new Date(NOW - 3600000).toISOString();
  const row = { id: hour + ":tap:all", hour, platform: "all", action: "tap", n: 8, samples: 4, hits: 2, p50: "300", p95: "610", frozen: 1, failed: 0 };
  const exported = { ...EXPORT, performance: { rows: [row] } };
  const w = await usageWorld({ exported });
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "ok", JSON.stringify(armed.body));
  for (const next of [exported.performance, exported.performance, { rows: [] }, { error: "unavailable" }, { rows: [null] }]) {
    exported.performance = next;
    const bad = Boolean(next.error || next.rows[0] === null);
    const session = w.clock.now.toString(16).padStart(16, "0");
    exported.vitals = [{ at: w.clock.now, kind: "load", platform: "web", ms: 91, session }];
    w.clock.now += 3600000;
    await dataObject(w, "pAlice").instance.alarm();
    const { sources } = (await status(w, w.alice, ["data/usage/about.md"])).body;
    if (bad) assert.match(sources[0].line, /^Partly synced: .*Performance timings unavailable/);
    assert.ok((await w.usage.sheet("app")).rows.some((item) => item.session === session));
    const sheet = await w.usage.sheet("performance");
    assert.deepEqual(sheet.rows.map((r) => [r.hour, r.n, r.p95]), [[hour, "8", "610"]]);
  }
});

test("widening guest access during export withholds performance while other sheets finish", { skip }, async () => {
  const hour = new Date(NOW - 3600000).toISOString();
  const row = { id: hour + ":tap:all", hour, platform: "all", action: "tap", n: 8, samples: 4, hits: 2, p50: "300", p95: "610", frozen: 1, failed: 0 };
  const w = await usageWorld({ exported: { ...EXPORT, performance: { rows: [row] } }, duringExport: async (context) => {
    const client = workspaceClient(context.env, context.alice.pwid);
    const guest = guestRules(USAGE_RULES);
    await client.rules.put({ ...guest, notes: [...guest.notes, { path: "data/usage/performance.csv", visibility: "people:0123" }] }, "guest");
  } });
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "partial");
  assert.equal((await w.usage.sheet("performance")).rows.length, 0);
  assert.ok((await w.usage.sheet("activity")).rows.length);
  // On the next hour access is already wider. Do not call for private timings or stop core usage.
  w.clock.now += 3600000;
  await dataObject(w, "pAlice").instance.alarm();
  const { sources } = (await status(w, w.alice, ["data/usage/about.md"])).body;
  assert.match(sources[0].line, /^Partly synced: .*Performance sheet unavailable/);
  assert.equal(w.reads.length, 2);
  assert.equal((await w.usage.sheet("performance")).rows.length, 0);
});
