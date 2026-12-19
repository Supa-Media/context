import assert from "node:assert/strict";
import test from "node:test";

import { countsTowardPark, nextContinuations } from "../src/continuation.js";

const clean = { unreadable: false, exit: 0, result: { is_error: false, helpers: [6, 6, 0] } };

test("a clean run that made progress and only has new arrivals left does not count toward parking", () => {
  assert.equal(countsTowardPark({ ...clean, leftover: [{ type: "mail" }] }), false);
});

test("a run with no progress, a failure or an unreadable result still counts", () => {
  const leftover = [{ type: "mail" }];
  assert.equal(countsTowardPark({ ...clean, result: { helpers: [0, 0, 0] }, leftover }), true, "no helpers started");
  assert.equal(countsTowardPark({ ...clean, result: { helpers: [3, 3, 3] }, leftover }), true, "every helper failed");
  assert.equal(countsTowardPark({ ...clean, result: {}, leftover }), true, "no helper counts");
  assert.equal(countsTowardPark({ ...clean, exit: 124, leftover }), true, "timed out");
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
