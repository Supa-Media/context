/** `metric-read-timings.mjs`: what it reads, and that nothing but numbers can leave it. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { APP_WAITS_MS, metricLineOf, metricTable, startOf, unfinished } from "./metric-read-timings.mjs";

const from = Date.parse("2026-12-24T03:30:00Z");
const event = (more = {}, at = from) => ({ timestamp: at, source: { event: "metric_readings", status: 200, asked: 33, ms: 1_200, ...more } });

test("only numbers are kept of a line, and only of a metrics read's", () => {
  const kept = { at: from, ms: 1_200, status: 200, asked: 33 };
  assert.deepEqual(metricLineOf(event({ workspaceId: "w1", path: "data/metrics/a.md" })), kept);
  assert.deepEqual(metricLineOf({ ...event(), source: JSON.stringify(event().source) }), kept);
  assert.equal(metricLineOf(event({ asked: "data/metrics/a.md" })).asked, null);
  for (const other of [event({ event: "mail_notes" }), event({ ms: "<b>1</b>" }), event({ status: "ok" }), { timestamp: from, source: "not json" }, {}]) assert.equal(metricLineOf(other), null);
});

test("each half hour with a read has a row, with the late and the unserved counted", () => {
  const lines = [event(), event({ ms: 9_000, asked: 5 }, from + 31 * 60_000), event({ ms: 20, status: 409, asked: undefined }, from + 32 * 60_000)].map(metricLineOf);
  assert.deepEqual(metricTable(lines, { from, to: from + 120 * 60_000 }).split("\n").slice(2), [
    "| 03:30 | 1 | 1200 | 1200 | 1200 | 0 | 0 |",
    "| 04:00 | 2 | 20 | 9000 | 9000 | 1 | 1 |",
    "| all | 3 | 1200 | 9000 | 9000 | 1 | 1 |",
    "| 1 to 10 metrics | 1 | 9000 | 9000 | 9000 | 1 | 0 |",
    "| 26 to 40 metrics | 1 | 1200 | 1200 | 1200 | 0 | 0 |",
  ]);
});

test("a read that started and logged no answer is counted", () => {
  const start = { timestamp: from, source: { event: "metric_readings_started" } };
  assert.equal(startOf(start), from);
  assert.equal(startOf({ ...start, source: JSON.stringify(start.source) }), from);
  assert.equal(startOf(event()), null);
  assert.equal(unfinished([from, from + 1], [metricLineOf(event())]), 1);
});

test("late means later than the app waits", () => {
  const app = readFileSync(new URL("../apps/mobile/features/console/files/folderPage/areas/gatewayReadings.ts", import.meta.url), "utf8");
  assert.equal(Number(/METRICS_TIMEOUT_MS = ([\d_]+)/.exec(app)[1].replaceAll("_", "")), APP_WAITS_MS);
});
