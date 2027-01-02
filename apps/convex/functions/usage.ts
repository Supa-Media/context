/**
 * Counting what the product is doing, without recording what anyone wrote.
 *
 * ## The line this module is built along
 *
 * There is already a record of what a person did in their own context: the
 * audit trail, in **their** bucket, under `.context/audit/`, which they can read,
 * export and delete. Building the admin dashboard by reading that would
 * quietly convert a customer-owned record into a product-analytics pipeline,
 * which is the move CLAUDE.md's first non-negotiable forbids.
 *
 * So nothing here reads a bucket, and nothing here stores an event. A caller
 * says "one more of *this named thing* happened", and a number goes up. What
 * is structurally absent — not omitted, absent — is any field a path, a query
 * or a note title could occupy. The name comes from a closed list and an
 * unrecognized one is dropped rather than stored, so a compromised or buggy
 * caller cannot fill the table with strings of its choosing.
 *
 * ## Where the counts are
 *
 * The product's own counters are the gateway's Analytics Engine points
 * (`lib/adminFns/usageCounts.ts`) since 2027-01-02. What is written here is the
 * Premium breakdown alone (`usageHourly`).
 *
 * ## Reporting is best-effort, and must never fail the thing it counts
 *
 * A search that works but cannot be counted is a good outcome; a search that
 * fails because the counter was down is not. Every path into here is called
 * behind the response (`ctx.waitUntil` in the gateway), and none of them is on
 * the critical path of anything a person is waiting for.
 */

