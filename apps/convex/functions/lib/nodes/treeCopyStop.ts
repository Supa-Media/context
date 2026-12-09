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
 * the flag off resumes the writes; nothing replays what was skipped, so the copy is behind until the object's
 * next change to that row (the tables were kept for the rollback, not as the truth).
 */

import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { FLAGS } from "@context/shared/src/flags.cjs";
import { flagOnFor } from "../featureFlags";

export const TREE_COPY_STOP_FLAG = "files.tree-copy-stopped";

/** The most members a workspace may have and still have its copy stopped. */
export const TREE_COPY_STOP_MAX_MEMBERS = 25;

/** The answer every mirror op gives for a change it did not copy. */
export const TREE_COPY_STOPPED = { applied: false as const, reason: "stopped" };

export async function treeCopyStopped(ctx: MutationCtx, workspaceId: Id<"workspaces">): Promise<boolean> {
  const row = await ctx.db
    .query("featureFlags")
    .withIndex("by_flag", (q) => q.eq("flagId", TREE_COPY_STOP_FLAG))
    .first();
  const staffDefault = (FLAGS as Record<string, { staff?: boolean } | undefined>)[TREE_COPY_STOP_FLAG]?.staff === true;
  // Off for everyone is the common case: one indexed read and no member walk. A row set to `off` wins over the staff
  // default, as `flagOnFor` has it.
  if (row === null ? !staffDefault : row.mode === "off") return false;
  const mode = row?.mode ?? "people";
  const members = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .take(TREE_COPY_STOP_MAX_MEMBERS + 1);
  if (members.length === 0 || members.length > TREE_COPY_STOP_MAX_MEMBERS) return false;
  if (mode === "everyone") return true;
  for (const member of members) {
    if (!(await flagOnFor(ctx, member.userId, TREE_COPY_STOP_FLAG))) return false;
  }
  return true;
}
