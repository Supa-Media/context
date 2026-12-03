/**
 * The comment email digest, sent (projects/doc-collaboration, part 1d). The workspace object composes one email for
 * one account (`apps/mcp/src/workspaceStore/commentEmailRun.js`), over the gateway's secret, at a time its own clock
 * chose (at most one every 4 hours plus an end-of-day roundup, nothing 9 PM to 8 AM in the person's zone). This module
 * is the part that leaves the building.
 *
 * ## The object names an account, never an address
 *
 * The address is read here, off the account, and only when the account is a **live member** of the workspace the
 * email is about and its address is verified: the rule `formNotify.ts` holds for the same reason. A caller holding
 * the gateway's secret can mail a member of a workspace about that workspace and nobody else, and removing someone's
 * membership stops their email without anything in the object changing.
 *
 * ## Nothing is kept
 *
 * The subject and text carry comment words the object already judged this person may read (it re-reads them at their
 * own clearance at send time). They go to Resend in this request and are never written to this database, logged, or
 * passed to a scheduled job, whose arguments would be persisted. Logs carry the workspace, a stable reason and a
 * status: never the address, the subject or the text.
 *
 * ## What bounds the volume
 *
 * The object's clock is the policy; `DAILY_LIMIT` here is the fence in case that clock is wrong or the secret is
 * misused: a member gets at most that many comment emails from one workspace a day.
 */

import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import type { Id } from "../_generated/dataModel";
import { zoneOf } from "./lib/texCheckIn";
import { tryConsumeRateLimit } from "./lib/rateLimit";

/** Comment emails one member may get from one workspace in a day: the object sends at most about five. */
export const DAILY_LIMIT = 8;
const DAY_MS = 24 * 60 * 60 * 1000;

/** A member's verified address and zone, when the account is a live member of the workspace; null otherwise. */
export const recipient = internalQuery({
  args: { workspaceId: v.string(), userId: v.string() },
  returns: v.union(v.null(), v.object({ email: v.string(), timeZone: v.string() })),
  handler: async (ctx, args) => {
    const workspaceId = ctx.db.normalizeId("workspaces", args.workspaceId);
    const userId = ctx.db.normalizeId("users", args.userId);
    if (workspaceId === null || userId === null) return null;
    const membership = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_workspace_user", (q) => q.eq("workspaceId", workspaceId).eq("userId", userId))
      .first();
    if (membership === null) return null;
    const user = await ctx.db.get(userId);
    if (user === null || typeof user.email !== "string" || user.emailVerificationTime === undefined) return null;
    return { email: user.email, timeZone: await zoneOf(ctx, userId as Id<"users">) };
  },
});

/** One off this member's daily allowance from this workspace; false when it is spent. */
export const claim = internalMutation({
  args: { workspaceId: v.string(), userId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) =>
    await tryConsumeRateLimit(ctx, { key: `comment.email:${args.workspaceId}:${args.userId}`, limit: DAILY_LIMIT, windowMs: DAY_MS }),
});
