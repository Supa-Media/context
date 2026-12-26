/**
 * Apply one already-authorized, eligible switch. Callers must revalidate the
 * plan and authorization before entering this boundary. This helper is not a
 * persistence layer or a substitute for runner integration.
 */
export async function applyUsageSwitch({ enabled, killed, automatic, pool, target, probe, switchTo }) {
  if (enabled !== true || killed !== false) return { applied: false, reason: 'disabled' };
  if (!pool || pool.companyOwned !== true || pool.personal === true || pool.enabled !== true ||
      (automatic === true && pool.provider !== 'antigravity')) return { applied: false, reason: 'ineligible' };
  if (!target || typeof target.botId !== 'string' || !target.botId || typeof target.model !== 'string' || !target.model ||
      typeof target.accountId !== 'string' || !target.accountId || pool.accountId !== target.accountId || !Array.isArray(pool.allowedBots) ||
      !pool.allowedBots.includes(target.botId) || typeof probe !== 'function' || typeof switchTo !== 'function') {
    return { applied: false, reason: 'invalid target' };
  }
  // Probe the exact immutable candidate that will be passed to the switch.
  const candidate = Object.freeze({ botId: target.botId, model: target.model, accountId: target.accountId });
  let result;
  try { result = await probe(candidate); } catch { return { applied: false, reason: 'probe failed' }; }
  if (result !== true) return { applied: false, reason: 'probe failed' };
  await switchTo(candidate);
  return { applied: true };
}
