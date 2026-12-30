/**
 * The handler for `workspaces.listMyWorkspaces`.
 *
 * Split out of `functions/workspaces.ts` — see that file's header for what
 * owns a context and why a personal and a shared context are the same row,
 * and see `listMyWorkspaces`'s own doc comment there for the pinned-context
 * rules this follows.
 */

import type { Infer } from "convex/values";
import { requireAuthId } from "../signedIn";
import { PINNED_CONTEXT_ROLE } from "@context/shared";
import type { Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { pinnedContextWorkspace } from "../pinnedContext";
import { MAX_WORKSPACES_RETURNED } from "./constants";
import { workspaceSummary } from "./validators";
import { aliasesField } from "./aliases";
import { activityStampsOf } from "./activityStamps";

type WorkspaceSummaryRow = Infer<typeof workspaceSummary>;

// A person's object cannot list other members' connections for an owner.
// Seek on each side of the viewer, skipping their entire grant history.
// Skip entire histories by holder. Bound the number of seeks on a busy team.
// A former member can still have an active connection, so membership alone
// cannot prove that the personal list is enough.
async function hasOtherGrantHolders(ctx: QueryCtx, workspaceId: Id<"workspaces">, userId: Id<"users">) {
  let remaining = 4;
  for (const before of [true, false]) {
    let cursor = userId;
    for (;;) {
      const next = await ctx.db.query("oauthGrants")
        .withIndex("by_workspace_user", (q) => before
          ? q.eq("workspaceId", workspaceId).lt("userId", cursor)
          : q.eq("workspaceId", workspaceId).gt("userId", cursor))
        .order(before ? "desc" : "asc").first();
      if (!next) break;
      if (next.status === "active" || remaining-- === 0) return true;
      cursor = next.userId;
      const active = await ctx.db.query("oauthGrants")
        .withIndex("by_workspace_user_status", q => q.eq("workspaceId", workspaceId)
          .eq("userId", cursor).eq("status", "active")).first();
      if (active) return true;
    }
  }
  return false;
}

// A removal can still need a retry after the personal object stopped listing
// the grant. A full queue page also keeps the retry-capable view in use.
async function removalPending(ctx: QueryCtx, userId: Id<"users">) {
  const limit = 8;
  const pending = await ctx.db.query("accessTakeAways")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(limit);
  return pending.length === limit || pending.some((job) => job.kind === "connection");
}

export async function listMyWorkspacesHandler(
  ctx: QueryCtx,
  connectionChecks = false,
): Promise<WorkspaceSummaryRow[]> {
  const userId = (await requireAuthId(ctx)) as Id<"users">;

  const memberships = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(MAX_WORKSPACES_RETURNED);

  const pinned = await pinnedContextWorkspace(ctx);
  const pending = connectionChecks ? await removalPending(ctx, userId) : undefined;
  const summaries: WorkspaceSummaryRow[] = [];
  for (const membership of memberships) {
    const workspace = await ctx.db.get(membership.workspaceId);
    if (workspace === null) continue;
    // Connection checks must not subscribe to ordinary workspace activity.
    const stamps = connectionChecks ? undefined : await activityStampsOf(ctx.db, workspace);
    summaries.push({
      workspaceId: workspace._id,
      slug: workspace.slug,
      ...aliasesField(workspace),
      displayName: workspace.displayName,
      kind: workspace.kind,
      structureTemplate: workspace.structureTemplate,
      role: membership.role,
      ...(connectionChecks && membership.role === "owner" ? {
        otherGrantHolders: await hasOtherGrantHolders(ctx, workspace._id, userId),
        ...(workspace.kind === "personal" ? { connectionRemovalPending: pending } : {}),
      } : {}),
      icon: workspace.icon,
      meetingsFolder: membership.role === "owner" && workspace.kind === "personal" ? "meetings" : undefined,
      /*
        The owner's stamp counts every line; everybody else's counts the
        `team` ones. Narrowed here rather than on the client, because a
        number that reaches a device has been disclosed whatever the device
        then does with it.
      */
      activityAt:
        membership.role === "owner" ? stamps?.activityAt : stamps?.activityTeamAt,
      activitySeenAt: membership.activitySeenAt,
      setupRetired: membership.setupRetiredAt !== undefined,
      joinedAt: membership.joinedAt,
      createdAt: workspace.createdAt,
      // A real member of the pinned workspace keeps their role and no `pinned`, and its dialog offers All Context users.
      ...(pinned !== null && workspace._id === pinned._id ? { offersAllContextUsers: true } : {}),
    });
  }
  summaries.sort((a, b) => a.createdAt - b.createdAt);

  if (
    pinned !== null &&
    !summaries.some((summary) => summary.workspaceId === pinned._id)
  ) {
    summaries.push({
      workspaceId: pinned._id,
      slug: pinned.slug,
      displayName: pinned.displayName,
      kind: pinned.kind,
      structureTemplate: pinned.structureTemplate,
      role: PINNED_CONTEXT_ROLE,
      icon: pinned.icon,
      /*
        A pinned reader has no membership row, so there is nothing that could
        hold "when did they last look" — and a mark that lights for everybody
        and never goes out is worse than one that never lights. The shared
        context's own activity is still there when they open it.
      */
      activityAt: undefined,
      activitySeenAt: undefined,
      /*
        Nobody joined, so there is no join time. The workspace's own creation
        is the only honest date available and is what the field means for a
        row that has always been there — and it is never read as "when this
        person joined" for this row, because `pinned` says it was not joined.
      */
      joinedAt: pinned.createdAt,
      createdAt: pinned.createdAt,
      pinned: true,
      offersAllContextUsers: true,
    });
  }

  return summaries;
}