import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { internalQuery, type MutationCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { internal } from "../_generated/api";
import { usageOnRecord, type UsageOnRecord } from "./lib/adminFns/usage";
import { premiumFeaturesOn } from "./lib/premium";
import {
  dayKey,
  HOURLY_RETENTION_DAYS,
  hourOf,
  isHourlyMetric,
  isTokenMethod,
  MAX_MODELS_PER_WORKSPACE_DAY,
  MAX_TOKEN_EVENT_COUNT,
  normalizeModel,
} from "./lib/usage";

/**
 * What `admin.usageReport` needs from here: the counters from before 2027-01-02, which are rows nothing writes any
 * more, and who to leave out of the ones Analytics Engine holds since (`lib/adminFns/usageCounts.ts`). Internal: only
 * that report asks, after the staff check.
 */
export const record = internalQuery({
  args: { days: v.optional(v.number()), leaveOutStaff: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<UsageOnRecord> => await usageOnRecord(ctx, args),
});

/** How much one hourly report may add at once, since the batch arrives over an HTTP route. */
export const MAX_HOURLY_BATCH_EVENTS = 50;

/**
 * Apply a batch of Premium usage analytics (`usageHourly`).
 *
 * Internal: the caller is the gateway's HTTP route, never a client. Bad input is dropped, not
 * rejected, so version skew between gateway and control plane costs a figure,
 * never a tool call.
 *
 * **Premium only.** A workspace whose plan is not paying writes nothing here.
 * Checked once per workspace per batch, from `workspacePlans`, the same row
 * `lib/premium.ts` reads.
 */
export const recordHourly = internalMutation({
  args: {
    events: v.array(
      v.object({
        metric: v.string(),
        workspaceId: v.id("workspaces"),
        userId: v.optional(v.id("users")),
        clientId: v.string(),
        model: v.optional(v.string()),
        method: v.string(),
        count: v.number(),
      }),
    ),
    /** Test seam. Absent means now; never supplied by a remote caller. */
    at: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const now = args.at ?? Date.now();
    const day = dayKey(now);
    const hour = hourOf(now);
    const premium = new Map<string, boolean>();

    let applied = 0;
    for (const event of args.events.slice(0, MAX_HOURLY_BATCH_EVENTS)) {
      if (!isHourlyMetric(event.metric) || !isTokenMethod(event.method)) continue;
      if (event.clientId.length === 0 || event.clientId.length > 128) continue;
      // Zero is nothing to record.
      if (!Number.isFinite(event.count) || event.count < 1) continue;
      const count = Math.min(Math.floor(event.count), MAX_TOKEN_EVENT_COUNT);

      if (!premium.has(event.workspaceId)) {
        premium.set(event.workspaceId, await workspaceIsPaying(ctx, event.workspaceId));
      }
      if (!premium.get(event.workspaceId)) continue;

      const model = await boundedModel(ctx, event.workspaceId, day, normalizeModel(event.model));
      await bumpHourly(ctx, {
        day,
        hour,
        workspaceId: event.workspaceId,
        userId: event.userId,
        clientId: event.clientId,
        model,
        metric: event.metric,
        method: event.method,
      }, count);
      applied += 1;
    }
    // Nothing here is kept for any workspace named: the gateway stops sending for an hour (`apps/mcp/src/usage/batch.js`).
    const none = premium.size > 0 && ![...premium.values()].includes(true);
    return { applied, ...(none ? { kept: false } : {}) };
  },
});

async function workspaceIsPaying(ctx: MutationCtx, workspaceId: Id<"workspaces">): Promise<boolean> {
  const plans = await ctx.db
    .query("workspacePlans")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  return plans.some((plan) => premiumFeaturesOn(plan.status));
}

/**
 * `model`, unless this workspace already has `MAX_MODELS_PER_WORKSPACE_DAY`
 * others today, in which case "other".
 */
async function boundedModel(
  ctx: MutationCtx,
  workspaceId: Id<"workspaces">,
  day: string,
  model: string,
): Promise<string> {
  if (model === "other" || model === "unknown") return model;
  // The common case, one indexed read: this model already has a row today.
  const known = await ctx.db
    .query("usageHourly")
    .withIndex("by_workspace_day_model", (q) =>
      q.eq("workspaceId", workspaceId).eq("day", day).eq("model", model),
    )
    .first();
  if (known !== null) return model;
  // lean: a model new today scans the day's rows to count distinct models,
  // rare by nature; a per-day model list would make it one read.
  const rows = await ctx.db
    .query("usageHourly")
    .withIndex("by_workspace_day", (q) => q.eq("workspaceId", workspaceId).eq("day", day))
    .collect();
  const seen = new Set(rows.map((row) => row.model));
  if (seen.has(model) || seen.size < MAX_MODELS_PER_WORKSPACE_DAY) return model;
  return "other";
}

interface HourlyKey {
  day: string;
  hour: number;
  workspaceId: Id<"workspaces">;
  userId: Id<"users"> | undefined;
  clientId: string;
  model: string;
  metric: string;
  method: string;
}

async function bumpHourly(ctx: MutationCtx, key: HourlyKey, count: number): Promise<void> {
  const existing = await ctx.db
    .query("usageHourly")
    .withIndex("by_key", (q) =>
      q
        .eq("workspaceId", key.workspaceId)
        .eq("day", key.day)
        .eq("hour", key.hour)
        .eq("metric", key.metric)
        .eq("clientId", key.clientId)
        .eq("model", key.model)
        .eq("method", key.method)
        .eq("userId", key.userId),
    )
    .unique();
  if (existing === null) {
    await ctx.db.insert("usageHourly", { ...key, count });
    return;
  }
  await ctx.db.patch(existing._id, { count: existing.count + count });
}

/** How many old hourly rows one prune pass deletes; the cron runs again tomorrow. */
const PRUNE_BATCH = 4_000;

/** Delete `usageHourly` rows older than `HOURLY_RETENTION_DAYS`. Daily cron. */
export const pruneHourly = internalMutation({
  args: { at: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const cutoff = dayKey((args.at ?? Date.now()) - HOURLY_RETENTION_DAYS * 86_400_000);
    const old = await ctx.db
      .query("usageHourly")
      .withIndex("by_day", (q) => q.lt("day", cutoff))
      .take(PRUNE_BATCH);
    for (const row of old) await ctx.db.delete(row._id);
    return { deleted: old.length };
  },
});

/**
 * Delete a deleted workspace's `usageHourly` rows, a batch at a time.
 *
 * Unlike `usageDaily`, these go with the workspace: they name the agents and
 * models a customer used, hour by hour, which is theirs to take with them, not
 * ours to keep. Scheduled from `deleteWorkspaceCascade` and rescheduling
 * itself, because a year of rows can outgrow one mutation.
 */
export const purgeWorkspaceHourly = internalMutation({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("usageHourly")
      .withIndex("by_workspace_day", (q) => q.eq("workspaceId", args.workspaceId))
      .take(PRUNE_BATCH);
    for (const row of rows) await ctx.db.delete(row._id);
    if (rows.length === PRUNE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.functions.usage.purgeWorkspaceHourly, args);
    }
    return { deleted: rows.length };
  },
});
