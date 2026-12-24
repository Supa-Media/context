import assert from "node:assert/strict";
import test from "node:test";

import { execFileSync } from "node:child_process";

import { countsTowardPark, nextContinuations, restsQuietly, stoppedWorking } from "../src/continuation.js";
import { resultCommand } from "../src/scripts.js";
import { streamUsage } from "../src/streamUsage.js";

const clean = { unreadable: false, exit: 0, result: { is_error: false, helpers: [6, 6, 0] } };

test("a clean run that made progress and only has new arrivals left does not count toward parking", () => {
  assert.equal(countsTowardPark({ ...clean, leftover: [{ type: "mail" }] }), false);
});

test("a clean run that left only its own retry counts, so an unfinished routine can't restart the bot forever", () => {
  // Torvalds, 2026-12-21: the hourly sweep was released for retry every run; uncounted, the bot ran every 3 minutes
  // for 4.5 hours until its daily cap.
  const own = [{ type: "continuation", unified: "1" }];
  assert.equal(countsTowardPark({ ...clean, leftover: own }), true);
  assert.equal(nextContinuations({ unfinished: true, counted: true, previous: 3 }), 4, "the fourth parks it");
  assert.equal(restsQuietly({ ...clean, leftover: own }), true, "and it rests quietly, not as a failure");
  assert.equal(countsTowardPark({ ...clean, leftover: [...own, { type: "mail" }] }), false, "a new ask beside it is still a busy bot");
  assert.equal(restsQuietly({ ...clean, leftover: [...own, { type: "mail" }] }), false);
  assert.equal(restsQuietly({ ...clean, exit: 1, leftover: own }), false, "a failed run is not quiet");
  assert.equal(restsQuietly({ ...clean, result: { helpers: [0, 0, 0] }, leftover: own }), false, "no progress is not quiet");
});

test("a run with no progress, a failure or an unreadable result still counts", () => {
  const leftover = [{ type: "mail" }];
  assert.equal(countsTowardPark({ ...clean, result: { helpers: [0, 0, 0] }, leftover }), true, "no helpers started");
  assert.equal(countsTowardPark({ ...clean, result: { helpers: [3, 3, 3] }, leftover }), true, "every helper failed");
  assert.equal(countsTowardPark({ ...clean, result: {}, leftover }), true, "no helper counts");
  assert.equal(countsTowardPark({ ...clean, exit: 124, result: { helpers: [0, 0, 0] }, leftover }), true, "timed out with no progress");
  assert.equal(countsTowardPark({ ...clean, result: { ...clean.result, is_error: true }, leftover }), true, "model error");
  assert.equal(countsTowardPark({ ...clean, unreadable: true, leftover }), true, "result unreadable");
  assert.equal(countsTowardPark({ ...clean, leftover: [] }), true, "unfinished for another reason");
});

test("an uncounted continuation starts the count again, and a counted one adds to it", () => {
  // After #1033 an uncounted run kept the earlier count: two counted retries behind it still backed off the next run.
  assert.equal(nextContinuations({ unfinished: true, counted: false, previous: 2 }), 0);
  assert.equal(nextContinuations({ unfinished: true, counted: true, previous: 2 }), 3);
  assert.equal(nextContinuations({ unfinished: true, pending: 1, counted: true, previous: 2 }), 0, "queued asks wait");
  assert.equal(nextContinuations({ unfinished: false, previous: 2 }), 0, "a finished run");
});

test("a run the 2-hour stop cut off while its helpers worked is not a failure and does not count toward parking", () => {
  // Workhorse, 2026-12-19: every run ended at the stop with 0 helpers failed, read as failed, and parked the bot.
  for (const exit of [124, 137]) {
    assert.equal(stoppedWorking({ exit, result: clean.result }), true);
    assert.equal(countsTowardPark({ ...clean, exit, leftover: [] }), false);
  }
  assert.equal(stoppedWorking({ exit: 0, result: clean.result }), false, "a clean end is not a stop");
  assert.equal(stoppedWorking({ exit: 1, result: clean.result }), false, "a crash still fails");
  assert.equal(stoppedWorking({ exit: 124, result: { helpers: [3, 3, 3] } }), false, "every helper failed");
  assert.equal(stoppedWorking({ exit: 124, result: { helpers: [0, 0, 0] } }), false, "nothing started");
  assert.equal(stoppedWorking({ exit: 137, result: { ...clean.result, is_error: true } }), false, "model error");
  assert.equal(countsTowardPark({ ...clean, exit: 137, unreadable: true, leftover: [] }), true, "unreadable still counts");
});

test("a run stopped before its result row is charged from its assistant messages, each counted once", () => {
  const assistant = (id, output) => ({ type: "assistant", message: { id, usage: { input_tokens: 10, cache_read_input_tokens: 100, output_tokens: output } } });
  const events = [{ type: "system" }, assistant("m1", 1), assistant("m1", 5), assistant("m2", 7), null, { type: "user" }];
  assert.deepEqual(streamUsage({}, events), { input_tokens: 20, cache_read_input_tokens: 200, output_tokens: 12 });
  const final = { type: "result", usage: { input_tokens: 1, output_tokens: 2 } };
  assert.deepEqual(streamUsage(final, events), final.usage, "a result row wins");
  assert.deepEqual(streamUsage({}, []), {});

  // The same, run as the box runs it.
  const script = resultCommand()[2].replace('"/tmp/botrun/out.jsonl"', "0");
  const raw = execFileSync("bash", ["-c", script], { input: events.filter(Boolean).map((e) => JSON.stringify(e)).join("\n"), encoding: "utf8" });
  assert.deepEqual(JSON.parse(raw).usage, { input_tokens: 20, cache_read_input_tokens: 200, output_tokens: 12 });
});
