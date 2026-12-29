import { test } from "node:test";
import assert from "node:assert/strict";
import { currentReading, dollarsPerPoint, poolPace } from "../src/usagePools/measurements.js";

const at = "2026-12-26T08:00:00Z";
const resetAt = "2026-12-27T08:00:00Z";
const before = { leftPercent: 80, source: "measured", at: "2026-12-26T07:00:00Z", resetAt };
const after = { leftPercent: 75, source: "measured", at, resetAt };
const now = Date.parse(at);

test("readings expire after 24 hours and future or invalid values are unknown", () => {
  assert.deepEqual(currentReading(after, now), { leftPercent: 75, source: "measured", at });
  assert.ok(currentReading(after, now + 24 * 3600_000));
  assert.equal(currentReading(after, now + 24 * 3600_000 + 1), null);
  assert.equal(currentReading(after, now - 1), null);
  assert.equal(currentReading({ ...after, leftPercent: 101 }, now), null);
  assert.equal(currentReading({ ...after, source: "guess" }, now), null);
});

test("metered list-price dollars are divided by percentage points used", () => {
  const args = { before, after, resetAt, meteredDollars: 10, meteredSource: "measured" };
  assert.deepEqual(dollarsPerPoint(args), { dollarsPerPoint: 2, pointsUsed: 5, source: "measured", at });
  assert.equal(dollarsPerPoint({ ...args, meteredSource: "inferred" }).source, "inferred");
  assert.equal(dollarsPerPoint({ ...args, after: { ...after, leftPercent: 80 } }), null);
  assert.equal(dollarsPerPoint({ ...args, after: { ...after, leftPercent: 90 } }), null);
  assert.equal(dollarsPerPoint({ ...args, resetAt: at }), null);
  assert.equal(dollarsPerPoint({ ...args, before: { ...before, resetAt: "2026-12-26T07:30:00Z" } }), null);
  assert.equal(dollarsPerPoint({ ...args, meteredDollars: -1 }), null);
});

test("pace reports early exhaustion and preserves dates; stale inputs are unknown", () => {
  const args = { reading: after, pointsPerHour: 4, rateSource: "measured", rateAt: at, resetAt, now };
  assert.deepEqual(poolPace(args), { hoursUntilEmpty: 18.75, remainingAtReset: 0, runsOutEarly: true, source: "inferred", at: new Date(now).toISOString(), readingAt: at, rateAt: at });
  assert.equal(poolPace({ ...args, pointsPerHour: 0 }).hoursUntilEmpty, null);
  assert.equal(poolPace({ ...args, now: now + 3600_000 }).hoursUntilEmpty, 17.75);
  assert.equal(poolPace({ ...args, rateAt: "2026-12-24T00:00:00Z" }), null);
  assert.equal(poolPace({ ...args, reading: { ...after, resetAt: "2026-12-26T07:30:00Z" } }), null);
  assert.equal(poolPace({ ...args, reading: { ...after, leftPercent: 0 }, pointsPerHour: 0 }).runsOutEarly, true);
  assert.equal(poolPace({ ...args, resetAt: at }), null);
});
