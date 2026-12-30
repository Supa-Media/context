import test from "node:test";
import assert from "node:assert/strict";
import { UsageBatch, counters, sendCounters } from "../src/usage/batch.js";
import { markPersonActive } from "../src/usage/mark.js";

const workspaceId = "workspace1";
const daily = { workspaceId, metric: "mcp.tool_call" };
const hourly = { workspaceId, metric: "mcp.calls", method: "count", userId: "alice", clientId: "app", count: 1 };
const request = (events = [daily], breakdown = [hourly]) => new Request("https://usage.invalid/batch", {
  method: "POST", body: JSON.stringify({ events, hourly: breakdown }),
});
const object = (post) => new UsageBatch({ id: { name: "usage:" + workspaceId } }, { BENCH_WORLD_CONTROL_PLANE: post });

test("ten reports become one dashboard request, keeping user, model, client and token caps separate", async () => {
  const sent = [];
  const batch = object(async (path, body) => { sent.push({ path, body }); return {}; });
  const responses = await Promise.all(Array.from({ length: 10 }, (_, i) => batch.fetch(request([daily], [
    { ...hourly, userId: i < 5 ? "alice" : "bob", model: i === 1 ? "gpt-4" : "gpt-5" },
    { ...hourly, clientId: "other", count: 10000000, method: "exact", metric: "mcp.request_tokens" },
  ]))));
  assert.ok(responses.every((response) => response.ok));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].path, "/gateway/usage");
  assert.deepEqual(sent[0].body.events, [{ ...daily, count: 10 }]);
  assert.deepEqual(sent[0].body.hourly.filter((row) => row.metric === "mcp.calls").map((row) => row.count), [4, 1, 5]);
  assert.equal(sent[0].body.hourly.filter((row) => row.clientId === "other").length, 10);
});

test("only projected dimensions cross the boundary and no mixed workspace can enqueue", async () => {
  const clean = counters([{ ...daily, text: "private" }], [{ ...hourly, path: "private" }]);
  assert.ok(!JSON.stringify(clean).includes("private"));
  assert.equal(counters([daily], [{ ...hourly, workspaceId: "elsewhere" }]), null);
  assert.equal(counters([daily], [{ ...hourly, method: "unknown" }]), null);
  assert.equal(counters([daily], Array(6).fill(hourly)), null);
  const batch = object(async () => assert.fail());
  assert.equal((await batch.fetch(request([{ ...daily, workspaceId: "elsewhere" }], []))).status, 400);
});

test("a partial burst settles on the timer and a lost acknowledgement is never replayed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  const batch = object(async () => { calls++; throw new Error("lost"); });
  const work = batch.fetch(request());
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(8100);
  assert.equal((await work).status, 503);
  t.mock.timers.tick(8100);
  assert.equal(calls, 1);
});

test("a preview never reports and a world or unbound gateway keeps its own transport", async () => {
  let calls = 0;
  const plane = { reportUsage: async () => { calls++; } };
  const disabled = { DISABLE_GATEWAY_COUNTERS: "1" };
  await sendCounters(disabled, plane, [daily]);
  assert.equal(markPersonActive({ defer: () => assert.fail() }, { actorUserId: "user" }, disabled, plane, "called"), null);
  assert.equal(calls, 0);
  await sendCounters({}, plane, [daily]);
  await sendCounters({ USAGE_BATCH: {}, BENCH_WORLD_CONTROL_PLANE: () => {} }, plane, [daily]);
  assert.equal(calls, 2);
});
