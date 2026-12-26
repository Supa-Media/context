/**
 * What each `usage_pools` change does to the sheet's state (SUPA-240). Pure: `(state, args, context)` gives
 * `{state, said}` or `{error}` and never touches what it was given. `tools/usagePools.js` decides who may call it and is
 * the only thing that saves the result.
 */
import { applyUsageSwitch } from "./apply.js";
import { dollarsPerPoint } from "./measurements.js";
import { planUsage } from "./planner.js";
import { validUsageModel } from "./runnerPlan.js";
import { USAGE_HARNESSES, plannerBots } from "./sheet.js";

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const isId = (value) => typeof value === "string" && ID.test(value);
const percent = (value) => Number.isFinite(value) && value >= 0 && value <= 100;
const amount = (value) => Number.isFinite(value) && value >= 0;
const stamp = (value) => typeof value === "string" && Number.isFinite(Date.parse(value));
const ids = (value) => Array.isArray(value) && value.length <= 100 && value.every(isId);

function setPool(state, { pool }) {
  if (!pool || !isId(pool.id)) return { error: "pool.id is required: lowercase letters, digits and hyphens." };
  const old = state.pools.find((each) => each.id === pool.id);
  const harness = pool.harness ?? old?.harness;
  if (!USAGE_HARNESSES.includes(harness)) return { error: `pool.harness is one of ${USAGE_HARNESSES.join(", ")}.` };
  const account = pool.account ?? old?.account ?? "own";
  if (!isId(account)) return { error: "pool.account is the environment's account slot (account-1) or own, never a login." };
  const models = pool.models ?? old?.models ?? [];
  if (!Array.isArray(models) || models.length > 20 || !models.every(validUsageModel)) return { error: "pool.models is a list of model names." };
  const allowedBots = pool.bots ?? old?.allowedBots ?? [];
  if (!ids(allowedBots)) return { error: "pool.bots is a list of the bot names that may use it." };
  if (pool.price !== undefined && !amount(pool.price)) return { error: "pool.price is a number of dollars a month." };
  for (const key of ["free", "personal", "enabled"]) if (pool[key] !== undefined && typeof pool[key] !== "boolean") return { error: `pool.${key} is true or false.` };
  const next = {
    id: pool.id, harness, account, models, allowedBots,
    priceUsd: pool.price ?? old?.priceUsd ?? null,
    free: pool.free ?? old?.free ?? false,
    personal: pool.personal ?? old?.personal ?? false,
    enabled: pool.enabled ?? old?.enabled ?? true,
    endedEarly: pool.enabled === true ? "" : old?.endedEarly ?? "",
    windows: old?.windows ?? [],
  };
  next.companyOwned = !next.personal;
  return { state: { ...state, pools: [...state.pools.filter((each) => each.id !== pool.id), next] }, said: `${old ? "Changed" : "Added"} pool ${pool.id}.` };
}

function removePool(state, { pool, ended_early: ended }, { now }) {
  const old = state.pools.find((each) => each.id === pool);
  if (!old) return { error: "No pool has that id. Call op list." };
  const assignments = state.assignments.filter((each) => each.pool !== pool);
  if (ended === true) {
    const pools = state.pools.map((each) => each === old ? { ...each, enabled: false, endedEarly: new Date(now).toISOString() } : each);
    return { state: { ...state, pools, assignments }, said: `Marked ${pool} ended early; no bot is assigned to it now.` };
  }
  return { state: { ...state, pools: state.pools.filter((each) => each !== old), assignments }, said: `Removed pool ${pool}.` };
}

/** One dated reading of a window's percentage left. Two readings before the same reset give a measured rate. */
function recordReading(state, args, { now }) {
  const old = state.pools.find((each) => each.id === args.pool);
  if (!old) return { error: "No pool has that id. Add it with op set first." };
  if (!isId(args.window)) return { error: "window is its short name, such as 5h or week." };
  const before = old.windows.find((each) => each.name === args.window);
  const resetAt = args.reset_at ?? before?.resetAt;
  if (!percent(args.left_percent)) return { error: "left_percent is a number from 0 to 100." };
  if (!stamp(resetAt) || Date.parse(resetAt) <= now) return { error: "reset_at is a future date and time; give it on the first reading and after each reset." };
  const source = args.source ?? "measured";
  if (source !== "measured" && source !== "inferred") return { error: "source is measured or inferred." };
  const at = new Date(now).toISOString();
  const reading = { leftPercent: args.left_percent, at, source, resetAt };
  let { pointsPerHour = null, rateSource = "", rateAt = "", dollarsPerPoint: perPoint = null } = before?.resetAt === resetAt ? before : {};
  // A rate comes only from two readings before the same reset, an hour or more apart and within a day.
  const gap = before?.resetAt === resetAt ? now - Date.parse(before.reading.at) : NaN;
  if (gap >= 60 * 60 * 1000 && gap <= DAY_MS && before.reading.leftPercent >= args.left_percent) {
    pointsPerHour = (before.reading.leftPercent - args.left_percent) / (gap / 3_600_000);
    rateSource = source === "measured" && before.reading.source === "measured" ? "measured" : "inferred";
    rateAt = at;
  }
  if (args.points_per_hour !== undefined) {
    if (!amount(args.points_per_hour)) return { error: "points_per_hour is zero or more." };
    pointsPerHour = args.points_per_hour;
    rateSource = "inferred";
    rateAt = at;
  }
  if (args.metered_usd !== undefined) {
    const found = before && dollarsPerPoint({
      before: { ...before.reading, resetAt: before.resetAt }, after: reading, meteredDollars: args.metered_usd, meteredSource: "measured", resetAt,
    });
    if (!found) return { error: "metered_usd needs an earlier reading before the same reset with more left than this one." };
    perPoint = found.dollarsPerPoint;
  }
  const window = { name: args.window, reading, resetAt, pointsPerHour, rateSource, rateAt, dollarsPerPoint: perPoint };
  const pools = state.pools.map((each) => each === old ? { ...each, windows: [...each.windows.filter((w) => w.name !== args.window), window] } : each);
  return { state: { ...state, pools }, said: `Recorded ${args.pool} ${args.window}: ${args.left_percent}% left (${source}).` };
}

