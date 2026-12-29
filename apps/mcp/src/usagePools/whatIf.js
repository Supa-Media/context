import { planUsage } from "./planner.js";
import { poolPace } from "./measurements.js";

/** Preview alternative consumption rates without changing observations or routing.
 * Each change identifies an existing pool and window by its array index.
 * Hypothetical rates are always labelled inferred, never measured.
 */
export function whatIfUsage({ pools, bots, changes, now = Date.now() }) {
  if (!Array.isArray(pools) || !Array.isArray(bots) || !Array.isArray(changes) || !Number.isFinite(now)) {
    throw new TypeError("invalid what-if input");
  }
  const baseline = planUsage({ pools, bots, now });
  const nextPools = structuredClone(pools);
  const seen = new Set();
  for (const change of changes) {
    if (!change || typeof change.poolId !== "string" || !Number.isInteger(change.windowIndex) || change.windowIndex < 0 ||
        !Number.isFinite(change.pointsPerHour) || change.pointsPerHour < 0) throw new TypeError("invalid what-if change");
    const key = JSON.stringify([change.poolId, change.windowIndex]);
    if (seen.has(key)) throw new TypeError("duplicate what-if change");
    seen.add(key);
    const matches = nextPools.filter((pool) => pool?.id === change.poolId);
    if (matches.length !== 1 || !Array.isArray(matches[0].windows) || !matches[0].windows[change.windowIndex]) {
      throw new TypeError("unknown pool window");
    }
    const window = matches[0].windows[change.windowIndex];
    if (!poolPace({ ...window, now })) throw new TypeError("what-if requires a current reading and rate");
    const elapsedHours = (now - Date.parse(window.reading.at)) / 3_600_000;
    const leftPercent = Math.max(0, window.reading.leftPercent - window.pointsPerHour * elapsedHours);
    window.reading = { ...window.reading, leftPercent, at: new Date(now).toISOString(), source: "inferred" };
    window.pointsPerHour = change.pointsPerHour;
    window.rateSource = "inferred";
    window.rateAt = new Date(now).toISOString();
  }
  return { baseline, scenario: planUsage({ pools: nextPools, bots, now }) };
}
