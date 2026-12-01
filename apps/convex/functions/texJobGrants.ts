/**
 * Grants for Tex's own scheduled jobs (dreams, check-ins, housekeeping),
 * asked for when Tex's own schedule says one is due. Registrations only; the
 * logic is in `lib/texJobGrant.ts`. Tex keeps the schedule; Context keeps who
 * may be acted for and the grant.
 */

import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { internalQuery } from "../_generated/server";
import { accountTimeZone } from "./lib/routines/access";
import { effectiveTimeZone } from "./lib/routines/model";
import { internalMutation } from "./lib/rowWatch/mutations";
import { MAX_LINKED_PAGE, endTexJobHandler, grantTexJobHandler } from "./lib/texJobGrant";

const job = v.union(v.literal("dream"), v.literal("heartbeat"), v.literal("housekeeping"));

export const grantTexJob = internalMutation({
  args: {
    userId: v.id("users"),
    job,
    token: v.object({ hashedAccessToken: v.string(), hashedRefreshToken: v.string() }),
    kind: v.optional(v.literal("attention")),
  },
  returns: v.union(
    v.null(),
    v.object({ token: v.number(), workspaceId: v.id("workspaces"), timeZone: v.string(), phones: v.array(v.string()) }),
  ),
  handler: grantTexJobHandler,
});

export const endTexJob = internalMutation({
  args: { userId: v.id("users"), job, texted: v.optional(v.boolean()) },
  returns: v.union(v.literal("ended"), v.literal("unknown")),
  handler: endTexJobHandler,
});

/** One page of the people with a linked phone, each with their zone, for Tex's daily arming of first jobs. No phones. */
export const linkedPeople = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.object({
    people: v.array(v.object({ userId: v.id("users"), timeZone: v.string() })),
    cursor: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query("phoneLinks").paginate({ cursor, numItems: MAX_LINKED_PAGE });
    const people: Array<{ userId: Id<"users">; timeZone: string }> = [];
    for (const userId of new Set(page.page.map((link) => link.userId))) {
      people.push({ userId, timeZone: effectiveTimeZone(undefined, await accountTimeZone(ctx, userId)) });
    }
    return { people, cursor: page.isDone ? null : page.continueCursor };
  },
});

/** Whose a texting phone is, with their zone, so Tex's text arms that person's jobs; null for a phone nobody linked. */
export const personOfPhone = internalQuery({
  args: { phone: v.string() },
  returns: v.union(v.null(), v.object({ userId: v.id("users"), timeZone: v.string() })),
  handler: async (ctx, { phone }) => {
    const link = await ctx.db
      .query("phoneLinks")
      .withIndex("by_phone", (q) => q.eq("phone", phone))
      .first();
    if (link === null) return null;
    return { userId: link.userId, timeZone: effectiveTimeZone(undefined, await accountTimeZone(ctx, link.userId)) };
  },
});

/** A user id from outside, as this deployment's own id, or null. */
export const normalizeUserId = internalQuery({
  args: { userId: v.string() },
  returns: v.union(v.id("users"), v.null()),
  handler: async (ctx, { userId }) => ctx.db.normalizeId("users", userId),
});
