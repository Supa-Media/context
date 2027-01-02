/**
 * Turns at heavy work whose caller may hang up (`src/http/turns.js`).
 *
 * Sabotage record (temporary local edits, reverted): the renewal taken out fails "keeps its turn"; `forgetDead` made
 * to do nothing fails both hang-up tests; the line left out of `mayStart` fails "in the order they came".
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { leasedTurns } from "../src/http/turns.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const forever = () => new Promise(() => {});

/** Timers that stop firing for whoever was given them before `hangUp()`, as a Worker's do when its caller leaves. */
function requests() {
  let living = { gone: false };
  const ifLiving = (run) => {
    const mine = living;
    return () => mine.gone || run();
  };
  return {
    timers: {
      setTimeout: (run, ms) => setTimeout(ifLiving(run), ms),
      setInterval: (run, ms) => setInterval(ifLiving(run), ms).unref(),
      clearInterval,
    },
    hangUp() {
      living.gone = true;
      living = { gone: false };
    },
  };
}

test("no more than the limit run at once, and everybody gets a turn in the order they came", async () => {
  const turns = leasedTurns({ limit: 3, waitMs: 5_000 });
  const started = [];
  let [running, most] = [0, 0];
  const all = Array.from({ length: 12 }, (_, at) => turns.run(async () => {
    started.push(at);
    most = Math.max(most, (running += 1));
    await sleep(5);
    running -= 1;
    return at;
  }));
  assert.deepEqual(turns.counts(), { running: 3, waiting: 9 });
  assert.deepEqual(await Promise.all(all), Array.from({ length: 12 }, (_, at) => at));
  assert.equal(most, 3);
  assert.deepEqual(started, Array.from({ length: 12 }, (_, at) => at));
  assert.deepEqual(turns.counts(), { running: 0, waiting: 0 });
});

test("somebody new does not pass the line when a turn comes free", async () => {
  const turns = leasedTurns({ limit: 1, waitMs: 5_000 });
  const started = [];
  const first = turns.run(() => sleep(10));
  const waiting = turns.run(async () => void started.push("waiting"));
  await first;
  const late = turns.run(async () => void started.push("new"));
  await Promise.all([waiting, late]);
  assert.deepEqual(started, ["waiting", "new"]);
});

test("one that waits too long is told so and never runs", async () => {
  const turns = leasedTurns({ limit: 1, waitMs: 60 });
  const first = turns.run(() => sleep(200));
  let ran = false;
  assert.equal(await turns.run(async () => (ran = true)), null);
  assert.deepEqual(turns.counts(), { running: 1, waiting: 0 });
  await first;
  assert.equal(ran, false);
  assert.equal(await turns.run(async () => "next"), "next");
});

test("turns whose callers hung up are somebody else's once the lease is over", async () => {
  const { timers, hangUp } = requests();
  const turns = leasedTurns({ limit: 2, waitMs: 20, leaseMs: 1_000, timers });
  void turns.run(forever);
  void turns.run(forever);
  hangUp();
  assert.equal(await turns.run(async () => "early"), null);
  await sleep(1_050);
  assert.deepEqual(turns.counts(), { running: 0, waiting: 0 });
  assert.equal(await turns.run(async () => "later"), "later");
});

test("a place in the line whose caller hung up is given up in about a second, however long a turn's lease", async () => {
  const { timers, hangUp } = requests();
  const turns = leasedTurns({ limit: 1, waitMs: 2_000, leaseMs: 60_000, timers });
  let finish;
  const first = turns.run(() => new Promise((resolve) => (finish = resolve)));
  void turns.run(async () => assert.fail("a dead request never runs"));
  hangUp();
  finish();
  await first;
  assert.equal(await turns.run(async () => "after"), "after");
});

test("work that runs far past the lease keeps its turn while its caller is there", async () => {
  const turns = leasedTurns({ limit: 1, waitMs: 100, leaseMs: 1_000 });
  const long = turns.run(() => sleep(2_000));
  await sleep(1_300);
  assert.equal(await turns.run(async () => "too many"), null);
  await long;
  assert.equal(await turns.run(async () => "next"), "next");
});

test("work that throws gives its turn back", async () => {
  const turns = leasedTurns({ limit: 1, waitMs: 0 });
  await assert.rejects(turns.run(async () => { throw new Error("x"); }), /x/);
  assert.equal(await turns.run(async () => "next"), "next");
});
