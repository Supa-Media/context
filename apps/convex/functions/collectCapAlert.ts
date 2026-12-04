/**
 * A collect link nearing its cap tells the person who made it, once (forms cut
 * A2b; `projects/forms-and-tables/about.md`, asked by Grok Bot for Seyi,
 * 2026-12-04).
 *
 * A public form's link takes at most its cap of answers (500 by default), and
 * Turnstile is the only other bound on a stranger posting. A flood fills the
 * cap and then the form stops taking answers, which is the safe failure, but
 * until now nobody was told. `spendCollectSlot` marks the row and schedules
 * `deliver` when an answer takes the link to 80% of its cap; that marking is
 * what makes this once per link.
 *
 * The mail goes to the link's creator, who chose to publish it, while they are
 * still a member of the workspace and have a verified address. It carries
 * counts and the form's path, never an answer: the creator may not be allowed
 * to read the answers file, and this module does not ask.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction, internalQuery } from "../_generated/server";
import { DEFAULT_COLLECT_CAP } from "./lib/collectLimits";
import { renderCollectNearCap } from "./lib/formNotifyEmail";
import { send } from "./formNotify";

/** Who to tell and what, or `null` when nobody can be. INTERNAL. */
export const recipientFor = internalQuery({
  args: { shareId: v.id("noteShares") },
  returns: v.union(
    v.null(),
    v.object({
      workspaceId: v.id("workspaces"),
      recipientUserId: v.id("users"),
      email: v.string(),
      workspaceName: v.string(),
      workspaceSlug: v.string(),
      notePath: v.string(),
      taken: v.number(),
      cap: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.shareId);
    if (row === null || row.status !== "active" || row.mode !== "collect") return null;
    const workspace = await ctx.db.get(row.workspaceId);
    if (workspace === null || workspace.slug === undefined) return null;
    // A creator who has since left the workspace is not mailed about it.
    const membership = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_workspace_user", (q) => q.eq("workspaceId", row.workspaceId).eq("userId", row.createdBy))
      .unique();
    if (membership === null) return null;
    const user = await ctx.db.get(row.createdBy);
    if (user === null || user.email === undefined || user.emailVerificationTime === undefined) return null;
    return {
      workspaceId: row.workspaceId,
      recipientUserId: row.createdBy,
      email: user.email,
      workspaceName: workspace.displayName ?? workspace.slug,
      workspaceSlug: workspace.slug,
      notePath: row.entryPath,
      taken: row.collectCount ?? 0,
      cap: row.collectCap ?? DEFAULT_COLLECT_CAP,
    };
  },
});

/** Mail the link's creator that it is nearly full. INTERNAL; scheduled by `spendCollectSlot`. */
export const deliver = internalAction({
  args: { shareId: v.id("noteShares") },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const facts = await ctx.runQuery(internal.functions.collectCapAlert.recipientFor, { shareId: args.shareId });
    if (facts === null) return null;
    await send(ctx, {
      workspaceId: facts.workspaceId,
      recipientUserId: facts.recipientUserId,
      formId: "collect-link",
      responsesPath: facts.notePath,
      to: facts.email,
      rendered: renderCollectNearCap(facts),
      action: "form.collect.near_cap",
      count: facts.taken,
    });
    return null;
  },
});
