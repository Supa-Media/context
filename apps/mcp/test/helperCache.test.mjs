import assert from "node:assert/strict";
import { test } from "node:test";
import { nextWindow } from "../src/workspaceStore/helperCache.js";

test("five warmup calls, then a weighted ten-call window with repeated expensive misses", () => {
  const series = (calls, floor = 50) => calls.reduce((w, [fresh, cacheRead]) => nextWindow(w?.cacheWindow, { fresh, cacheRead, cacheWrite: 0 }, floor), null);
  const cold = Array(15).fill([100000, 0]);
  const warm = [1000, 99000];
  assert.equal(series(cold.slice(1)).cacheStop, undefined);
  assert.equal(series(cold, null), null);
  for (const bad of [true, [80], "1e1", -1, 101]) assert.equal(series(cold, bad), null);
  assert.equal(series(cold, "not a number"), null);
  assert.equal(series(Array(20).fill([100, 0])).cacheStop, undefined);
  assert.equal(series([...Array(14).fill(warm), [2000000, 0]]).cacheStop, undefined);
  assert.equal(series(Array(15).fill([50000, 50000])).cacheStop, undefined);
  assert.equal(series([...cold.slice(0, 10), ...Array(5).fill([200, 100])]).cacheStop.percent, 0);
  assert.deepEqual(series([...Array(20).fill(warm), ...cold.slice(0, 5)]).cacheStop, { calls: 25, percent: 49 });
});

import { botDirectory } from "../src/workspaceStore/botDirectory.js";
test("the all-agent floor comes from the workspace bots folder", () => {
  const props = JSON.stringify({ properties: { agent_cache_floor: 50, daily_total: 40 } });
  const directory = botDirectory({ rows: { byPath: () => ({}) }, areasRoot: () => "areas", facts: { props: () => ({ props: [{ props }] }) } });
  assert.equal(directory.agentCacheFloor(), 50);
  assert.equal(directory.dailyTotal(), 40);
});
