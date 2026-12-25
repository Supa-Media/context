/**
 * Whether a note is open only to this workspace's members.
 *
 * A seat run answers in the asking note. When that note is shared with someone
 * outside the workspace, by name or by link, the run does not start and its
 * answer is not written. The control plane holds the share rows, so the check
 * is made here. Anything that cannot be confirmed as workspace-only counts as
 * shared outside.
 */

import type { QueryCtx } from "../../../_generated/server";
import type { Doc, Id } from "../../../_generated/dataModel";
import { getMembership } from "../workspaceAuth";
import { resolveAddressedUser } from "../identities";
import { isLive } from "../shares/standing";
import { liveEntryOf } from "../shares/entryNote";
import { copyStale } from "../nodes/treeCopyStop";

const SHARE_LIMIT = 1000;
const ACCESS_LIMIT = 2000;

function covers(entryPath: string, folder: boolean, path: string): boolean {
  if (entryPath === path) return true;
  if (!folder) return false;
  const prefix = entryPath.endsWith("/") ? entryPath : entryPath + "/";
  return path.startsWith(prefix);
}

async function memberOf(ctx: QueryCtx, workspaceId: Id<"workspaces">, userId: Id<"users"> | null): Promise<boolean> {
  if (userId === null) return false;
  return (await getMembership(ctx, workspaceId, userId)) !== null;
}

async function namedOutsider(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
  kind: "name" | "email",
  recipient: string,
): Promise<boolean> {
  const userId = await resolveAddressedUser(ctx, { kind, value: recipient });
  return !(await memberOf(ctx, workspaceId, userId));
}

async function nodePath(ctx: QueryCtx, nodeId: Id<"nodes">): Promise<{ path: string; folder: boolean } | null> {
  const node = await ctx.db.get(nodeId);
  if (node === null || node.goneAt !== undefined) return null;
  return { path: node.path, folder: node.kind === "folder" };
}

/**
 * True when the note is shared outside the workspace, or when that cannot be
 * confirmed. False only when every live share and grant that reaches the note
 * stays inside the workspace.
 */
export async function noteSharedOutside(ctx: QueryCtx, workspaceId: Id<"workspaces">, path: string): Promise<boolean> {
  if (typeof path !== "string" || path === "") return true;
  // Convex's copy of the tree and its shares is not kept once the copy has stopped, so share status cannot be confirmed.
  if (await copyStale(ctx, workspaceId)) return true;
  const shares = await ctx.db
    .query("noteShares")
    .withIndex("by_workspace_status", (q) => q.eq("workspaceId", workspaceId).eq("status", "active"))
    .take(SHARE_LIMIT + 1);
  if (shares.length > SHARE_LIMIT) return true;
  const now = Date.now();
  for (const share of shares as Doc<"noteShares">[]) {
    if (!isLive(share, now)) continue;
    if (share.recipientKind === "members") continue;
    const entry = await liveEntryOf(ctx.db, share);
    const folder = share.entryKind === "folder";
    if (!covers(entry.path, folder, path) && !covers(share.entryPath, folder, path)) continue;
    if (share.recipientKind === "anyone") return true;
    if (share.recipientKind === "name" || share.recipientKind === "email") {
      if (await namedOutsider(ctx, workspaceId, share.recipientKind, share.recipient)) return true;
      continue;
    }
    return true;
  }

  const grants = await ctx.db
    .query("nodeAccess")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .take(ACCESS_LIMIT + 1);
  if (grants.length > ACCESS_LIMIT) return true;
  for (const grant of grants) {
    if (grant.granteeKind === "members" || grant.granteeKind === "group") continue;
    const node = await nodePath(ctx, grant.nodeId);
    if (node === null) continue;
    if (!covers(node.path, node.folder, path)) continue;
    if (grant.granteeKind === "accounts") return true;
    if (grant.granteeKind === "email") {
      if (typeof grant.granteeEmail !== "string" || grant.granteeEmail === "") return true;
      if (await namedOutsider(ctx, workspaceId, "email", grant.granteeEmail)) return true;
      continue;
    }
    if (grant.granteeKind === "user") {
      if (!(await memberOf(ctx, workspaceId, grant.granteeUserId ?? null))) return true;
      continue;
    }
    return true;
  }
  return false;
}
