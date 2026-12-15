import test from "node:test";
import assert from "node:assert/strict";

import { BUDGETS, MIN_SAMPLES, judge, query, report } from "./mcp-speed-budgets.mjs";
import { judgeObjectCalls, objectCallQuery } from "./mcp-object-calls.mjs";

const row = (call, n, p50, p95 = p50 * 2) => ({ call, n, p50_ms: p50, p95_ms: p95 });

test("a call over its bar is over, one under is ok, and the bar itself is ok", () => {
  const verdicts = judge([row("a", 50, 151), row("b", 50, 99), row("c", 50, 100)], { a: 150, b: 100, c: 100 });
  assert.deepEqual(verdicts.map((v) => v.verdict), ["over", "ok", "ok"]);
});

test("too few requests is shown, not judged, and a call with none is too few", () => {
  const verdicts = judge([row("a", MIN_SAMPLES - 1, 9_999)], { a: 100, b: 100 });
  assert.deepEqual(verdicts.map((v) => [v.verdict, v.p50]), [["too few", 9_999], ["too few", null]]);
});

test("the default bars cover reads, saves, archive, folder moves, search and orient", () => {
  for (const call of ["tools/call:fetch", "tools/call:write", "tools/call:manage:archive", "tools/call:manage:move_folder", "tools/call:search", "tools/call:orient"]) {
    assert.ok(Number.isInteger(BUDGETS[call]) && BUDGETS[call] > 0, call);
  }
});

test("the query asks only for whole successful requests of the budgeted calls, and refuses odd input", () => {
  const sql = query("mcp_entry", 60);
  assert.match(sql, /blob3 = 'to_response'/);
  assert.match(sql, /blob4 = 'ok'/);
  assert.match(sql, /'tools\/call:manage:archive'/);
  assert.match(sql, /INTERVAL '60' MINUTE/);
  assert.throws(() => query("mcp_entry; DROP", 60));
  assert.throws(() => query("mcp_entry", 2));
  assert.throws(() => query("mcp_entry", 60, ["tools/call:x' OR 1=1"]));
});

test("the report names every call and marks the one over", () => {
  const text = report(judge([row("tools/call:fetch", 40, 500)]), "60 min");
  assert.match(text, /tools\/call:fetch \| 150 \| 500 .*❌ over/);
  assert.match(text, /tools\/call:orient .*too few/);
});

test("internal call warnings compare weighted averages, requiring both a 25% and one-call increase", () => {
  const sample = (call, previousCalls, recentCalls) => ({
    call: `tools/call:${call}`, previous_n: "40", recent_n: "80", previous_observed: "20",
    recent_observed: "20", previous_calls: String(previousCalls), recent_calls: String(recentCalls),
  });
  const verdicts = judgeObjectCalls([
    sample("write", 160, 400), // 4 -> 5
    sample("fetch", 200, 480), // 5 -> 6
    sample("orient", 40, 120), // 1 -> 1.5
    sample("manage:archive", 0, 80),
    { ...sample("search", 40, 800), recent_observed: 1 },
    { ...sample("read_note", 40, 800), previous_observed: 0, previous_n: 0 },
    sample("unknown_tool", 40, 800),
  ]);
  assert.deepEqual(Object.fromEntries(verdicts.map((v) => [v.call, v.verdict])), {
    "tools/call:write": "warning", "tools/call:fetch": "ok", "tools/call:orient": "ok",
    "tools/call:manage:archive": "warning", "tools/call:search": "too few", "tools/call:read_note": "too few",
  });
  assert.deepEqual(verdicts.filter((v) => v.verdict === "warning").map((v) => [v.previous, v.recent]), [[0, 1], [4, 5]]);
});

test("the regression query compares neighboring windows and estimates calls across all outcomes", () => {
  const sql = objectCallQuery(20);
  assert.match(sql, /timestamp >= NOW\(\) - INTERVAL '40' MINUTE AND timestamp < NOW\(\)/);
  assert.match(sql, /timestamp >= NOW\(\) - INTERVAL '20' MINUTE/);
  assert.match(sql, /timestamp < NOW\(\) - INTERVAL '20' MINUTE/);
  assert.match(sql, /blob3 = 'to_response', _sample_interval, 0/);
  assert.match(sql, /blob3 LIKE 'obj:%', double3 \* _sample_interval, 0\.0/);
  assert.doesNotMatch(sql, /blob4/);
  assert.throws(() => objectCallQuery(0));
});