function rate(state, args) {
  if (!isId(args.bot) || !validUsageModel(args.model)) return { error: "bot and model are both required." };
  const others = state.ratings.filter((each) => each.bot !== args.bot || each.model !== args.model);
  if (args.remove === true) return { state: { ...state, ratings: others }, said: `Removed ${args.bot}'s rating of ${args.model}.` };
  const rank = args.rank ?? 1;
  if (!Number.isInteger(rank) || rank < 1 || rank > 3) return { error: "rank is 1 (ideal), 2 (acceptable) or 3 (getting by)." };
  const rating = { bot: args.bot, model: args.model, rank, unsure: args.unsure === true, notAllowed: args.not_allowed === true };
  return { state: { ...state, ratings: [...others, rating] }, said: `Rated ${args.model} ${rank} for ${args.bot}.` };
}

function kill(state, { on }) {
  if (typeof on !== "boolean") return { error: "on is true to stop every plan, false to let them apply again." };
  return { state: { ...state, kill: on }, said: on ? "Kill switch on: every bot runs as its card says from its next run." : "Kill switch off." };
}

function clear(state, { bots }) {
  if (bots !== undefined && !ids(bots)) return { error: "bots is a list of bot names." };
  const assignments = bots === undefined ? [] : state.assignments.filter((each) => !bots.includes(each.bot));
  return { state: { ...state, assignments }, said: `Cleared ${state.assignments.length - assignments.length} assignment(s).` };
}

export const USAGE_CHANGES = Object.freeze({ set: setPool, remove: removePool, read: recordReading, rate, kill, clear });

/** Plain alerts from a plan (requirement 9): a pool running out before its reset, and a paid one going unused. */
export function usageAlerts(state, plan) {
  return plan.pools.flatMap(({ id, pace }) => {
    const pool = state.pools.find((each) => each.id === id);
    if (pace.length === 0 || !pace.every(Boolean)) return [`${id}: no current reading and rate (older than 24h is unknown).`];
    if (pace.some((each) => each.runsOutEarly)) return [`${id}: runs out before its reset (inferred).`];
    const unused = Math.min(...pace.map((each) => each.remainingAtReset));
    return pool?.free !== true && unused >= 25 ? [`${id}: paid, about ${Math.round(unused)}% would go unused (inferred).`] : [];
  });
}

export function suggestedSetup(state, now) {
  const plan = planUsage({ pools: state.pools, bots: plannerBots(state), now });
  return { plan, alerts: usageAlerts(state, plan) };
}

/** Writes an assignment for each chosen bot that passes its probe. Automatic switching is not offered here. */
export async function applyPlan(state, { bots }, { now, by, probe }) {
  const { plan } = suggestedSetup(state, now);
  const wanted = plan.recommendations.filter((each) => bots === undefined || bots.includes(each.botId));
  let assignments = state.assignments;
  const applied = [];
  const skipped = [];
  for (const { botId, choice, alternatives } of wanted) {
    let done = false;
    let why = "no pool with a current reading may take it";
    // The bot's best allowed rank. A plan never assigns below it: a step down needs an A/B first (requirement 5).
    const best = Math.min(...state.ratings.filter((each) => each.bot === botId && !each.notAllowed).map((each) => each.rank));
    if (choice && choice.rank > best) why = "the suggestion steps down to a lower-ranked model, which needs an A/B first";
    for (const option of choice && choice.rank <= best ? [choice, ...alternatives] : []) {
      // Nor is a lower rank taken just because a probe failed.
      if (option.rank > best) continue;
      const pool = state.pools.find((each) => each.id === option.poolId);
      const result = await applyUsageSwitch({
        enabled: true, killed: state.kill, automatic: false, pool: { ...pool, accountId: pool.account },
        target: { botId, model: option.model, accountId: pool.account },
        probe: (candidate) => probe(pool, candidate),
        switchTo: () => {
          assignments = [...assignments.filter((each) => each.bot !== botId), { bot: botId, pool: pool.id, harness: pool.harness, account: pool.account, model: option.model, by, at: new Date(now).toISOString() }];
        },
      });
      if (result.applied) {
        applied.push({ bot: botId, pool: pool.id, harness: pool.harness, model: option.model });
        done = true;
        break;
      }
      why = result.reason === "disabled" ? "the kill switch is on" : `${pool.id}: ${result.reason}`;
    }
    if (!done) skipped.push({ bot: botId, why });
  }
  return { state: { ...state, assignments }, said: JSON.stringify({ applied, skipped, note: "Each takes effect at that bot's next run." }) };
}
