import test from "node:test";
import assert from "node:assert/strict";
import { UsageBatch, counters, sendCounters } from "../src/usage/batch.js";
import { markPersonActive } from "../src/usage/mark.js";
import { FAMILY_COUNTERS, USAGE_COLUMNS, WORKSPACE_COUNTERS } from "../../../packages/shared/src/usageMetrics.cjs";
import { countPersonDay, countUsage } from "../src/usage/points.js";

const workspaceId = "workspace1";
const daily = { workspaceId, metric: "mcp.tool_call" };
const hourly = { workspaceId, metric: "mcp.calls", method: "count", userId: "alice", clientId: "app", count: 1 };
const request = (breakdown = [hourly]) => new Request("https://usage.invalid/batch", {
  method: "POST", body: JSON.stringify({ hourly: breakdown }),
});
const storage = (kept = new Map()) => ({ get: async (key) => kept.get(key), put: async (key, value) => void kept.set(key, value) });
const object = (post, held = storage()) => new UsageBatch({ id: { name: "usage:" + workspaceId }, storage: held }, { BENCH_WORLD_CONTROL_PLANE: post });

test("ten reports become one dashboard request, keeping user, model, client and token caps separate", async () => {
  const sent = [];
  const batch = object(async (path, body) => { sent.push({ path, body }); return {}; });
  const responses = await Promise.all(Array.from({ length: 10 }, (_, i) => batch.fetch(request([
    { ...hourly, userId: i < 5 ? "alice" : "bob", model: i === 1 ? "gpt-4" : "gpt-5" },
    { ...hourly, clientId: "other", count: 10000000, method: "exact", metric: "mcp.request_tokens" },
  ]))));
  assert.ok(responses.every((response) => response.ok));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].path, "/gateway/usage");
  assert.deepEqual(sent[0].body.hourly.filter((row) => row.metric === "mcp.calls").map((row) => row.count), [4, 1, 5]);
  assert.equal(sent[0].body.hourly.filter((row) => row.clientId === "other").length, 10);
});

test("only projected dimensions cross the boundary and no mixed workspace can enqueue", async () => {
  const clean = counters([{ ...hourly, path: "private" }]);
  assert.ok(!JSON.stringify(clean).includes("private"));
  assert.equal(counters([hourly, { ...hourly, workspaceId: "elsewhere" }]), null);
  assert.equal(counters([{ ...hourly, method: "unknown" }]), null);
  assert.equal(counters(Array(6).fill(hourly)), null);
  const batch = object(async () => assert.fail());
  assert.equal((await batch.fetch(request([{ ...hourly, workspaceId: "elsewhere" }]))).status, 400);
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

test("a workspace nothing is kept for is asked about once an hour, by a restarted object too, and a kept one every time", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  let calls = 0;
  let answer = { applied: 0, kept: false };
  const post = async () => { calls++; return answer; };
  const held = storage();
  const burst = async (batch) => (await Promise.all(Array.from({ length: 10 }, () => batch.fetch(request())))).every((response) => response.status === 204);
  const batch = object(post, held);
  assert.ok(await burst(batch));
  assert.ok(await burst(batch));
  assert.ok(await burst(object(post, held)));
  assert.equal(calls, 1);
  t.mock.timers.tick(3600000);
  answer = { applied: 1 };
  assert.ok(await burst(batch));
  assert.ok(await burst(batch));
  assert.equal(calls, 3);
});

test("an unreadable storage still sends", async () => {
  let calls = 0;
  const batch = object(async () => { calls++; return { applied: 1 }; }, { get: async () => { throw new Error("storage"); }, put: async () => {} });
  const responses = await Promise.all(Array.from({ length: 10 }, () => batch.fetch(request())));
  assert.ok(responses.every((response) => response.ok));
  assert.equal(calls, 1);
});

const dataset = (points) => ({ writeDataPoint: ({ indexes, blobs, doubles }) => points.push([...indexes, ...blobs, ...doubles]) });
test("a counter keeps its column for good: history is read by place, so a new one goes at the end", () => {
  assert.deepEqual(USAGE_COLUMNS.slice(0, 7), ["mcp.tool_call", "mcp.session", "search.query", "note.write", "mcp.request_tokens", "mcp.response_tokens", "mcp.calls"]);
  assert.deepEqual([...USAGE_COLUMNS].sort(), [...WORKSPACE_COUNTERS, ...FAMILY_COUNTERS].sort());
});

/** What a gateway writes to Analytics Engine, as `[index, blob, ...numbers]`, the numbers in `USAGE_COLUMNS`' order. */
const counted = () => {
  const points = [];
  return { points, env: { USAGE_COUNTS: dataset(points), USAGE_PEOPLE: dataset(points) } };
};

test("a call is one point with every count in it, by client family, the client's name in none", async () => {
  const { points, env } = counted();
  const plane = { reportUsage: async () => {} };
  await sendCounters(env, plane, [daily, { workspaceId, metric: "search.query" }], [
    { ...hourly, metric: "mcp.request_tokens", method: "estimated", count: 12 },
    { ...hourly, metric: "mcp.failed_calls" },
    { ...hourly, metric: "mcp.images", count: 2 },
  ], "Claude for alice@example.invalid");
  // tool calls, sessions, searches, writes, tokens in, tokens out, calls.
  assert.deepEqual(points, [[workspaceId, "claude", 1, 0, 1, 0, 12, 0, 1]]);
  // A move counts both workspaces, one point each.
  points.length = 0;
  await sendCounters(env, plane, [daily, { ...daily, workspaceId: "workspace2" }], [hourly], "Cursor");
  assert.deepEqual(points, [[workspaceId, "other", 1, 0, 0, 0, 0, 0, 1], ["workspace2", "other", 1, 0, 0, 0, 0, 0, 0]]);
});

test("a counter off the list, or with no workspace, writes nothing", async () => {
  const { points, env } = counted();
  countUsage(env, workspaceId, new Map([["search.query:how do I fix it", 1]]));
  countUsage(env, "not a workspace", new Map([["mcp.tool_call", 1]]));
  countUsage(env, workspaceId, new Map([["mcp.tool_call", 0], ["mcp.calls", Number.NaN]]));
  countPersonDay(env, "user_alice", "called");
  countPersonDay(env, "0123456789abcdef", "texted");
  assert.deepEqual(points, []);
  countUsage(env, workspaceId, new Map([["mcp.calls", 1]]), "Claude for alice");
  assert.deepEqual(points, [[workspaceId, "", 0, 0, 0, 0, 0, 0, 1]]);
});

test("a preview never reports, and a world keeps its own transport and writes no point", async () => {
  let calls = 0;
  const plane = { reportUsage: async () => { calls++; } };
  const { points, env } = counted();
  const disabled = { ...env, DISABLE_GATEWAY_COUNTERS: "1" };
  await sendCounters(disabled, plane, [daily], [hourly]);
  assert.equal(markPersonActive({ defer: () => assert.fail() }, { actorUserId: "user" }, disabled, "called"), null);
  assert.equal(calls, 0);
  await sendCounters({ ...env, USAGE_BATCH: {}, BENCH_WORLD_CONTROL_PLANE: () => {} }, plane, [daily], [hourly]);
  assert.equal(calls, 1);
  assert.deepEqual(points, []);
  await sendCounters(env, plane, [daily], [hourly]);
  assert.equal(calls, 2);
  // Nothing left for the control plane where there is no breakdown.
  await sendCounters(env, plane, [daily]);
  assert.equal(calls, 2);
});
