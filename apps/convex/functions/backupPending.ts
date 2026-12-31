/**
 * A workspace whose managed bucket never landed: retried, and counted (setup under 3 s, approved by Billy,
 * 2026-12-01; `@supa projects/tex-onboarding/setup-under-3s.md`).
 *
 * A workspace's managed bucket is its backup copy. Once setup stops waiting for it, a bucket that failed or stalled
 * leaves a workspace working but without its backup, and nothing tried again: `provisionManagedStorage` ran once
 * and recorded `failed`. This retries it, and gives an operator the count of workspaces still without one.
 *
 * - **Retried:** for a workspace with no storage yet, a `failed` attempt with a reason that can pass (Cloudflare refused, or something else failed), and a
 *   `running` one that has not moved in 15 minutes (the action died). Every 10 minutes in a workspace's first hour,
 *   hourly after that, and never after its first week: a bucket still refused then is a person's to see, not a loop.
 *   `provisionManagedStorage` re-reads every precondition and adopts a bucket of the same name, so a retry is safe.
 * - **Counted:** how many are pending, by reason, and the oldest, in minutes. Counts only, no names: the workflow log
 *   that prints it is public.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { internalQuery, type QueryCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";

const MINUTE = 60_000;
/** Reasons another attempt can fix. `NOT_ENTITLED`, `MOVE_IN_PROGRESS`, `ALREADY_BOUND`, `NOT_CONFIGURED` it cannot. */
export const RETRYABLE = new Set(["CLOUDFLARE_REFUSED", "PROVISION_FAILED"]);
/** A `running` attempt this old has stopped: an action is cut off long before. */
export const STALLED_AFTER_MS = 15 * MINUTE;
/** The most retried in one pass. */
const BATCH = 25;

/** Whether `plan`'s workspace is due another attempt now. */
export function retryDue(plan: Pick<Doc<"workspacePlans">, "managedProvisioning" | "managedProvisioningError" | "managedProvisioningAt">, bornAt: number, now: number): boolean {
  const at = plan.managedProvisioningAt;
  if (at === undefined) return false;
  if (now - bornAt > 7 * 24 * 60 * MINUTE) return false;
  if (plan.managedProvisioning === "running") return now - at >= STALLED_AFTER_MS;
  if (plan.managedProvisioning !== "failed") return false;
  if (!RETRYABLE.has(plan.managedProvisioningError ?? "")) return false;
  const wait = now - bornAt < 60 * MINUTE ? 10 * MINUTE : 60 * MINUTE;
  return now - at >= wait;
}

/** No retry or stale warning is due for the first ten minutes. The index
 * skips those rows and their workspace and binding reads for the timer.
 * Keep them in the operator count, including non-retryable failures. */
async function plansToRead(ctx: QueryCtx, now: number, retryableOnly: boolean) {
  const since = now - 7 * 24 * 60 * MINUTE;
  const running = await ctx.db
    .query("workspacePlans")
    .withIndex("by_managed_provisioning", (q) => {
      const span = q.eq("managedProvisioning", "running").gte("managedProvisioningAt", since);
      return retryableOnly ? span.lte("managedProvisioningAt", now - 10 * MINUTE) : span;
    })
    .take(500);
  // The retry keeps only fixable reasons before it takes a page, so failures it cannot fix never fill its page (Pass
  // 19 F-14). A filter on the state index, not an index of its own: the billing table is leaving Convex, and nothing
  // new is added to it (docs/decisions/storage-and-credentials/convex-auth-only.md).
  const failed = await ctx.db
    .query("workspacePlans")
    .withIndex("by_managed_provisioning", (q) => {
      const span = q.eq("managedProvisioning", "failed").gte("managedProvisioningAt", since);
      return retryableOnly ? span.lte("managedProvisioningAt", now - 10 * MINUTE) : span;
    })
    .filter((q) => (retryableOnly ? q.or(...[...RETRYABLE].map((reason) => q.eq(q.field("managedProvisioningError"), reason))) : true))
    .take(500);
  return [...failed, ...running];
}

async function pending(ctx: QueryCtx, now: number, retryableOnly = false) {
  const out: { plan: Doc<"workspacePlans">; bornAt: number }[] = [];
  for (const plan of await plansToRead(ctx, now, retryableOnly)) {
    const workspace = await ctx.db.get(plan.workspaceId);
    if (workspace === null) continue;
    // A first bucket only. A workspace that has storage is moving it (`runManagedStorageMigration` has its own
    // retries), and a long copy must never be restarted under it.
    const bound = await ctx.db
      .query("storageBindings")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", plan.workspaceId))
      .first();
    if (bound !== null) continue;
    out.push({ plan, bornAt: workspace._creationTime });
  }
  return out;
}

/** Every 10 minutes (`crons.ts`): try again where a bucket failed or stalled, and log the count still pending. */
export const retryPendingBackups = internalMutation({
  args: {},
  returns: v.object({ queued: v.number(), pending: v.number() }),
  handler: async (ctx) => {
    const now = Date.now();
    const all = await pending(ctx, now, true);
    let queued = 0;
    for (const { plan, bornAt } of all) {
      if (queued >= BATCH || !retryDue(plan, bornAt, now)) continue;
      // Stamped now, so the next pass waits its full interval even if this attempt never starts.
      await ctx.db.patch(plan._id, { managedProvisioning: "running", managedProvisioningAt: now, updatedAt: now });
      await ctx.scheduler.runAfter(queued * 1_000, internal.functions.managedProvisioning.provisionManagedStorage, {
        workspaceId: plan.workspaceId,
      });
      queued += 1;
    }
    const stale = all.filter(({ plan }) => now - (plan.managedProvisioningAt ?? now) >= 10 * MINUTE).length;
    if (stale > 0) console.warn(JSON.stringify({ event: "managed_backup_pending", pending: stale, queued }));
    return { queued, pending: all.length };
  },
});

/** How many workspaces have no managed bucket yet, by reason, and the oldest in minutes. Counts only. */
export const pendingBackups = internalQuery({
  args: {},
  returns: v.object({ total: v.number(), byReason: v.record(v.string(), v.number()), oldestMinutes: v.number() }),
  handler: async (ctx) => {
    const now = Date.now();
    const all = await pending(ctx, now);
    const byReason: Record<string, number> = {};
    let oldest = 0;
    for (const { plan } of all) {
      const reason = plan.managedProvisioning === "running" ? "RUNNING" : (plan.managedProvisioningError ?? "UNKNOWN");
      byReason[reason] = (byReason[reason] ?? 0) + 1;
      oldest = Math.max(oldest, now - (plan.managedProvisioningAt ?? now));
    }
    return { total: all.length, byReason, oldestMinutes: Math.floor(oldest / MINUTE) };
  },
});
