/**
 * The device feed's catch-up (`nodesFeed.changes`), and the rules version every part of the feed hands out.
 *
 * Each read here is made once per call: `changes` runs on every device catch-up, so a read repeated within one
 * call is paid on every one of them (Convex invoice, 2026-12). The workspace's `nodeTrees` row answers whether the
 * tree serves, the folder-move count in the token and where paths come from; the moves still moving answer both
 * the token and the moving rows' rules; the access rows are rendered once for the reader (`readerView`), giving the
 * mirror the token is made from and the rules the page is judged by; and one `TreePaths` finds every row the page
 * names. A query reads one snapshot, so each of those answers is the same however many times it is asked.
 */

import type { Doc, Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { clearanceOf } from "../clearance";
import type { Scope } from "../privacy";
import type { TreeChangesResult } from "../filesFns/operationTypes";
import { audienceOfNames } from "../pinnedReaders";
import { accessVersionOf } from "./accessRows";
import { treeServes } from "./listing";
import {
  NODE_LOG_PAGE,
  feedToken,
  judgeRows,
  logReachesBack,
  movesMark,
  settleFolders,
  underPendingMove,
  type CurrentFile,
  type FeedMove,
} from "./log";
import { nodePaths } from "./paths";
import { readerView } from "./readerRules";
import { movingRowMoves } from "./rowMoveChunks";
import type { PrivacyMirror } from "./table";

/** The workspace's `nodeTrees` row, read once per call and handed to everything that asks it. */
export async function feedTree(ctx: QueryCtx, workspaceId: Id<"workspaces">): Promise<Doc<"nodeTrees"> | null> {
  return await ctx.db
    .query("nodeTrees")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
}

/** The keyed moves every listing draws already (`moving`), read once, with the feed's view of them. */
export async function feedMoves(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
): Promise<{ moving: Doc<"rowMoves">[]; moves: FeedMove[] }> {
  const moving = await movingRowMoves(ctx.db, workspaceId);
  return { moving, moves: moving.map((row) => ({ id: row._id, from: row.from, to: row.to })) };
}

/**
 * The feed token for this workspace's rules: the `privacy.md` version and the pending moves and, while rows
 * judge, the access rows' version (`feedToken`). `null` as `feedToken` gives it.
 */
export async function feedPrivacy(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
  tree: Doc<"nodeTrees"> | null,
  mirror: PrivacyMirror | null,
  moves: FeedMove[],
): Promise<string | null> {
  // A folder moved on built paths renames everything beneath it with no log row, so the count of them is in
  // the token too, and a device walks after one (`builtMove.ts`).
  const folders = tree?.folderMoves ?? 0;
  const marks = [movesMark(moves), folders === 0 ? "" : `f${folders}`].filter((mark) => mark !== "").join(".");
  return feedToken(mirror, marks, await accessVersionOf(ctx, workspaceId));
}

export interface CatchUpArgs {
  workspaceId: Id<"workspaces">;
  since: number;
  privacy?: string;
  now: number;
  limit?: number;
}

/**
 * What changed after `since`, judged for a reader whose access is already resolved (`resolveFileAccess`, member
 * minimum). `null` where the tree does not serve the workspace; `full` when the reader's copy was judged by other
 * rules, or the log no longer reaches back that far.
 */
export async function catchUpFor(
  ctx: QueryCtx,
  args: CatchUpArgs,
  access: { scope: Scope; grantedNames: string[] },
): Promise<TreeChangesResult | null> {
  const { scope, grantedNames } = access;
  const tree = await feedTree(ctx, args.workspaceId);
  if (!treeServes(tree)) return null;
  // A pin reader's rules are a guest's (`lib/pinnedReaders.ts`). Their version differs from the one `walkStart`
  // hands out, so a pin reader's catch-up always walks: slower, never wider.
  const audience = audienceOfNames(grantedNames);
  const { moving, moves } = await feedMoves(ctx, args.workspaceId);
  const { mirror, judged: rules } = await readerView(ctx, args.workspaceId, audience, moving);
  const privacy = await feedPrivacy(ctx, args.workspaceId, tree, mirror, moves);
  const manifestUsable = mirror !== null && mirror.etag !== undefined && !mirror.invalid;
  const full: TreeChangesResult = {
    kind: "treeChanges",
    full: true,
    entries: [],
    folders: [],
    gone: [],
    goneFolders: [],
    since: args.since,
    after: "",
    more: false,
    privacy,
    manifestUsable,
  };
  if (privacy === null || args.privacy !== privacy || !logReachesBack(args.since, args.now)) return full;

  const limit = Math.max(1, Math.min(Math.floor(args.limit ?? NODE_LOG_PAGE), NODE_LOG_PAGE));
  const rows = await ctx.db
    .query("nodeLog")
    .withIndex("by_workspace_seq", (q) => q.eq("workspaceId", args.workspaceId).gt("seq", args.since))
    .take(limit);
  // One `TreePaths` for every row the page names: a query writes nothing, so it remembers no stale row.
  const paths = await nodePaths(ctx.db, args.workspaceId, tree);
  const current = new Map<string, CurrentFile | null>();
  const skip = (path: string) => underPendingMove(path, moves);
  for (const row of rows) {
    if (row.gone || current.has(row.path) || skip(row.path)) continue;
    const node = await paths.rowAt(row.path);
    current.set(
      row.path,
      node === null || node.kind !== "file" || node.goneAt !== undefined
        ? null
        : { etag: node.etag, size: node.size, uploaded: node.uploaded },
    );
  }
  const clearance = clearanceOf(scope, grantedNames);
  const page = judgeRows({
    rows,
    current,
    clearance,
    rules,
    since: args.since,
    now: args.now,
    reachedHead: rows.length < limit,
    skip,
  });
  if (page.since === null) return full;
  const live = new Set<string>();
  for (const folder of page.unsettled) {
    const node = await paths.rowAt(folder);
    if (node !== null && node.kind === "folder" && node.goneAt === undefined) live.add(folder);
  }
  const settled = settleFolders(page, live, clearance, rules);
  return {
    kind: "treeChanges",
    full: false,
    entries: page.entries,
    folders: settled.folders,
    gone: page.gone,
    goneFolders: settled.goneFolders,
    since: page.since,
    after: "",
    more: page.more,
    privacy,
    manifestUsable,
  };
}
