/**
 * The daily sweep (`projects/bot-wake-cost`, SUPA-207; Steve Jobs's scope, 2026-12-17 06:45Z, comment g5sf): the
 * missed-wake mitigation for bots that run here. Pushed mail already wakes a bot (`apps/mcp/src/botRunner/deliver.js`,
 * batched by the card's `batch_minutes`); a push that never arrived would leave a bot's still-owed items (open asks, steps
 * waiting on it) unread. Once a day, each bot this runner has been handed mail for gets one non-urgent `sweep` item,
 * so it starts one batched run that reads what it still owes through Context, like any other run.
 *
 * Behind `CONTEXT_CLAUDE_PUSH_WAKE`, off by default: off, nothing is remembered and the cron does nothing. There is no
 * scheduled check to switch off (the claude.ai scheduled tasks were retired Dec 10), so the flag switches only this.
 *
 * Which bots: a registry object (`SWEEP_REGISTRY`) remembers each bot a delivery reached while the flag is on, with no
 * mail in it (ids, the card's name and owner, its batch window). A bot nothing reached for `FORGET_AFTER_MS` is
 * dropped. A bot swept today is not swept again the same day (UTC), so a retried cron sends nothing twice.
 */

export const SWEEP_REGISTRY = "sweep:registry";
export const SWEEP_ITEM = Object.freeze({ type: "sweep" });
const DAY_MS = 24 * 3600 * 1000;
export const FORGET_AFTER_MS = 14 * DAY_MS;
const PREFIX = "bot:";

/** Whether the daily sweep is on: `CONTEXT_CLAUDE_PUSH_WAKE` set to on, 1 or true. Anything else, or unset, is off. */
export function sweepOn(env) {
  const value = String(env?.CONTEXT_CLAUDE_PUSH_WAKE ?? "").trim().toLowerCase();
  return value === "on" || value === "1" || value === "true";
}

/** The UTC day of `now`, as YYYY-MM-DD. */
export const dayOf = (now) => new Date(now).toISOString().slice(0, 10);

const keyOf = (workspaceId, bot) => `${PREFIX}${workspaceId}:${bot}`;

/** Remembers the bot a delivery reached (`who` as the runner keeps it, and its batch window); keeps its last swept day. */
export async function rememberBot(storage, { workspaceId, bot, owner, botName, batchMinutes }, now) {
  const key = keyOf(workspaceId, bot);
  const prior = (await storage.get(key)) ?? null;
  await storage.put(key, { who: { workspaceId, bot, owner, botName }, batchMinutes: batchMinutes ?? null, seenAt: now, sweptDay: prior?.sweptDay ?? null });
}

/** The bots due a sweep today, oldest key first; drops the ones nothing reached for `FORGET_AFTER_MS`. */
export async function dueBots(storage, now) {
  const today = dayOf(now);
  const due = [];
  for (const [key, entry] of await storage.list({ prefix: PREFIX })) {
    if (entry === null || typeof entry !== "object" || typeof entry.who?.bot !== "string") continue;
    if (now - Number(entry.seenAt ?? 0) > FORGET_AFTER_MS) {
      await storage.delete(key);
      continue;
    }
    if (entry.sweptDay !== today) due.push({ key, ...entry });
  }
  return due;
}

/** Notes that `key`'s bot was swept today. */
export async function markSwept(storage, key, now) {
  const entry = await storage.get(key);
  if (entry) await storage.put(key, { ...entry, sweptDay: dayOf(now) });
}

/**
 * One day's sweep. `registry` is the registry object's `{ due(now), mark(key, now) }`; `deliverTo(who)` returns the
 * bot's own object, whose `deliver` queues the item as pushed mail is queued. One bot failing never stops the rest.
 */
export async function runSweep({ env, registry, deliverTo, now = Date.now(), log = () => {} }) {
  if (!sweepOn(env)) {
    log({ event: "sweep_skipped", reason: "flag_off" });
    return { swept: 0, failed: 0, skipped: "flag_off" };
  }
  let swept = 0;
  let failed = 0;
  for (const entry of await registry.due(now)) {
    try {
      const answer = await deliverTo(entry.who).deliver({ ...entry.who, item: { ...SWEEP_ITEM }, urgent: false, batchMinutes: entry.batchMinutes ?? undefined });
      if (answer?.ok !== true) throw new Error("not delivered");
      await registry.mark(entry.key, now);
      swept += 1;
    } catch {
      failed += 1;
    }
  }
  log({ event: "sweep", swept, failed });
  return { swept, failed };
}
