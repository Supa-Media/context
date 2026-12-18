import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { RESTART_RETRY_DELAYS_MS, restartRetryOn, work } from "../src/work.mjs";
import { restartRetryOf } from "../src/scripts.js";

// SUPA-242, piece 4: a deploy restarts the gateway's workspace objects, and a run whose first or last inbox read
// landed in that window ended as exit 75 ("inbox unavailable"). Those reads now wait the restart out. Fake data only.

const task = { id: "a", version: "1", kind: "doc", note: "a.md", disposition: "actionable" };
const page = { snapshot: "s1", total: 1, tasks: [task] };
const restarted = () => Object.assign(Error("Check-in failed"), { status: 503 });

function setup(t, value = "1") {
  const dir = mkdtempSync(join(tmpdir(), "restart-retry-"));
  mkdirSync(join(dir, "inbox"));
  const prior = { switch: process.env.RESTART_RETRY, slow: process.env.SLOW_INBOX_READ };
  process.env.RESTART_RETRY = value;
  delete process.env.SLOW_INBOX_READ;
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
    if (prior.switch === undefined) delete process.env.RESTART_RETRY;
    else process.env.RESTART_RETRY = prior.switch;
    if (prior.slow !== undefined) process.env.SLOW_INBOX_READ = prior.slow;
  });
  const waits = [];
  return { dir, waits, sleep: async (ms) => { waits.push(ms); } };
}

test("the waits ride out a deploy: about 23 seconds, bounded", () => {
  assert.deepEqual([...RESTART_RETRY_DELAYS_MS], [1000, 2000, 4000, 8000, 8000]);
  assert.ok(RESTART_RETRY_DELAYS_MS.reduce((a, b) => a + b) <= 30_000);
});

test("the start read survives a restart instead of ending the run", async (t) => {
  const { dir, waits, sleep } = setup(t);
  let calls = 0;
  const call = async () => { calls++; if (calls <= 3) throw restarted(); return page; };
  assert.equal(await work(dir, call, ["start"], { sleep }), "pending");
  assert.equal(calls, 4);
  assert.deepEqual(waits, [1000, 2000, 4000]);
  assert.deepEqual((await work(dir, call, ["overview"])).map((row) => row.claim), ["a:1"]);
});

test("the end read survives a dropped connection and finishes clean", async (t) => {
  const { dir, waits, sleep } = setup(t);
  await work(dir, async () => ({ snapshot: "s0", total: 0, tasks: [] }), ["start"]);
  let calls = 0;
  const call = async () => {
    calls++;
    if (calls <= 5) throw Object.assign(new TypeError("fetch failed"));
    return { snapshot: "s2", total: 0, tasks: [] };
  };
  assert.equal(await work(dir, call, ["end"], { sleep }), "idle");
  assert.equal(calls, 6);
  // Four quick tries first (100, 200, 400 ms), then the first two restart waits.
  assert.deepEqual(waits, [100, 200, 400, 1000, 2000]);
});

test("a restart that outlasts every wait still fails, so the run still ends as exit 75", async (t) => {
  const { dir, waits, sleep } = setup(t);
  let calls = 0;
  await assert.rejects(work(dir, async () => { calls++; throw restarted(); }, ["start"], { sleep }));
  assert.equal(calls, 1 + RESTART_RETRY_DELAYS_MS.length);
  assert.deepEqual(waits, [...RESTART_RETRY_DELAYS_MS]);
  let ends = 0;
  assert.equal(await work(dir, async () => { ends++; throw restarted(); }, ["end"], { sleep }), "pending");
  assert.equal(ends, 4 + RESTART_RETRY_DELAYS_MS.length);
  assert.equal(readFileSync(join(dir, "inbox-stage"), "utf8"), "end");
  assert.equal(readFileSync(join(dir, "inbox-error"), "utf8"), "http-503");
});

test("a failure no restart causes fails at once", async (t) => {
  const { dir, waits, sleep } = setup(t);
  for (const failure of [
    Object.assign(Error("Check-in failed"), { status: 403 }),
    Object.assign(Error("Check-in failed"), { status: 429 }),
    Object.assign(Error(), { name: "TimeoutError" }),
    Error("Invalid task"),
  ]) {
    let calls = 0;
    await assert.rejects(work(dir, async () => { calls++; throw failure; }, ["start"], { sleep }));
    assert.equal(calls, 1);
  }
  assert.deepEqual(waits, []);
});

test("an in-run refresh does not wait out a restart", async (t) => {
  const { dir, waits, sleep } = setup(t);
  await work(dir, async () => page, ["start"]);
  let calls = 0;
  await assert.rejects(work(dir, async () => { calls++; throw restarted(); }, ["refresh"], { sleep }));
  assert.equal(calls, 2);
  assert.deepEqual(waits, [100]);
});

test("RESTART_RETRY=0 turns it off: the first failed read fails the start", async (t) => {
  const { dir, waits, sleep } = setup(t, "0");
  let calls = 0;
  await assert.rejects(work(dir, async () => { calls++; throw restarted(); }, ["start"], { sleep }));
  assert.equal(calls, 1);
  assert.deepEqual(waits, []);
});

test("the switch is on unless the Worker's variable says 0 or off", () => {
  assert.equal(restartRetryOn(undefined), true);
  assert.equal(restartRetryOn("1"), true);
  assert.equal(restartRetryOn("0"), false);
  for (const [value, sent] of [[undefined, "1"], ["1", "1"], ["true", "1"], ["0", "0"], ["off", "0"]]) assert.equal(restartRetryOf(value), sent);
});
