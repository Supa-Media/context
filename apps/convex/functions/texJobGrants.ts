/**
 * Grants for Tex's own scheduled jobs (dreams, check-ins, housekeeping),
 * asked for when Tex's own schedule says one is due. Registrations only; the
 * logic is in `lib/texJobGrant.ts`. Tex keeps the schedule; Context keeps who
 * may be acted for and the grant.
 */

import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { internalQuery } from "../_generated/server";
import { personalWorkspaceOf } from "./textLinks";
import { accountTimeZone } from "./lib/routines/access";
import { effectiveTimeZone } from "./lib/routines/model";
import { internalMutation } from "./lib/rowWatch/mutations";
import { MAX_LINKED_PAGE, endTexJobHandler, grantTexJobHandler, type GrantedJob } from "./lib/texJobGrant";
import { endedGrants, type HeldGrant } from "./lib/texJobs";
import { grantRoutineRun } from "./lib/routines/runs";

const job = v.union(v.literal("dream"), v.literal("heartbeat"), v.literal("housekeeping"));

/** `routine`: the grant of a writer's claimed runs, in the workspace they are in; the other jobs find their person's own. */
export const grantTexJob = internalMutation({
  args: {
    userId: v.id("users"),
    job: v.union(job, v.literal("routine")),
    workspaceId: v.optional(v.id("workspaces")),
    token: v.object({ hashedAccessToken: v.string(), hashedRefreshToken: v.string() }),
    kind: v.optional(v.literal("attention")),
  },
  returns: v.union(
    v.null(),
    v.object({ grantId: v.id("oauthGrants"), fresh: v.boolean(), workspaceId: v.id("workspaces"), timeZone: v.string(), phones: v.array(v.string()) }),
    v.object({ grantId: v.id("oauthGrants"), fresh: v.boolean() }),
  ),
  handler: async (ctx, { job, workspaceId, ...args }): Promise<GrantedJob | HeldGrant | null> =>
    job !== "routine" ? await grantTexJobHandler(ctx, { ...args, job }) : workspaceId === undefined ? null : await grantRoutineRun(ctx, { workspaceId, userId: args.userId, token: args.token }),
});

export const endTexJob = internalMutation({
  args: { userId: v.id("users"), job, hashedAccessToken: v.optional(v.string()), texted: v.optional(v.boolean()), kind: v.optional(v.literal("attention")) },
  returns: v.object({ status: v.union(v.literal("ended"), v.literal("unknown")), ended: endedGrants }),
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

/**
 * Whom a job grant or end is for: a users id as itself, or a PERSONAL
 * workspace id as its one owner (Tex's routines name a person by their
 * personal workspace). A shared workspace, an ambiguous or missing owner, or
 * any other string is null, the same null as an unknown id, so the answer says
 * nothing about which it was. The grant's own checks still run on the owner.
 */
export const resolveGrantUserId = internalQuery({
  args: { userId: v.string() },
  returns: v.union(v.id("users"), v.null()),
  handler: async (ctx, { userId: raw }) => {
    const userId = ctx.db.normalizeId("users", raw);
    if (userId !== null) return userId;
    const workspaceId = ctx.db.normalizeId("workspaces", raw);
    if (workspaceId === null) return null;
    const workspace = await ctx.db.get(workspaceId);
    if (workspace === null || workspace.kind !== "personal") return null;
    const owners = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_workspace_role", (q) => q.eq("workspaceId", workspaceId).eq("role", "owner"))
      .take(2);
    if (owners.length !== 1) return null;
    const owner = owners[0]!.userId;
    // The workspace the grant would land on must be this one, so an id never
    // reaches a grant on a different workspace than the one it named.
    if (workspace.createdBy !== owner || (await personalWorkspaceOf(ctx, owner)) !== workspaceId) return null;
    return owner;
  },
});
