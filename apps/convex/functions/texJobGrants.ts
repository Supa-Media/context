/**
 * Grants for Tex's own scheduled jobs (dreams, check-ins, housekeeping),
 * asked for when Tex's own schedule says one is due. Registrations only; the
 * logic is in `lib/texJobGrant.ts`. Tex keeps the schedule; Context keeps who
 * may be acted for and the grant.
 */

import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { MAX_LINKED_PAGE, endTexJobHandler, grantTexJobHandler } from "./lib/texJobGrant";

const job = v.union(v.literal("dream"), v.literal("heartbeat"), v.literal("housekeeping"));

export const grantTexJob = internalMutation({
  args: {
    userId: v.id("users"),
    job,
    token: v.object({ hashedAccessToken: v.string(), hashedRefreshToken: v.string() }),
  },
  returns: v.union(
    v.null(),
    v.object({ token: v.number(), workspaceId: v.id("workspaces"), timeZone: v.string(), phones: v.array(v.string()) }),
  ),
  handler: grantTexJobHandler,
});

export const endTexJob = internalMutation({
  args: { userId: v.id("users"), job },
  returns: v.union(v.literal("ended"), v.literal("unknown")),
  handler: endTexJobHandler,
});

/** One page of the people with a linked phone, for Tex's daily arming of first jobs. Ids only. */
export const linkedPeople = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.object({ userIds: v.array(v.id("users")), cursor: v.union(v.string(), v.null()) }),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query("phoneLinks").paginate({ cursor, numItems: MAX_LINKED_PAGE });
    return {
      userIds: [...new Set(page.page.map((link) => link.userId))],
      cursor: page.isDone ? null : page.continueCursor,
    };
  },
});

/** A user id from outside, as this deployment's own id, or null. */
export const normalizeUserId = internalQuery({
  args: { userId: v.string() },
  returns: v.union(v.id("users"), v.null()),
  handler: async (ctx, { userId }) => ctx.db.normalizeId("users", userId),
});
