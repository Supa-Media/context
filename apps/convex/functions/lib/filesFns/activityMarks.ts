/**
 * When a member last looked at a context's activity, as app builds from before 2027-01-02 keep it. The app keeps it in
 * the person's own object now (`apps/mcp/src/workspaceStore/personTopics.js` `activity_seen`, SUPA-93); this goes once
 * nothing calls it.
 */

import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import type { Id } from "../../../_generated/dataModel";
import { requireWorkspaceAccess } from "../workspaceAuth";
import { callerId } from "./access";

/**
 * When this person last looked at this context's activity.
 *
 * A query rather than part of the action below, because the unread line has to
 * move the moment somebody marks it read — and an action's result does not
 * re-run. The rows are fetched once; where the line sits among them is live.
 */
export async function activityLastSeenHandler(
  ctx: QueryCtx,
  args: { workspaceId: Id<"workspaces"> },
): Promise<number | null> {
  const actorUserId = await callerId(ctx);
  // Refused exactly as every other endpoint here refuses, rather than
  // answering `null` for a context the caller is not in: the isolation
  // census in `files.test.ts` compares the *whole* answer against the one a
  // workspace that never existed gives, and "null" from both would pass that
  // while still being a second shape of endpoint for anybody to reason about.
  await requireWorkspaceAccess(ctx, args.workspaceId, actorUserId);
  const membership = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_workspace_user", (q) =>
      q.eq("workspaceId", args.workspaceId).eq("userId", actorUserId),
    )
    .unique();
  return membership?.activitySeenAt ?? null;
}

/**
 * Catch up: everything recorded before now is read.
 *
 * Only ever moves forward. Two devices open at once, or a stale tab pressing
 * this a minute late, must not walk the marker backwards and make a member
 * see yesterday's work as new again.
 */
export async function markActivitySeenHandler(
  ctx: MutationCtx,
  args: { workspaceId: Id<"workspaces">; at?: number },
): Promise<null> {
  const actorUserId = await callerId(ctx);
  await requireWorkspaceAccess(ctx, args.workspaceId, actorUserId);
  const membership = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_workspace_user", (q) =>
      q.eq("workspaceId", args.workspaceId).eq("userId", actorUserId),
    )
    .unique();
  if (!membership) return null;
  const at = Math.min(args.at ?? Date.now(), Date.now());
  if ((membership.activitySeenAt ?? 0) >= at) return null;
  await ctx.db.patch(membership._id, { activitySeenAt: at });
  return null;
}
