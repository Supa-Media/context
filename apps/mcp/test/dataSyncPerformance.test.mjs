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
  const exported = { ...EXPORT, activity: [...EXPORT.activity], performance: { rows: [row] } };
  const w = await usageWorld({ exported, duringExport: async (context) => {
    const client = workspaceClient(context.env, context.alice.pwid);
    const guest = guestRules(USAGE_RULES);
    await client.rules.put({ ...guest, notes: [...guest.notes, { path: "data/usage/performance.csv", visibility: "people:0123" }] }, "guest");
  } });
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "partial");
  assert.deepEqual(w.performanceReads, [true]);
  assert.equal((await w.usage.sheet("performance")).rows.length, 0);
  assert.ok((await w.usage.sheet("activity")).rows.length);
  // On the next hour access is already wider. Fresh activity still lands; private timings are not requested or written.
  exported.activity.push({ day: "2026-11-26", person: "b".repeat(16), wrote: true, called: false });
  w.clock.now += 3600000;
  await dataObject(w, "pAlice").instance.alarm();
  const { sources } = (await status(w, w.alice, ["data/usage/about.md"])).body;
  assert.match(sources[0].line, /^Partly synced: .*Performance sheet unavailable/);
  assert.equal(w.reads.length, 2);
  assert.deepEqual(w.performanceReads, [true, undefined]);
  assert.equal((await w.usage.sheet("performance")).rows.length, 0);
  assert.ok((await w.usage.sheet("activity")).rows.some((item) => item.day === "2026-11-26" && item.person === "b".repeat(16) && item.wrote === "1"));
});

test("a performance sheet open to members at the start is withheld while core sheets update", { skip }, async () => {
  const hour = new Date(NOW - 3600000).toISOString();
  const row = { id: hour + ":tap:all", hour, platform: "all", action: "tap", n: 8, samples: 4, hits: 2, p50: "300", p95: "610", frozen: 1, failed: 0 };
  const w = await usageWorld({
    exported: { ...EXPORT, performance: { rows: [row] } },
    rules: { ...USAGE_RULES, notes: [...USAGE_RULES.notes, { path: "data/usage/performance.csv", visibility: "team" }] },
  });
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "partial");
  assert.match(armed.body.last.said, /Performance sheet unavailable/);
  assert.equal(w.reads.length, 1);
  assert.deepEqual(w.performanceReads, [undefined]);
  assert.equal((await w.usage.sheet("performance")).rows.length, 0);
  assert.ok((await w.usage.sheet("activity")).rows.length);
});

test("a missing performance path is still checked owners only without stopping other sheets", { skip }, async () => {
  const w = await usageWorld({ without: ["performance"] });
  const client = workspaceClient(w.env, w.alice.pwid);
  const guest = guestRules(USAGE_RULES);
  await client.rules.put({ ...guest, notes: [...guest.notes, { path: "data/usage/performance.csv", visibility: "people:0123" }] }, "guest");
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "partial", JSON.stringify(armed.body.last));
  assert.match(armed.body.last.said, /Performance sheet unavailable/);
  assert.equal(w.reads.length, 1);
  assert.deepEqual(w.performanceReads, [undefined]);
  assert.ok((await w.usage.sheet("activity")).rows.length);
  assert.equal(await w.alice.bucket.get(`files/${w.usage.ids.performance}.csv`), null);
});
