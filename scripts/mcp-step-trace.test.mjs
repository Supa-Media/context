import test from "node:test";
import assert from "node:assert/strict";

import { TRACED, stepQuery, stepReport, wholeQuery, wholeReport } from "./mcp-step-trace.mjs";

test("the step query reads every step of the traced calls only, and refuses odd input", () => {
  const sql = stepQuery("mcp_entry", 60);
  for (const call of TRACED) assert.ok(sql.includes(`'${call}'`), call);
  assert.doesNotMatch(sql, /blob3 = /);
  assert.match(sql, /INTERVAL '60' MINUTE/);
  assert.throws(() => stepQuery("mcp_entry; DROP", 60));
  assert.throws(() => stepQuery("mcp_entry", 2));
  assert.throws(() => stepQuery("mcp_entry", 60, ["x' OR '1"]));
});

test("the whole-request query groups only by state, data center or client, never the workspace index", () => {
  assert.match(wholeQuery("mcp_entry", 60, "blob6"), /blob3 = 'to_response'/);
  assert.throws(() => wholeQuery("mcp_entry", 60, "index1"));
});

test("steps are ranked by their average time per request of the call, and a call with no requests is left out", () => {
  const rows = [
    { call: "tools/call:fetch", step: "to_response", state: "ok", n: 10, total_ms: 5000, p50_ms: 400, p95_ms: 900 },
    { call: "tools/call:fetch", step: "obj:ws.open", state: "ok", n: 5, total_ms: 1000, p50_ms: 150, p95_ms: 300 },
    { call: "tools/call:fetch", step: "session", state: "ok", n: 10, total_ms: 3000, p50_ms: 250, p95_ms: 600 },
  ];
  const out = stepReport(rows);
  assert.ok(out.indexOf("| session |") < out.indexOf("| obj:ws.open |"));
  assert.match(out, /\| obj:ws\.open \| ok \| 50 \| 100 \| 150 \| 300 \|/);
  assert.doesNotMatch(out, /tools\/call:orient/);
  assert.match(wholeReport("by state", [{ call: "tools/call:fetch", part: "", n: 3, p50_ms: 1, p95_ms: 2 }]), /\| tools\/call:fetch \| — \| 3 \| 1 \| 2 \|/);
});
