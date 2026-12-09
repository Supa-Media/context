// An `orient` asked the workspace's object which folder does each built-in job four to six times in one call
// (gateway object overload, 2026-12-09). Where `CONTEXT_BATCH_READS` covers the workspace and the call writes
// nothing, the first answer serves the rest of the call (`http/jobsOnce.js`).
// Sabotage: drop the `readOnlyCall` check in `jobsOnce` → "a call that may write asks every time" fails. Return the
// kept answer itself instead of a copy → "each caller gets its own copy" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { jobsOnce, READ_ONLY_CALLS } from "../src/http/jobsOnce.js";
import { callOf } from "../src/mcp/mcpEntryPoint.js";

function asker(answer = { served: true, jobs: { areas: "areas", projects: "projects" } }) {
  let asks = 0;
  return { ask: async () => ((asks += 1), structuredClone(answer)), asks: () => asks };
}

test("a read-only call on a covered workspace asks the jobs once", async () => {
  const store = { batchReads: true, readOnlyCall: true };
  const { ask, asks } = asker();
  const answers = await Promise.all([jobsOnce(store, { ask: "jobs" }, ask), jobsOnce(store, { ask: "jobs" }, ask)]);
  const later = await jobsOnce(store, { ask: "jobs" }, ask);
  assert.equal(asks(), 1);
  assert.deepEqual(later, answers[0]);
  assert.deepEqual(answers[1], answers[0]);
});

test("each caller gets its own copy", async () => {
  const store = { batchReads: true, readOnlyCall: true };
  const { ask } = asker();
  const first = await jobsOnce(store, { ask: "jobs" }, ask);
  first.jobs.areas = "changed";
  assert.equal((await jobsOnce(store, { ask: "jobs" }, ask)).jobs.areas, "areas");
});

test("a call that may write asks every time", async () => {
  const store = { batchReads: true, readOnlyCall: false };
  const { ask, asks } = asker();
  await jobsOnce(store, { ask: "jobs" }, ask);
  await jobsOnce(store, { ask: "jobs" }, ask);
  assert.equal(asks(), 2);
});

test("off unless the flag covers the workspace, and other asks are never kept", async () => {
  const off = { batchReads: false, readOnlyCall: true };
  const first = asker();
  await jobsOnce(off, { ask: "jobs" }, first.ask);
  await jobsOnce(off, { ask: "jobs" }, first.ask);
  assert.equal(first.asks(), 2);
  const on = { batchReads: true, readOnlyCall: true };
  const props = asker({ served: true, props: [] });
  await jobsOnce(on, { ask: "props", paths: ["a.md"] }, props.ask);
  await jobsOnce(on, { ask: "props", paths: ["a.md"] }, props.ask);
  assert.equal(props.asks(), 2);
});

test("a failed ask is not kept", async () => {
  const store = { batchReads: true, readOnlyCall: true };
  let asks = 0;
  const failing = async () => {
    asks += 1;
    if (asks === 1) throw new Error("busy");
    return { served: true, jobs: {} };
  };
  await assert.rejects(jobsOnce(store, { ask: "jobs" }, failing));
  assert.deepEqual(await jobsOnce(store, { ask: "jobs" }, failing), { served: true, jobs: {} });
  assert.equal(asks, 2);
});

test("the read-only calls are the names the entry point gives orient, fetch and search", () => {
  for (const name of ["orient", "fetch", "search"]) assert.ok(READ_ONLY_CALLS.has(callOf({ method: "tools/call", params: { name, arguments: {} } })), name);
  assert.ok(!READ_ONLY_CALLS.has(callOf({ method: "tools/call", params: { name: "write", arguments: {} } })));
});
