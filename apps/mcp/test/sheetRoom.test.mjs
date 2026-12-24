// The memory every ask for metric readings in one isolate shares (`data/sheetRoom.js`), on a clock the test turns.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `LEFT_AFTER_MS` never reached (drop the check in `taken`) → "a killed ask" fails.
//  2. The `GONE_AFTER_MS` check dropped → "a killed ask that was waiting" fails.
//  3. `behindAnother` answering false → "a large ask is not passed for ever" fails.
//  4. `used === 0` dropped from `fits` → "larger than all the room" never ends.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LEFT_AFTER_MS, sheetRoom } from "../src/data/sheetRoom.js";

/** A room of 10 on its own clock; `turn(ms)` moves the clock and lets every waiting ask look again. */
function roomOf(limit = 10) {
  let at = 1_000;
  let sleepers = [];
  const room = sheetRoom({ limit, now: () => at, pause: () => new Promise((done) => sleepers.push(done)) });
  const turn = async (ms) => {
    at += ms;
    const woken = sleepers;
    sleepers = [];
    for (const wake of woken) wake();
    await new Promise((done) => setImmediate(done));
  };
  const taking = (bytes) => {
    const one = { lease: null };
    one.done = room.take(bytes).then((lease) => (one.lease = lease));
    return one;
  };
  const kill = () => { sleepers = []; };
  return { room, turn, taking, kill };
}

test("an ask with no room waits, and is served when there is some", async () => {
  const { room, turn, taking } = roomOf();
  const first = await room.take(6);
  const second = taking(6);
  for (let n = 0; n < 40; n += 1) { await turn(500); first.touch(); }
  assert.equal(second.lease, null);
  assert.equal(room.taken(), 6);
  first.release();
  await turn(25);
  assert.equal(second.lease.waited, 20_025);
  assert.equal(room.taken(), 6);
});

test("one that fits goes at once, and nothing to hold waits for nothing", async () => {
  const { room } = roomOf();
  await room.take(6);
  assert.equal((await room.take(4)).waited, 0);
  assert.equal((await room.take(0)).waited, 0);
  assert.equal(room.taken(), 10);
});

test("an ask larger than all the room has it alone", async () => {
  const { room, turn, taking } = roomOf();
  const large = await room.take(50);
  const small = taking(1);
  await turn(25);
  assert.equal(small.lease, null);
  large.release();
  await turn(25);
  assert.ok(small.lease);
});

test("a killed ask that never gave its room back has it taken back; one still at work keeps it", async () => {
  const { room, turn, taking } = roomOf();
  await room.take(6); // Killed: nothing touches or releases it.
  const next = taking(6);
  await turn(LEFT_AFTER_MS - 1);
  assert.equal(next.lease, null);
  await turn(2);
  assert.ok(next.lease);
  await turn(LEFT_AFTER_MS - 1);
  next.lease.touch();
  await turn(LEFT_AFTER_MS - 1);
  assert.equal(room.taken(), 6);
  next.lease.release();
  next.lease.touch();
  assert.equal(room.taken(), 0, "a sheet arriving late takes nothing back");
});

test("a large ask is not passed for ever by small ones", async () => {
  const { room, turn, taking } = roomOf();
  const first = await room.take(6);
  const large = taking(9);
  await turn(25);
  const passing = await room.take(2);
  await turn(1_500);
  const late = taking(2);
  await turn(25);
  assert.equal(late.lease, null, "it waits behind the large one now");
  first.release();
  passing.release();
  await turn(25);
  assert.ok(large.lease);
  assert.equal(late.lease, null);
  large.lease.release();
  await turn(25);
  assert.ok(late.lease);
});

test("a killed ask that was waiting holds nobody back", async () => {
  const { room, turn, taking, kill } = roomOf();
  await room.take(6);
  taking(9);
  await turn(1_500);
  kill();
  await turn(2_500);
  const next = taking(3);
  await turn(25);
  assert.ok(next.lease);
});
