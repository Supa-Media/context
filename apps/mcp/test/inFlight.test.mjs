/**
 * The per-isolate cap on heavy requests (`src/http/inFlight.js`, `projects/context-mcp-memory`, 2026-12-05): past the
 * cap a request waits its turn holding almost nothing, and one that waits too long is turned away, never run late.
 *
 * Sabotage record (temporary local edit, reverted): `turn()` made to always start the work at once; the limit
 * and the turned-away checks both fail.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { inFlightGate, InFlightBusy } from "../src/http/inFlight.js";

const later = () => {
  let open;
  const promise = new Promise((resolve) => (open = resolve));
  return { promise, open };
};

test("never more than the limit run at once, and the rest run in turn as others finish", async () => {
  const gate = inFlightGate(2, 5_000);
  let running = 0;
  let most = 0;
  const holds = Array.from({ length: 5 }, later);
  const runs = holds.map((hold, i) =>
    gate.run(async () => {
      running += 1;
      most = Math.max(most, running);
      await hold.promise;
      running -= 1;
      return i;
    }),
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(gate.counts(), { running: 2, waiting: 3 });
  for (const hold of holds) hold.open();
  assert.deepEqual(await Promise.all(runs), [0, 1, 2, 3, 4]);
  assert.equal(most, 2);
  assert.deepEqual(gate.counts(), { running: 0, waiting: 0 });
});

test("a request that waits past its limit is turned away and never runs", async () => {
  const gate = inFlightGate(1, 20);
  const hold = later();
  const first = gate.run(() => hold.promise);
  let ran = false;
  await assert.rejects(
    gate.run(async () => {
      ran = true;
    }),
    InFlightBusy,
  );
  hold.open();
  await first;
  assert.equal(ran, false);
  assert.equal(await gate.run(async () => "next"), "next", "the turn freed by the first is taken again");
});

test("work that throws still gives its turn back", async () => {
  const gate = inFlightGate(1, 1_000);
  await assert.rejects(gate.run(async () => {
    throw new Error("boom");
  }), /boom/);
  assert.equal(await gate.run(async () => "after"), "after");
  assert.deepEqual(gate.counts(), { running: 0, waiting: 0 });
});

test("an aborted waiter leaves the queue without running and frees nothing it did not hold", async () => {
  const gate = inFlightGate(1, 5_000);
  const hold = later();
  const first = gate.run(() => hold.promise);
  const controller = new AbortController();
  let ran = false;
  const waiting = gate.run(async () => { ran = true; }, controller.signal);
  assert.deepEqual(gate.counts(), { running: 1, waiting: 1 });
  controller.abort();
  await assert.rejects(waiting, (error) => error.name === "AbortError");
  assert.deepEqual(gate.counts(), { running: 1, waiting: 0 });
  hold.open();
  await first;
  assert.equal(ran, false);
  assert.equal(await gate.run(async () => "next"), "next");
  const already = new AbortController();
  already.abort();
  await assert.rejects(gate.run(async () => "never", already.signal), (error) => error.name === "AbortError");
  assert.deepEqual(gate.counts(), { running: 0, waiting: 0 });
});
