// The load time report prints fixed names and numbers only, since its logs are public.
import { test } from "node:test";
import assert from "node:assert/strict";
import { report, servedQuery, waitedQuery } from "./app-timings.mjs";

const row = { kind: "call", name: "files/mail:reply", ended: "stopped", n: 9, p50: 8000.2, p95: 8001, most: 8003, slow: 9, gap: 0 };

test("a query takes whole hours, up to a week, of a deployment that exists", () => {
  assert.match(waitedQuery(24), /FROM context_calls WHERE blob1 = 'app' AND timestamp > NOW\(\) - INTERVAL '24' HOUR/);
  assert.match(servedQuery(1, "preview"), /FROM context_calls_preview /);
  for (const hours of [0, 169, 1.5, NaN, "1' OR"]) assert.throws(() => waitedQuery(hours), /HOURS/);
  assert.throws(() => waitedQuery(1, "x; DROP"), /ENVIRONMENT/);
});

test("each wait is a row under its kind, a page's with how far apart its parts came", () => {
  const out = report({ hours: 24, waited: [row, { ...row, kind: "launch", name: "/console", ended: "ok", gap: 1500 }], served: [{ ...row, name: "files/mail", ended: "2xx" }] });
  assert.match(out, /\| files\/mail:reply \| stopped \| 9 \| 8000 \| 8001 \| 8003 \| 9 \|/);
  assert.match(out, /\| first load \/console \| ok \| .* \| 1500 \|/);
  assert.match(out, /gateway's own time[\s\S]*\| files\/mail \| 2xx \|/);
  assert.match(report({ hours: 1, waited: [], served: [] }), /Nothing was logged/);
});

test("a name that is not plain is never printed", () => {
  assert.doesNotMatch(report({ hours: 1, waited: [{ ...row, name: "/@nora/plan.md" }], served: [] }), /nora/);
});
