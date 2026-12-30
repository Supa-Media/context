/** `object-load.mjs`: the stretch it asks about, and that nothing but op names, routes and numbers can leave it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { busiestQuery, costQuery, report, routeQuery, sdkQuery } from "./object-load.mjs";

const from = Date.parse("2026-12-23T03:40:00Z");
const stretch = { from, to: from + 600_000 };
const OBJECT = "a1".repeat(32);

test("every query is held to the stretch asked for, and the object's to its id", () => {
  for (const sql of [busiestQuery(stretch), routeQuery(stretch), ...["step", "time", "rows"].map((by) => costQuery(stretch, OBJECT, by))]) {
    assert.match(sql, /timestamp >= toDateTime\('2026-12-23 03:40:00'\) AND timestamp < toDateTime\('2026-12-23 03:50:00'\)/);
  }
  assert.match(costQuery(stretch, OBJECT, "step", 1), /INTERVAL '1' MINUTE\) AS step/);
  assert.throws(() => costQuery(stretch, OBJECT, "step", 7));
  assert.throws(() => costQuery(stretch, "x' OR 1 = 1 --", "step"));
});

test("only names and numbers are printed, and the object is never named", () => {
  const cost = { calls: "12", rows_read: 3400.4, rows_written: 1, total_ms: 900, p95_ms: 80, slow: 0, object: OBJECT };
  const out = report({
    steps: [{ step: "2026-12-23 03:40:00", ...cost }],
    byTime: [{ op: "ws.facts", caller: "convex", ...cost }],
    byRows: [{ op: "notes/A secret plan.md", caller: "@someone", ...cost, calls: "<b>" }],
    routes: [{ route: "files", client: "browser", calls: 7, p95_ms: 20 }],
  });
  assert.match(out, /^\| 03:40 \| 12 \| 3400 \| 1 \| 900 \| 80 \| 0 \|$/m);
  assert.match(out, /^\| ws\.facts \| convex \| 12 /m);
  assert.match(out, /^\| other \| other \| - \| 3400 /m);
  assert.match(out, /^\| files \| browser \| 7 \| 20 \|$/m);
  assert.doesNotMatch(out, /secret|someone|a1a1|<b>/);
});

test("SDK report groups sampled costs without exposing query inputs", () => {
  const sql = sdkQuery(stretch);
  assert.match(sql, /blob1 = 'sdk'/);
  assert.match(sql, /SUM\(double3 \* _sample_interval\) AS rows_written/);
  assert.match(sql, /timestamp >= toDateTime/);
  const sdk = [{ app: "projects", action: "query", surface: "app", calls: 45, denied: 1, rows_read: 321, rows_written: 12,
    repeated: 3, max_runs: 8, object: OBJECT, folder: "private" }];
  const out = report({ steps: [], byTime: [], byRows: [], routes: [], sdk });
  assert.match(out, /projects \| query \| app \| 45 \| 1 \| 321 \| 12 \| 3 \| 8/);
  assert.doesNotMatch(out, /private|a1a1/);
});
