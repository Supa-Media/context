/** What `mail-speed.mjs` calls over budget. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { BUDGET_MS, FIRST_LOAD_MS, judge, slowFirst, within } from "./mail-speed.mjs";

const presses = (...times) => times.map((ms) => ({ name: "A chat", ms, budget: true }));

test("95 of 100 presses have to be within the budget", () => {
  const fast = Array.from({ length: 19 }, () => 50);
  assert.equal(judge(presses(...fast, BUDGET_MS + 1)).over, false);
  assert.equal(judge(presses(...fast.slice(1), BUDGET_MS + 1, BUDGET_MS + 1)).over, true);
});

test("a press that never showed anything is the slowest there is, and nothing timed is not a pass", () => {
  assert.equal(within([10, null, 20], 1), Infinity);
  assert.equal(judge(presses(...Array.from({ length: 40 }, () => 10), null)).over, true);
  assert.equal(judge([]).over, true);
});

test("the first load has a budget of its own: the middle of the times, and one that never showed is over", () => {
  assert.equal(slowFirst([9_000, FIRST_LOAD_MS, 100]), false);
  assert.equal(slowFirst([9_000, FIRST_LOAD_MS + 1, 100]), true);
  assert.equal(slowFirst([null, null, 100]), true);
  assert.equal(slowFirst([]), true);
});

test("what waits for the server by its nature is printed and not judged", () => {
  const { rows, over } = judge([...presses(50), { name: "Search", ms: 900, budget: false }]);
  assert.equal(over, false);
  assert.deepEqual(rows.map((row) => [row.name, row.budget, row.middle]), [["A chat", true, 50], ["Search", false, 900]]);
});
