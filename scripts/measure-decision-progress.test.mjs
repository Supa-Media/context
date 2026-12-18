import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const script = fileURLToPath(new URL("./measure-decision-progress.mjs", import.meta.url));
const run = (input) => spawnSync(process.execPath, [script], {
  encoding: "utf8", input: JSON.stringify(input),
});

test("reports missing asks, overdue waits, and actual resume latency", () => {
  const result = run({ now: 100, observations: [
    { id: "missing-actor", askedAt: 30, dueAt: 80 },
    { id: "missing-date", actor: "Ops", dueAt: 80, clearedAt: 80, acknowledgedAt: 90 },
    { actor: "Ops", askedAt: 10, clearedAt: 50, resumedAt: 70 },
    { actor: "Ops", askedAt: 10, clearedAt: 60, resumedAt: 90 },
    { id: "unresumed", actor: "Finance", askedAt: 50, clearedAt: 75, queuedAt: 80 },
    { id: "due-now", actor: "Lead", askedAt: 95, dueAt: 100 },
  ] });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.missingDataCount, 2);
  assert.deepEqual(report.missingNextAsk, [
    { row: 1, id: "missing-actor", missing: ["actor"] },
    { row: 2, id: "missing-date", missing: ["askedAt"] },
  ]);
  assert.equal(report.overdueUnresolvedCount, 1);
  assert.equal(report.medianClearanceToResumeMs, 25);
  assert.equal(report.clearedNeverResumedCount, 2);
  assert.equal(report.oldestUnresumedMs, 25);
  assert.deepEqual(report.clearedUnresumed, [
    { row: 2, id: "missing-date", ageMs: 20 },
    { row: 5, id: "unresumed", ageMs: 25 },
  ]);
});

test("uses rehearsal history directly and keeps empty timings null", () => {
  const result = run({ now: 0, history: [], csv: "ignored" });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.rowCount, 0);
  assert.equal(report.medianClearanceToResumeMs, null);
  assert.equal(report.oldestUnresumedMs, null);
});

test("rejects invalid observations without emitting a partial report", () => {
  for (const observation of [
    { askedAt: "2026-01-01" },
    { clearedAt: 80, resumedAt: 79 },
    { resumedAt: 100 },
    { clearedAt: 101 },
    null,
  ]) {
    const result = run({ now: 100, observations: [observation] });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /row 1/);
  }
});
