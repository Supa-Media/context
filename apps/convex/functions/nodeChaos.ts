/**
 * The chaos score's daily history, for "a week ago". The score itself is counted at read time from the served keys and
 * what each workspace's object says of its notes (`apps/mcp/src/chaos/live.js`, `lib/nodes/objectFacts.ts`).
 */

import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { CHAOS_DAYS, dayOf } from "./lib/nodes/facts";

/** The score some days ago for both audiences: the closest recorded day at or before then. */
export const history = internalQuery({
  args: { workspaceId: v.id("workspaces"), daysAgo: v.number(), now: v.number() },
  returns: v.object({
    then: v.union(v.null(), v.object({ all: v.number(), team: v.number() })),
  }),
  handler: async (ctx, { workspaceId, daysAgo, now }) => {
    const target = dayOf(now - daysAgo * 86_400_000);
    const row = await ctx.db
      .query("nodeChaosDays")
      .withIndex("by_workspace_day", (q) => q.eq("workspaceId", workspaceId).lte("day", target))
      .order("desc")
      .first();
    return { then: row === null ? null : { all: row.all, team: row.team } };
  },
});

const dayValidator = v.object({ day: v.string(), all: v.number(), team: v.number() });

const rounded = (value: number) => Math.round(value * 10) / 10;

/** Record today's score. Days past `CHAOS_DAYS` are dropped. */
export const recordDay = internalMutation({
  args: { workspaceId: v.id("workspaces"), today: dayValidator },
  returns: v.null(),
  handler: async (ctx, { workspaceId, today }) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(today.day) || !Number.isFinite(today.all) || !Number.isFinite(today.team)) return null;
    const fields = { all: rounded(today.all), team: rounded(today.team) };
    const existing = await ctx.db
      .query("nodeChaosDays")
      .withIndex("by_workspace_day", (q) => q.eq("workspaceId", workspaceId).eq("day", today.day))
      .unique();
    if (existing === null) await ctx.db.insert("nodeChaosDays", { workspaceId, day: today.day, ...fields });
    else if (existing.all !== fields.all || existing.team !== fields.team) await ctx.db.patch(existing._id, fields);
    const days = await ctx.db
      .query("nodeChaosDays")
      .withIndex("by_workspace_day", (q) => q.eq("workspaceId", workspaceId))
      .order("desc")
      .collect();
    for (const row of days.slice(CHAOS_DAYS)) await ctx.db.delete(row._id);
    return null;
  },
});
