/**
 * What a run used, by the sign-in it ran on and by model (SUPA-458; Seyi, 2026-12-25: "a breakdown by account and also
 * tracking cached tokens"). `run_end` logs it, and the bot's object keeps each day's totals past midnight, where
 * `ledger.js` keeps today's spend only.
 *
 * Token counts, model ids and a sign-in's slot and label. Never a token, an email or a provider's account id.
 */

import { runCost } from "./ledger.js";

/** Days kept, two weeks to compare, and the rows (a sign-in and a model) kept for one day. */
export const KEPT_DAYS = 14;
const MAX_ROWS = 24;

const FIELDS = { fresh: "input_tokens", cacheWrite: "cache_creation_input_tokens", cacheRead: "cache_read_input_tokens", output: "output_tokens" };
const LABEL = /^[a-z0-9][a-z0-9-]{0,23}$/;
const MODEL = /^[a-zA-Z0-9][a-zA-Z0-9._/@-]{0,79}$/;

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
    const model = MODEL.test(name) ? name : run.model;
    const row = byModel.get(model) ?? { ...splitOf(null), usd: 0 };
    for (const field of Object.keys(FIELDS)) row[field] += split[field];
    // Priced as a coordinator's run is: a model with no known price is never free.
    row.usd = round(row.usd + runCost({ ...run, coordinator: true }, { usageByModel: { [model]: each } }).costUsd);
    byModel.set(model, row);
  }
  const models = [...byModel].slice(0, MAX_ROWS).map(([model, row]) => ({ model, ...row, hitRate: hitRate(row) }));
  const total = splitOf(null);
  for (const row of models) for (const field of Object.keys(FIELDS)) total[field] += row[field];
  return { ...total, hitRate: hitRate(total), models };
}

/** The kept days with a finished run added to `day`: newest `KEPT_DAYS`, one row for each sign-in and model. */
export function keepUsage(days, day, run, usage) {
  const kept = days !== null && typeof days === "object" ? days : {};
  const { account, slot } = accountOf(run);
  const rows = (kept[day] ?? []).map((row) => ({ ...row }));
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
  const newest = Object.keys({ ...kept, [day]: rows }).sort().slice(-KEPT_DAYS);
  return Object.fromEntries(newest.map((name) => [name, name === day ? rows : kept[name]]));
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
