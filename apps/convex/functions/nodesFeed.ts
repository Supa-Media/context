/**
 * The desktop and phone apps' feed from the tree (phase 6 of
 * `docs/decisions/app-and-console/convex-tree.md`): their device copy stays
 * current from the change log (`nodeLog`) instead of walking the whole tree
 * every five minutes.
 *
 *  - `head` is a live query each device subscribes to. Its answer moves when
 *    a change this reader may hear of lands, the rules change, or a queued
 *    folder move starts or finishes, and that is the device's cue
 *    to catch up. A move is answered with a walk (`movesMark`), because it
 *    renames everything under it without a log row. A change they may not hear of moves
 *    nothing.
 *  - `changes` is the catch-up itself: what changed after a `seq`, judged for
 *    the reader (`lib/nodes/log.ts`). `treeChanges.ts` asks it before the D1
 *    table's log.
 *  - `walkStart` is where a catch-up after a whole walk starts.
 *
 * All of it answers once the workspace's first copy has finished
 * (the `nodeTrees` row is `ready`); before that it is `null`, the tree does
 * not serve, and a device's walk is refused. Staff's Pause does not stop it.
 */

import { v } from "convex/values";
import { internalQuery, query } from "../_generated/server";
import { clearanceOf } from "./lib/clearance";
import { callerId, resolveFileAccess } from "./lib/filesFns/access";
import { treeChangesValidator } from "./lib/filesFns/validators";
import type { TreeChangesResult } from "./lib/filesFns/operationTypes";
import { treeServes } from "./lib/nodes/listing";
import { readerView } from "./lib/nodes/readerRules";
import { audienceOfNames } from "./lib/pinnedReaders";
import { catchUpFor, feedMoves, feedPrivacy, feedTree } from "./lib/nodes/feedChanges";
import { NODE_HEAD_SCAN, NODE_LOG_OVERLAP_MS, newestTold, seqAt, underPendingMove } from "./lib/nodes/log";

/**
 * What a device watches: a token that changes when a change this reader may
 * hear of lands, or the rules change. `null` while the tree does not serve
 * the workspace, and the device keeps its timed sync.
 */
export const head = query({
  args: { workspaceId: v.id("workspaces") },
  returns: v.union(v.null(), v.object({ token: v.string() })),
  handler: async (ctx, { workspaceId }) => {
    const actorUserId = await callerId(ctx);
    const { scope, grantedNames } = await resolveFileAccess(ctx, { actorUserId, workspaceId, minimum: "member" });
    const tree = await feedTree(ctx, workspaceId);
    if (!treeServes(tree)) return null;
    const { moving, moves } = await feedMoves(ctx, workspaceId);
    const { mirror, judged } = await readerView(ctx, workspaceId, audienceOfNames(grantedNames), moving);
    const privacy = await feedPrivacy(ctx, workspaceId, tree, mirror, moves);
    if (privacy === null) return null;
    const newestFirst = ctx.db
      .query("nodeLog")
      .withIndex("by_workspace_seq", (q) => q.eq("workspaceId", workspaceId))
      .order("desc");
    const skip = (path: string) => underPendingMove(path, moves);
    const told = await newestTold(newestFirst, NODE_HEAD_SCAN, clearanceOf(scope, grantedNames), judged, skip);
    return { token: `${privacy}|${told ?? ""}` };
  },
});

/**
 * Where a catch-up after a walk that starts now begins, and the rules
 * version it is judged by. A little behind the clock, so a change that lands
 * while the walk runs is read again rather than missed. `null` where the tree
 * does not serve the workspace or its rules do not parse.
 */
export const walkStart = internalQuery({
  args: { workspaceId: v.id("workspaces"), now: v.number() },
  returns: v.union(v.null(), v.object({ since: v.number(), privacy: v.string() })),
  handler: async (ctx, { workspaceId, now }) => {
    const tree = await feedTree(ctx, workspaceId);
    if (!treeServes(tree)) return null;
    const { moving, moves } = await feedMoves(ctx, workspaceId);
    const { mirror } = await readerView(ctx, workspaceId, "member", moving);
    const privacy = await feedPrivacy(ctx, workspaceId, tree, mirror, moves);
    if (privacy === null) return null;
    return { since: seqAt(now - NODE_LOG_OVERLAP_MS), privacy };
  },
});

/**
 * What changed after `since`, judged for the caller. `null` where the tree
 * does not serve the workspace: the D1 table's log may still answer. `full`
 * when the reader's copy was judged by other rules, or the log no longer
 * reaches back that far: walk instead.
 */
export const changes = internalQuery({
  args: {
    actorUserId: v.id("users"),
    workspaceId: v.id("workspaces"),
    since: v.number(),
    privacy: v.optional(v.string()),
    now: v.number(),
    limit: v.optional(v.number()),
  },
  returns: v.union(v.null(), treeChangesValidator),
  handler: async (ctx, args): Promise<TreeChangesResult | null> => {
    const { scope, grantedNames } = await resolveFileAccess(ctx, {
      actorUserId: args.actorUserId,
      workspaceId: args.workspaceId,
      minimum: "member",
    });
    return await catchUpFor(ctx, args, { scope, grantedNames });
  },
});
