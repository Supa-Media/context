import { currentReading, poolPace } from "./measurements.js";

/** Read-only proposal. Unknown, excluded and unmeasured pools never become choices. */
export function planUsage({ pools, bots, now = Date.now() }) {
  if (!Array.isArray(pools) || !Array.isArray(bots) || !Number.isFinite(now)) throw new TypeError("invalid planner input");
  const eligiblePools = pools.filter((p) => p && typeof p.id === "string" && p.companyOwned === true && p.personal !== true && p.enabled === true);
  const ids = eligiblePools.map((pool) => pool.id);
  if (new Set(ids).size !== ids.length) throw new TypeError("duplicate pool id");
  const assessments = eligiblePools.map((pool) => {
    const windows = Array.isArray(pool.windows) ? pool.windows : [];
    const pace = windows.map((window) => poolPace({ ...window, now }));
    return { pool, pace, usable: windows.length > 0 && pace.every(Boolean) && windows.every((window, index) => currentReading(window.reading, now)?.leftPercent > 0 && (pace[index].hoursUntilEmpty === null || pace[index].hoursUntilEmpty > 0)) };
  });
  const recommendations = bots.map((bot) => {
    const choices = typeof bot?.id === "string" && bot.id.length > 0 && Array.isArray(bot.ratings) ? bot.ratings : [];
    const candidates = choices.flatMap((rating) => {
      const found = assessments.find(({ pool, usable }) => usable && pool.id === rating.poolId);
      if (!found || typeof rating.model !== "string" || !Number.isFinite(rating.rank) || rating.rank < 0 || rating.allowed !== true) return [];
      // Access must be established by the account resolver; absence is not permission.
      if (!Array.isArray(found.pool.allowedBots) || !found.pool.allowedBots.includes(bot.id)) return [];
      return [{ poolId: found.pool.id, model: rating.model, rank: rating.rank, unsure: rating.unsure === true, runsOutEarly: found.pace.some((p) => p.runsOutEarly), free: found.pool.free === true }];
    });
    candidates.sort((a, b) => Number(a.runsOutEarly) - Number(b.runsOutEarly) || Number(b.free) - Number(a.free) || a.rank - b.rank || a.poolId.localeCompare(b.poolId));
    return { botId: bot?.id ?? null, choice: candidates[0] ?? null, alternatives: candidates.slice(1), requiresProbe: true };
  });
  return { at: new Date(now).toISOString(), pools: assessments.map(({ pool, pace, usable }) => ({ id: pool.id, usable, pace })), recommendations };
}
