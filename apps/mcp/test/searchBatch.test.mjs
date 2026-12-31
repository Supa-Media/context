import test from "node:test";
import assert from "node:assert/strict";
import { UsageBatch } from "../src/usage/batch.js";
import { attachChangeReporters } from "../src/controlPlane/changeReporters.js";
import { sendTiming } from "../src/usage/searchBatch.js";

const workspaceId = "workspace1";
const row = { workspaceId, answeredBy: "fast", found: true, ms: 12 };
const object = (post) => new UsageBatch({ id: { name: "usage:" + workspaceId } }, { BENCH_WORLD_CONTROL_PLANE: post });
function envOf(batch) {
  return { USAGE_BATCH: {
    idFromName: name => name,
    get(name) {
      assert.equal(name, "usage:" + workspaceId);
      return { fetch: (url, options) => batch.fetch(new Request(url, options)) };
    },
  } };
}

test("ten deferred workspace timings reach the dashboard in one request without any search text", async () => {
  const sent = [];
  const batch = object(async (path, body) => { sent.push({ path, body }); return {}; });
  const work = [];
  const store = { defer: task => work.push(task) };
  attachChangeReporters(store, workspaceId, {}, { searchEnv: envOf(batch) });
  for (let i = 0; i < 10; i++) store.reportSearchTiming({
    ...row, ms: i, surface: "app", query: "private", refresh: "found",
    refreshWork: { touched: 1, removed: 0, pending: 0, truncated: false, path: "private" },
  });
  await Promise.all(work);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].path, "/gateway/search-timing");
  const { more, ...first } = sent[0].body;
  assert.equal(first.workspaceId, workspaceId);
  assert.deepEqual([first, ...more].map(r => r.ms), Array.from({ length: 10 }, (_, i) => i));
  assert.equal(more[0].surface, "app");
  assert.equal(more[0].refreshWork.touched, 1);
  assert.ok(!JSON.stringify(sent).includes("private"));
});

test("partial bursts flush once, without replay after a lost acknowledgement", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  const batch = object(async () => { calls++; throw new Error("lost"); });
  const pending = assert.rejects(sendTiming(envOf(batch), {}, row));
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(8100);
  await pending;
  t.mock.timers.tick(8100);
  assert.equal(calls, 1);
});

test("refuse cross-workspace reports, and never queue a paired timing or a sandbox report", async () => {
  const batch = object(async () => assert.fail());
  for (const body of [{ ...row, workspaceId: "other" }, { ...row, actor: "abcdef1234567890" }]) {
    const response = await batch.fetch(new Request("https://usage.invalid/search", { method: "POST", body: JSON.stringify(body) }));
    assert.equal(response.status, 400);
  }
  const sent = [];
  const plane = { reportSearchTiming: report => sent.push(report) };
  const paired = { ...row, actor: "abcdef1234567890", who: "ai", hits: [] };
  await sendTiming(envOf(batch), plane, paired);
  await sendTiming({ ...envOf(batch), BENCH_WORLD_CONTROL_PLANE: () => {} }, plane, row);
  await sendTiming({}, plane, row);
  await sendTiming({ ...envOf(batch), DISABLE_GATEWAY_COUNTERS: "1" }, plane, row);
  assert.deepEqual(sent, [paired, row, row]);
});
