import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { copyStale } from "../nodes/treeCopyStop";

/**
 * The channel-folder step's version: a workspace whose folders an older one
 * looked at is looked at again. 2 pins copies still read at their path and
 * looks under a root `inbox` and `0-inbox` as well as the Inbox job's folder.
 * 3 looks once more after the last Gmail passes stopped starting each other
 * (`lib/googleSync/drain.ts`), for what they wrote after the folders went.
 */
export const FOLDERS_VERSION = 3;
/** How long a pass under way keeps `catchUp` from starting a second one beside it. */
const PASS_LEASE_MS = 15 * 60_000;

export async function hideRecord(ctx: QueryCtx, workspaceId: Id<"workspaces">) {
  return await ctx.db
    .query("oldCopyHides")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
}

/** Both the hourly Archive scan and a manual catch-up use the same eligibility checks. */
export async function scheduleOldCopies(ctx: MutationCtx, workspaceId: Id<"workspaces">) {
  const record = await hideRecord(ctx, workspaceId);
  const foldersDone = (record?.foldersVersion ?? 0) >= FOLDERS_VERSION;
  if (record !== null && record.state !== "hiding" && (foldersDone || record.state !== "hidden")) return;
  if (record?.passAt !== undefined && Date.now() - record.passAt < PASS_LEASE_MS) return;
  const workspace = await ctx.db.get(workspaceId);
  if (workspace?.kind !== "personal") return;
  // The pass moves rows using the copy. A stopped or unverified copy cannot decide a move.
  if (await copyStale(ctx, workspaceId)) return;
  await ctx.scheduler.runAfter(0, internal.functions.oldCopies.hideWorkspace, { workspaceId });
}
