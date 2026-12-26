/**
 * Arithmetic for subscription-pool readings. Readings are never implicitly
 * refreshed or extrapolated across a reset: callers must provide observations
 * from the same window and retain their provenance.
 */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const nonnegative = (n) => Number.isFinite(n) && n >= 0;
const percent = (n) => nonnegative(n) && n <= 100;
const timestamp = (s) => typeof s === "string" && Number.isFinite(Date.parse(s));
const provenance = (p) => p === "measured" || p === "inferred";

/** Return a usable reading, or null when it is malformed, future-dated or stale. */
export function currentReading(reading, now = Date.now()) {
  if (!reading || !percent(reading.leftPercent) || !timestamp(reading.at) || !provenance(reading.source) || !Number.isFinite(now)) return null;
  const age = now - Date.parse(reading.at);
  if (age < 0 || age > MAX_AGE_MS) return null;
  return { leftPercent: reading.leftPercent, at: reading.at, source: reading.source };
}

/**
 * Compute list-price dollars per percentage point between two readings.
 * A reset or a zero delta cannot provide a rate; never invent one. The
 * resulting rate is inferred if either reading or the metered amount was.
 */
export function dollarsPerPoint({ before, after, meteredDollars, meteredSource, resetAt }) {
  if (!before || !after || !percent(before.leftPercent) || !percent(after.leftPercent) ||
      !timestamp(before.at) || !timestamp(after.at) || !provenance(before.source) || !provenance(after.source) ||
      !nonnegative(meteredDollars) || !provenance(meteredSource) || !timestamp(resetAt) ||
      before.resetAt !== resetAt || after.resetAt !== resetAt) return null;
  const start = Date.parse(before.at), end = Date.parse(after.at), reset = Date.parse(resetAt);
  if (end <= start || reset <= end || after.leftPercent >= before.leftPercent) return null;
  return {
    dollarsPerPoint: meteredDollars / (before.leftPercent - after.leftPercent),
    pointsUsed: before.leftPercent - after.leftPercent,
    source: [before.source, after.source, meteredSource].every((s) => s === "measured") ? "measured" : "inferred",
    at: after.at,
  };
}

/** Estimate whether a pool lasts until reset, given a dated rate in points/hour. */
export function poolPace({ reading, pointsPerHour, rateSource, rateAt, resetAt, now = Date.now() }) {
  const current = currentReading(reading, now);
  if (!current || !nonnegative(pointsPerHour) || !provenance(rateSource) || !timestamp(rateAt) ||
      !timestamp(resetAt) || !currentReading({ leftPercent: 0, source: rateSource, at: rateAt }, now)) return null;
  const reset = Date.parse(resetAt);
  if (reset <= now) return null;
  const hoursLeft = (reset - now) / 3_600_000;
  const remainingAtReset = current.leftPercent - pointsPerHour * hoursLeft;
  return {
    hoursUntilEmpty: pointsPerHour === 0 ? null : current.leftPercent / pointsPerHour,
    remainingAtReset: Math.max(0, remainingAtReset),
    runsOutEarly: remainingAtReset < 0,
    source: "inferred",
    at: new Date(now).toISOString(),
    readingAt: current.at,
    rateAt,
  };
}
