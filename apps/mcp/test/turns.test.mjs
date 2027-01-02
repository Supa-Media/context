/** Turns at heavy work whose caller may hang up (`src/http/turns.js`). */
import assert from "node:assert/strict";
import { test } from "node:test";

import { leasedTurns } from "../src/http/turns.js";

test("no more than the limit run at once, and everybody gets a turn", async () => {
  const turns = leasedTurns({ limit: 3, waitMs: 5_000, leaseMs: 10_000 });
  let [running, most] = [0, 0];
  const done = await Promise.all(Array.from({ length: 12 }, (_, at) => turns.run(async () => {
    most = Math.max(most, (running += 1));
    await new Promise((resolve) => setTimeout(resolve, 5));
    running -= 1;
    return at;
  })));
  assert.equal(most, 3);
  assert.deepEqual(done, Array.from({ length: 12 }, (_, at) => at));
});

test("a turn its request never gives back is somebody else's once its lease is over, and a full cap says so", async () => {
  const turns = leasedTurns({ limit: 2, waitMs: 20, leaseMs: 150 });
  // What a cancelled request leaves: work that never ends and no `finally`.
  for (let at = 0; at < 2; at += 1) void turns.run(() => new Promise(() => {}));
  assert.equal(await turns.run(async () => "early"), null);
  await new Promise((resolve) => setTimeout(resolve, 160));
  assert.equal(await turns.run(async () => "later"), "later");
});

test("work that throws gives its turn back", async () => {
  const turns = leasedTurns({ limit: 1, waitMs: 0, leaseMs: 10_000 });
  await assert.rejects(turns.run(async () => { throw new Error("x"); }), /x/);
  assert.equal(await turns.run(async () => "next"), "next");
});
