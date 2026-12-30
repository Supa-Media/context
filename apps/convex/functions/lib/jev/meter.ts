/**
 * The meter and the switches, as pure functions and database reads.
 *
 * Kept apart from `client.ts` so the rules are testable without a Worker and
 * without an action: a gate is a query, a record is a mutation.
 */

import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { planFor, statusOf } from "../billing/plan";
import { premiumFeaturesOn } from "../premium";
import { ALL_JEV_FEATURES, JEV_FEATURES, type JevFeature, type JevFeatureName } from "./features";
import { OPUS_MODEL, SONNET_MODEL } from "./models";

/** Clef's published price: input tokens (Cloudflare's model page, 2026-10-05). Was Jev's $0.042. */
export const DEFAULT_USD_PER_MTOK = 0.24;
/** Four characters a token is the usual English estimate; the Worker does not pass on the model's count. */
export const CHARS_PER_TOKEN = 4;

/** US dollars per million tokens, for each token kind a written answer can spend. */
export interface ModelUsdPerMtok {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/**
 * The writing models' list prices, in US dollars per million tokens, keyed by
 * the exact model name the gateway reports. Source: Anthropic's and
 * Cloudflare's published price pages, 2026-10-08. These are our list prices:
 * a plan's free credit may pay the bill, but the meter still prices each turn
 * at list so the cap and the usage page mean the same thing on every plan.
 *
 * Cache reads and writes are separate rates, so a cached prompt is priced as
 * the provider bills it, not at the input rate.
 */
export const MODEL_USD_PER_MTOK: ReadonlyMap<string, ModelUsdPerMtok> = new Map([
  // Tex staff Flash list price. Actual provider charges are in Tex's per-request spend log.
  ["deepseek/deepseek-v4.1-flash-1214", { input: 0.0549, output: 0.2196, cacheRead: 0.001098, cacheWrite: 0.0549 }],
  ["@cf/zai-org/glm-4.7-flash", { input: 0.06, output: 0.4, cacheRead: 0.06, cacheWrite: 0.06 }],
  ["anthropic/claude-haiku-5-5", { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 }],
  // Tex's thinking tier and the setups that name Sonnet: Anthropic's list price, 2026-10-24.
  // Before this row they fell back to GLM's rates, so a planned turn's Opus rounds were counted at a fiftieth of their price or less.
  [OPUS_MODEL, { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 }],
  [SONNET_MODEL, { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 }],
  // What a bot's card may name (`packages/shared/src/botRunner.cjs` has the same list prices).
  ["anthropic/claude-opus-5-6", { input: 4, output: 20, cacheRead: 0.4, cacheWrite: 5 }],
  ["anthropic/claude-sonnet-5-6", { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 }],
  ["anthropic/claude-fable-5-2", { input: 8, output: 40, cacheRead: 0.8, cacheWrite: 10 }],
  // Tex's make_picture (its `gateway/agent/pictureMaker.js`): Google's list price, 2026-10-19.
  // A 1K picture is 1,290 output tokens on 2.5 Flash Image, about $0.039; 1,120 on 3.1 Flash-Lite, $0.034.
  ["google/gemini-2.5-flash-image", { input: 0.3, output: 30, cacheRead: 0.03, cacheWrite: 0.3 }],
  ["google/gemini-3.1-flash-lite-image", { input: 0.25, output: 30, cacheRead: 0.25, cacheWrite: 0.25 }],
]);

/** The row a model we do not price falls back to: GLM-4.7 Flash, today's built-in model. */
export const WRITING_USD_PER_MTOK: ModelUsdPerMtok = MODEL_USD_PER_MTOK.get("@cf/zai-org/glm-4.7-flash")!;

export function writingPriceFor(model: string | null | undefined): ModelUsdPerMtok {
  return (model && MODEL_USD_PER_MTOK.get(model)) || WRITING_USD_PER_MTOK;
}

/**
 * Micro-US-dollars for one written answer's tokens. Dollars per million tokens
 * is the same number as micro-dollars per token, so each count multiplies its
 * rate directly.
 */
export function writingCostMicroUsd(usage: {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
  model?: string | null;
}): number {
  const price = writingPriceFor(usage.model);
  return Math.round(
    usage.input * price.input +
      usage.output * price.output +
      (usage.cacheRead ?? 0) * price.cacheRead +
      (usage.cacheWrite ?? 0) * price.cacheWrite,
  );
}

export type JevRefusal = "disabled" | "switched_off" | "not_premium" | "daily_cap";

export function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function estimateTokens(chars: number): number {
  return Math.ceil(chars / CHARS_PER_TOKEN);
}

/** Price per million tokens, overridable per deployment without a code change. */
export function usdPerMtok(env: Record<string, string | undefined> = process.env): number {
  const raw = Number(env.JEV_USD_PER_MTOK);
  return Number.isFinite(raw) && raw >= 0 && env.JEV_USD_PER_MTOK?.trim() ? raw : DEFAULT_USD_PER_MTOK;
}

export function costMicroUsd(tokens: number, env: Record<string, string | undefined> = process.env): number {
  return Math.round(tokens * usdPerMtok(env));
}

/**
 * `JEV_DISABLED` in the deployment's environment: "all" (or "*", "1", "true")
 * stops every feature, or a comma list names some. The hard stop that needs
 * no database write and survives a bad switch row.
 */
export function disabledByEnv(feature: string, env: Record<string, string | undefined> = process.env): boolean {
  const raw = (env.JEV_DISABLED ?? "").trim().toLowerCase();
  if (!raw) return false;
  if (["all", "*", "1", "true", "yes"].includes(raw)) return true;
  return raw.split(",").map((part) => part.trim()).includes(feature.toLowerCase());
}

async function switchRow(ctx: QueryCtx, feature: string) {
  return await ctx.db
    .query("jevSwitches")
    .withIndex("by_feature", (q) => q.eq("feature", feature))
    .unique();
}

/** On or off for everybody, from the env, the "*" switch, the feature's switch, then its default. */
export async function featureIsOn(ctx: QueryCtx, feature: JevFeatureName): Promise<boolean> {
  if (disabledByEnv(feature)) return false;
  const all = await switchRow(ctx, ALL_JEV_FEATURES);
  if (all?.off === true) return false;
  const own = await switchRow(ctx, feature);
  if (own) return !own.off;
  return JEV_FEATURES[feature].onByDefault;
}

export async function usageRow(ctx: QueryCtx, day: string, feature: string, workspaceId: Id<"workspaces">) {
  return await ctx.db
    .query("jevUsage")
    .withIndex("by_day_feature_workspace", (q) => q.eq("day", day).eq("feature", feature).eq("workspaceId", workspaceId))
    .unique();
}

/** Whether the workspace's plan is paying right now. Asked at the moment of use. */
export async function isPaying(ctx: QueryCtx, workspaceId: Id<"workspaces">): Promise<boolean> {
  return premiumFeaturesOn(statusOf(await planFor(ctx, workspaceId)));
}

/**
 * The daily cap that applies to this workspace: the paying cap, or for a
 * free workspace on a feature open to every plan, its free cap (none: zero).
 * Null for a feature no count refuses.
 */
export function capFor(feature: JevFeatureName, paying: boolean): number | null {
  const def: JevFeature = JEV_FEATURES[feature];
  if (def.dailyCallsPerWorkspace === null) return null;
  if (def.plan === "everyone" && !paying) return def.dailyCallsFree ?? 0;
  return def.dailyCallsPerWorkspace;
}

/**
 * The most turns a workspace's background jobs may run in a UTC day: job parts
 * and their reports to the chat's own turn. Not a product cap, which jobs are
 * exempt from (Dev2, 2026-10-31: three restarted jobs once used up the day's
 * 100 in five minutes, and every text after was refused). A ceiling on a
 * runaway, and on a texting grant that claims every turn is a job's: each job
 * is started by a counted turn, at most 3 run per chat and each runs at most
 * 10 parts, so 500 is many days' real use.
 */
export const BACKGROUND_TURNS_PER_DAY = 500;
/** The most seat runs (SUPA-254) one person's Tex answers in a UTC day, apart from the person's own daily cap. */
export const SEAT_RUNS_PER_DAY = 50;

/**
 * May this workspace use this feature right now, and for how many requests?
 * Asked at the moment of use, never cached across a run's start.
 * A "premium" feature refuses a workspace that is not paying; an "everyone"
 * feature never does, and only its cap differs (`capFor`).
 */
export async function gate(
  ctx: QueryCtx,
  feature: JevFeatureName,
  workspaceId: Id<"workspaces">,
  now: number,
  { background = false, seat = false }: { background?: boolean; seat?: boolean } = {},
): Promise<{ allowed: true; remaining: number } | { allowed: false; reason: JevRefusal }> {
  if (disabledByEnv(feature)) return { allowed: false, reason: "disabled" };
  if (!(await featureIsOn(ctx, feature))) return { allowed: false, reason: "switched_off" };
  const paying = await isPaying(ctx, workspaceId);
  if (JEV_FEATURES[feature].plan === "premium" && !paying) return { allowed: false, reason: "not_premium" };
  const cap = capFor(feature, paying);
  if (cap === null) return { allowed: true, remaining: Number.MAX_SAFE_INTEGER };
  const used = await usageRow(ctx, utcDay(now), feature, workspaceId);
  // A background job's turn is held only to its own runaway ceiling, never to the person's cap (Dev2, 2026-10-31).
  const remaining = seat
    ? SEAT_RUNS_PER_DAY - (used?.seat ?? 0)
    : background
      ? BACKGROUND_TURNS_PER_DAY - (used?.background ?? 0)
      : cap - ((used?.calls ?? 0) + (used?.failed ?? 0));
  if (remaining <= 0) return { allowed: false, reason: "daily_cap" };
  return { allowed: true, remaining };
}

export interface UsageDelta {
  calls: number;
  /** A background job's turns (`jevUsage.background`): never in `calls`, so never against the cap. */
  background?: number;
  /** Seat runs (SUPA-254, `jevUsage.seat`): never in `calls`, held to `SEAT_RUNS_PER_DAY`. */
  seat?: number;
  failed: number;
  refused: number;
  questions: number;
  tokens: number;
  ms: number;
  /**
   * Cost already known exactly, from written answers' own token counts. Added
   * to the estimate for `tokens` that were not written ones.
   */
  writtenMicroUsd?: number;
  /** Of `tokens`, those already priced in `writtenMicroUsd`. */
  writtenTokens?: number;
}

/** A model name as the gateway reports it, e.g. "anthropic/claude-haiku-5-5". Anything else is never stored. */
export const MODEL_NAME = /^[\w@./:-]{1,128}$/;

/** One model's spend in one report, numbers only. */
export interface ModelUsage {
  calls: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costMicroUsd: number;
}

/**
 * Add one model's share of a report to `aiModelUsage`, for today's UTC day.
 * A name that fails `MODEL_NAME` is ignored, and so is an all-zero report, so
 * a caller can pass what it has without checking. Costs must be the same
 * figures `addUsage` was given for the same report, so the two tables agree.
 */
export async function addModelUsage(
  ctx: MutationCtx,
  feature: string,
  workspaceId: Id<"workspaces">,
  model: string,
  usage: ModelUsage,
  now: number,
): Promise<void> {
  if (!MODEL_NAME.test(model)) return;
  const counts = [usage.calls, usage.input, usage.output, usage.cacheRead, usage.cacheWrite, usage.costMicroUsd];
  if (counts.every((n) => n === 0)) return;
  const day = utcDay(now);
  const row = await ctx.db
    .query("aiModelUsage")
    .withIndex("by_day_feature_model_workspace", (q) =>
      q.eq("day", day).eq("feature", feature).eq("model", model).eq("workspaceId", workspaceId),
    )
    .unique();
  if (row) {
    await ctx.db.patch(row._id, {
      calls: row.calls + usage.calls,
      inputTokens: row.inputTokens + usage.input,
      outputTokens: row.outputTokens + usage.output,
      cacheReadTokens: row.cacheReadTokens + usage.cacheRead,
      cacheWriteTokens: row.cacheWriteTokens + usage.cacheWrite,
      costMicroUsd: row.costMicroUsd + usage.costMicroUsd,
      updatedAt: now,
    });
    return;
  }
  await ctx.db.insert("aiModelUsage", {
    day,
    feature,
    model,
    workspaceId,
    calls: usage.calls,
    inputTokens: usage.input,
    outputTokens: usage.output,
    cacheReadTokens: usage.cacheRead,
    cacheWriteTokens: usage.cacheWrite,
    costMicroUsd: usage.costMicroUsd,
    updatedAt: now,
  });
}

export async function addUsage(
  ctx: MutationCtx,
  feature: JevFeatureName,
  workspaceId: Id<"workspaces">,
  delta: UsageDelta,
  now: number,
): Promise<void> {
  const day = utcDay(now);
  const { writtenMicroUsd = 0, writtenTokens = 0, background = 0, seat = 0, ...counts } = delta;
  const cost = costMicroUsd(Math.max(0, counts.tokens - writtenTokens)) + writtenMicroUsd;
  const row = await usageRow(ctx, day, feature, workspaceId);
  if (row) {
    await ctx.db.patch(row._id, {
      calls: row.calls + counts.calls,
      failed: row.failed + counts.failed,
      refused: row.refused + counts.refused,
      questions: row.questions + counts.questions,
      tokens: row.tokens + counts.tokens,
      costMicroUsd: row.costMicroUsd + cost,
      ms: row.ms + counts.ms,
      ...(background !== 0 ? { background: (row.background ?? 0) + background } : {}),
      ...(seat !== 0 ? { seat: (row.seat ?? 0) + seat } : {}),
      updatedAt: now,
    });
    return;
  }
  await ctx.db.insert("jevUsage", { day, feature, workspaceId, ...counts, ...(background !== 0 ? { background } : {}), ...(seat !== 0 ? { seat } : {}), costMicroUsd: cost, updatedAt: now });
}
