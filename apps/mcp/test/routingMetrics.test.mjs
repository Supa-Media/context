import test from "node:test";
import assert from "node:assert/strict";
import { routingMetrics } from "../src/approvals/routingMetrics.js";

test("summarizes dated actor coverage and wait outcomes", () => {
  const result = routingMetrics(
    [
      { actor: "Ari", askedAt: 100, dueAt: 150, clearedAt: 200, resumedAt: 250 },
      { actor: "Ari", askedAt: 100, dueAt: 150, clearedAt: 300, resumedAt: 400 },
      { actor: "Bo", askedAt: 500, dueAt: 900, clearedAt: null, resumedAt: null },
      { actor: "Cy", askedAt: 250, dueAt: 300, clearedAt: null, resumedAt: null },
      { actor: "Dee", askedAt: null, dueAt: 100, clearedAt: null, resumedAt: null },
    ],
    1000,
  );
  assert.deepEqual(result, {
    oldestUnresumedMs: null,
    rowCount: 5,
    asks: [
      { actor: "Ari", askedAt: 100, count: 2 },
      { actor: "Bo", askedAt: 500, count: 1 },
      { actor: "Cy", askedAt: 250, count: 1 },
    ],
    missingDataCount: 1,
    overdueUnresolvedCount: 3,
    medianClearanceToResumeMs: 75,
    clearedNeverResumedCount: 0,
    oldestWaitAgeMs: 750,
  });
});

test("does not infer missing outcomes and handles empty input", () => {
  assert.deepEqual(routingMetrics([], 100), {
    oldestUnresumedMs: null,
    rowCount: 0,
    asks: [],
    missingDataCount: 0,
    overdueUnresolvedCount: 0,
    medianClearanceToResumeMs: null,
    clearedNeverResumedCount: 0,
    oldestWaitAgeMs: null,
  });
  const result = routingMetrics(
    [
      { actor: "A", askedAt: 1, dueAt: 2, clearedAt: 3, resumedAt: null },
      { actor: "", askedAt: 1, dueAt: null, clearedAt: null, resumedAt: null },
    ],
    10,
  );
  assert.equal(result.clearedNeverResumedCount, 1);
  assert.equal(result.medianClearanceToResumeMs, null);
  assert.equal(result.overdueUnresolvedCount, 0);
  assert.equal(result.missingDataCount, 1);
  assert.equal(result.oldestWaitAgeMs, null);
});

test("missing ask dates cannot hide overdue rows, and missing resumes have an age", () => {
  const stats = routingMetrics([{ dueAt: 1 }, { clearedAt: 10 }], 40);
  assert.equal(stats.overdueUnresolvedCount, 1);
  assert.equal(stats.oldestUnresumedMs, 30);
  assert.throws(() => routingMetrics([], undefined), TypeError);
});
