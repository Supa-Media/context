/**
 * What a run used, by the sign-in it ran on and by model (SUPA-458; Seyi, 2026-12-25: "a breakdown by account and also
 * tracking cached tokens"). `run_end` logs it, and the bot's object keeps each day's totals past midnight, where
 * `ledger.js` keeps today's spend only.
 *
 * Token counts, model ids and a sign-in's slot and label. Never a token, an email or a provider's account id.
 */

import botRunner from "../../../packages/shared/src/botRunner.cjs";
import { runCost } from "./ledger.js";

const { modelOf } = botRunner;

/** How long a read for these counts may take before the run goes on without it. */
export const USAGE_READ_MS = 2_000;
/** Days kept, two weeks to compare, and the rows (a sign-in and a model) kept for one day. */
export const KEPT_DAYS = 14;
const MAX_ROWS = 24;

const FIELDS = { fresh: "input_tokens", cacheWrite: "cache_creation_input_tokens", cacheRead: "cache_read_input_tokens", output: "output_tokens" };
const LABEL = /^[a-z0-9][a-z0-9-]{0,23}$/;

const whole = (value) => Math.max(0, Math.round(Number(value) || 0));
const round = (value) => Math.round(value * 10000) / 10000;
const splitOf = (usage) => Object.fromEntries(Object.entries(FIELDS).map(([name, field]) => [name, whole(usage?.[field])]));
const used = (split) => Object.keys(FIELDS).some((name) => split[name] > 0);

/** Input tokens read from cache out of all input tokens, 0 to 1 with three decimals; null for a run that read nothing. */
export function hitRate({ fresh, cacheWrite, cacheRead }) {
  const input = fresh + cacheWrite + cacheRead;
  return input === 0 ? null : Math.round((cacheRead / input) * 1000) / 1000;
}

/** The label its environment's note gives the sign-in, as the gateway sent it, or null. */
export const labelIn = (run) => (typeof run?.accountLabel === "string" && LABEL.test(run.accountLabel) ? run.accountLabel : null);

/**
 * The name a model is kept under. The box writes the names it reports and its bot can write anything there, an email or a
 * token included, so only a model on our list (a dated id counts as it) or the run's own is kept; the rest is `other`.
 */
function modelName(name, run) {
  if (name === "" || name === run.model) return run.model;
  return modelOf(String(name).replace(/-\d{8}$/, ""))?.id ?? "other";
}

/** `{account, slot}`: the label, or the slot where it has none, and the step's own name (`claude-code/account-2`). */
export function accountOf(run) {
  const slot = typeof run?.step === "string" ? run.step : null;
  return { account: labelIn(run) ?? slot ?? "unknown", slot };
}

/**
 * A finished run's tokens: the whole run's split and hit rate, and `models`, one row each. A run that says no model has
 * all of it under the run's own.
 */
export function runUsage(run, { usage, usageByModel } = {}) {
  const named = usageByModel !== null && typeof usageByModel === "object" ? Object.entries(usageByModel) : [];
  const byModel = new Map();
  for (const [name, each] of named.length > 0 ? named : [["", usage]]) {
    const split = splitOf(each);
    if (!used(split)) continue;
    const model = modelName(name, run);
    const row = byModel.get(model) ?? { ...splitOf(null), usd: 0 };
    for (const field of Object.keys(FIELDS)) row[field] += split[field];
    // Priced as a coordinator's run is: a model with no known price is never free.
    row.usd = round(row.usd + runCost({ ...run, coordinator: true }, { usageByModel: { [name]: each } }).costUsd);
    byModel.set(model, row);
  }
  const total = splitOf(null);
  for (const row of byModel.values()) for (const field of Object.keys(FIELDS)) total[field] += row[field];
  const models = [...byModel].slice(0, MAX_ROWS).map(([model, row]) => ({ model, ...row, hitRate: hitRate(row) }));
  return { ...total, hitRate: hitRate(total), models };
}

/** A run's answers so far with one more, by model: `tokens` as `tokenSplit` has them (`answerCount.js`). */
export function tallyWith(tally, run, { model, tokens }) {
  const models = tally?.run === run ? tally.models : {};
  // A name that isn't on our list is the run's own model, as `runCost` prices it.
  const name = modelOf(String(model).replace(/-\d{8}$/, ""))?.id ?? "";
  const sum = Object.entries(FIELDS).map(([field, key]) => [key, whole(models[name]?.[key]) + whole(tokens[field])]);
  return { run, models: { ...models, [name]: Object.fromEntries(sum) } };
}

/**
 * A run's `result` with the tokens it used: its own, or those its answers were counted at as they passed, whichever cost
 * more. A run that was stopped or lost its container wrote no result, and one that ran out of time wrote one without its
 * helpers that were cut off. Both were charged too little, and the bot's daily limit never saw the rest (2026-12-27).
 */
export function measured(run, result, tally) {
  if (typeof run?.countId !== "string" || tally?.run !== run.countId) return result;
  const usage = Object.fromEntries(Object.values(FIELDS).map((key) => [key, Object.values(tally.models).reduce((sum, each) => sum + whole(each[key]), 0)]));
  const passed = { ...result, usage, usageByModel: tally.models };
  return runCost(run, passed).costUsd > runCost(run, result).costUsd ? passed : result;
}

/** The days no older than `KEPT_DAYS` counting `day` itself: a bot that ran rarely doesn't keep last month. */
export function recentDays(days, day) {
  if (days === null || typeof days !== "object") return {};
  const first = new Date(Date.parse(`${day}T00:00:00Z`) - (KEPT_DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
  return Object.fromEntries(Object.entries(days).filter(([name]) => name >= first).sort(([a], [b]) => a.localeCompare(b)));
}

/** The recent days with a finished run added to `day`, one row for each sign-in and model. */
export function keepUsage(days, day, run, usage) {
  const kept = days !== null && typeof days === "object" ? days : {};
  const { account, slot } = accountOf(run);
  const rows = (Array.isArray(kept[day]) ? kept[day] : []).map((row) => ({ ...row }));
  for (const { model, hitRate: _rate, ...split } of usage.models) {
    const row = rows.find((each) => each.account === account && each.slot === slot && each.model === model);
    if (row === undefined) {
      if (rows.length < MAX_ROWS) rows.push({ account, slot, model, runs: 1, ...split });
      continue;
    }
    row.runs += 1;
    for (const field of Object.keys(FIELDS)) row[field] += split[field];
    row.usd = round(row.usd + split.usd);
  }
  return recentDays({ ...kept, [day]: rows }, day);
}

/** What started a run: its items' kinds, counted (`{mail: 2, work: 1}`). `work` is the timed look at an idle bot. */
export function wokenBy(items) {
  const kinds = {};
  for (const item of Array.isArray(items) ? items : []) {
    const kind = typeof item?.type === "string" && /^[a-z_-]{1,20}$/.test(item.type) ? item.type : "other";
    kinds[kind] = (kinds[kind] ?? 0) + 1;
  }
  return kinds;
}
