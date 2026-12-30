/**
 * Whether Convex's copy of a workspace's tree and access rows stops taking the workspace object's changes
 * (`files.tree-copy-stopped`, step 5 of the off-Convex plan: the writes stop, the tables are kept).
 *
 * The copy stops for a workspace only when the flag is on for **every** member of it. A member without the flag may
 * still read the copy (a share card, a granted note or a visibility change judged from Convex's rows), so for them it
 * must stay current; one such member keeps the whole workspace mirrored. A workspace with no members, or with more
 * members than `TREE_COPY_STOP_MAX_MEMBERS`, keeps its copy: the stop is for small, known groups first (staff), and an
 * unbounded member walk inside every mirror write is not worth it.
 *
 * What a stopped change still writes is the control plane's own record of it: the audit lines (`objectRowsMirror.tree`
 * and `objectAccessMirror.access` carry them on the record). Rows, versions and clocks are left as they were. Turning
 * the flag off resumes the writes; the copy stays untrusted until recovery verifies the whole tree and access set.
 */

import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { flagOnForEveryMember } from "../featureFlags";

export const TREE_COPY_STOP_FLAG = "files.tree-copy-stopped";

/** The most members a workspace may have and still have its copy stopped. */
export const TREE_COPY_STOP_MAX_MEMBERS = 25;

/** The answer every mirror op gives for a change it did not copy. */
export const TREE_COPY_STOPPED = { applied: false as const, reason: "stopped" };

export async function treeCopyStopped(ctx: Pick<QueryCtx, "db">, workspaceId: Id<"workspaces">): Promise<boolean> {
  return await flagOnForEveryMember(ctx, workspaceId, TREE_COPY_STOP_FLAG, { maxMembers: TREE_COPY_STOP_MAX_MEMBERS });
}

function copyRecord(ctx: Pick<QueryCtx, "db">, workspaceId: Id<"workspaces">) {
  return ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique();
}

/** Latch the first missed write in the transaction that acknowledges it. No per-skip write once latched. */
export async function markTreeCopyStale(ctx: MutationCtx, workspaceId: Id<"workspaces">): Promise<void> {
  const held = await copyRecord(ctx, workspaceId);
  if (held?.treeCopyStoppedAt !== undefined) return;
  const treeCopyStoppedAt = Date.now();
  // An absent home means bucket. Do not move it to the object on the strength of a mirror request.
  if (held === null) {
    if (await ctx.db.get(workspaceId) === null) throw new Error("Missing workspace for stopped mirror");
    await ctx.db.insert("workspaceObjectHomes", { workspaceId, home: "bucket", since: 0, treeCopyStoppedAt });
  } else await ctx.db.patch(held._id, { treeCopyStoppedAt });
}

/** Only the flag gates writes. A resumed mirror can still be missing older writes. */
export async function stopTreeMirror(ctx: MutationCtx, workspaceId: Id<"workspaces">): Promise<boolean> {
  if (!(await treeCopyStopped(ctx, workspaceId))) return false;
  await markTreeCopyStale(ctx, workspaceId);
  return true;
}

/** A flag change, a new member, or a home change is never proof of a complete copy. */
export async function copyStale(ctx: Pick<QueryCtx, "db">, workspaceId: Id<"workspaces">): Promise<boolean> {
  try {
    if (!workspaceId) return true;
    const held = await copyRecord(ctx, workspaceId);
    if (held?.treeCopyStoppedAt !== undefined) return true;
    if (held === null) return (await ctx.db.get(workspaceId)) === null;
    return held.home === "object" && await treeCopyStopped(ctx, workspaceId);
  } catch {
    // An ambiguous home or an unreadable mark cannot authorize fallback to the copy.
    return true;
  }
}
