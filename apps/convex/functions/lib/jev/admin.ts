/**
 * Staff views of Jev: usage and cost per feature, and the kill switches.
 * Registered in `functions/admin.ts`, behind `requireAdmin`.
 */

import type { MutationCtx } from "../../../_generated/server";
import { ALL_JEV_FEATURES, isJevFeature } from "./features";


/** Flip one feature, or "*" for all of them. `null` clears it back to the registry default. */
export async function setJevSwitchHandler(
  ctx: MutationCtx,
  args: { feature: string; off: boolean | null; reason?: string },
): Promise<{ feature: string; off: boolean | null }> {
  if (args.feature !== ALL_JEV_FEATURES && !isJevFeature(args.feature)) {
    throw new Error(`Unknown Jev feature "${args.feature}".`);
  }
  const row = await ctx.db
    .query("jevSwitches")
    .withIndex("by_feature", (q) => q.eq("feature", args.feature))
    .unique();
  if (args.off === null) {
    if (row) await ctx.db.delete(row._id);
    return { feature: args.feature, off: null };
  }
  const patch = { off: args.off, updatedAt: Date.now(), ...(args.reason ? { reason: args.reason.slice(0, 200) } : {}) };
  if (row) await ctx.db.patch(row._id, patch);
  else await ctx.db.insert("jevSwitches", { feature: args.feature, ...patch });
  return { feature: args.feature, off: args.off };
}

