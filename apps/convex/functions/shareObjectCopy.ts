/**
 * Every live share copied into its workspace's own object, with only a hash of its token
 * (projects/off-convex/share-tokens-out.md, step 2; `lib/shares/objectCopy.ts` says what is copied).
 *
 * - `copyWorkspace` reads one workspace's shares as Convex holds them now and sends the whole live set under one
 *   epoch, the read time: the object keeps a set only from a newer epoch, so a late copy never brings back a share
 *   revoked since. The object writes the gateway's hash index (`share:<sha256>`) for each old link itself.
 * - `copyAll` walks every workspace a page at a time, scheduling one `copyWorkspace` each: the backfill, run by hand
 *   (`npx convex run functions/shareObjectCopy:copyAll '{"dryRun": true}'` first). Nothing runs it on a schedule.
 * - Behind `shares.tokens-in-objects`, making or revoking a share schedules its workspace's copy
 *   (`lib/shares/objectCopy.ts` `queueShareObjectCopy`), so the object follows each change.
 *
 * Nothing reads these rows to answer a link yet: Convex still does (step 4 switches the readers), so a copy that
 * fails or lags breaks no link. No Convex row is changed or deleted here.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { internalAction, internalQuery } from "../_generated/server";
import { consoleWorkspaceClient } from "./lib/workspaceObjects/door";
import { shareObjectRow, type ShareObjectRow, type SkipReason } from "./lib/shares/objectCopy";

/** The most live shares one workspace's copy carries (`shareTokens.js` `MAX_SHARE_ROWS`); past it the copy is refused whole. */
const SHARES_CAP = 5000;
/** Workspaces one `copyAll` page schedules. */
const WORKSPACES_PER_PAGE = 100;

/** One workspace's active shares, as Convex holds them now. Past the cap, `over` and no rows: never a partial set. */
export const activeShares = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.object({ shares: v.array(v.any()), over: v.boolean() }),
  handler: async (ctx, { workspaceId }) => {
    const shares = await ctx.db
      .query("noteShares")
      .withIndex("by_workspace_status", (q) => q.eq("workspaceId", workspaceId).eq("status", "active"))
      .take(SHARES_CAP + 1);
    if (shares.length > SHARES_CAP) return { shares: [], over: true };
    return { shares, over: false };
  },
});

/** One page of workspace ids, in id order. */
export const workspaceIdsPage = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.object({ ids: v.array(v.id("workspaces")), cursor: v.string(), done: v.boolean() }),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query("workspaces").paginate({ cursor, numItems: WORKSPACES_PER_PAGE });
    return { ids: page.page.map((workspace) => workspace._id), cursor: page.continueCursor, done: page.isDone };
  },
});

const copyResult = v.object({
  workspaceId: v.id("workspaces"),
  sent: v.number(),
  skipped: v.record(v.string(), v.number()),
  outcome: v.union(v.literal("kept"), v.literal("older"), v.literal("over_cap"), v.literal("no_gateway"), v.literal("refused"), v.literal("dry_run")),
});

/** The rows one workspace's copy sends, and what was left out by reason. The token is read only to hash it. */
export async function rowsOf(shares: Doc<"noteShares">[], now: number): Promise<{ rows: ShareObjectRow[]; skipped: Record<string, number> }> {
  const rows: ShareObjectRow[] = [];
  const skipped: Record<string, number> = {};
  for (const share of shares) {
    const answer = await shareObjectRow(share, now);
    if ("row" in answer) rows.push(answer.row);
    else skipped[answer.skipped satisfies SkipReason] = (skipped[answer.skipped] ?? 0) + 1;
  }
  return { rows, skipped };
}

export const copyWorkspace = internalAction({
  args: { workspaceId: v.id("workspaces"), dryRun: v.optional(v.boolean()) },
  returns: copyResult,
  handler: async (ctx, { workspaceId, dryRun }) => {
    const now = Date.now();
    const { shares, over } = await ctx.runQuery(internal.functions.shareObjectCopy.activeShares, { workspaceId });
    if (over) {
      console.log(JSON.stringify({ event: "share_copy_over_cap", workspaceId }));
      return { workspaceId, sent: 0, skipped: {}, outcome: "over_cap" as const };
    }
    const { rows, skipped } = await rowsOf(shares as Doc<"noteShares">[], now);
    if (dryRun === true) return { workspaceId, sent: rows.length, skipped, outcome: "dry_run" as const };
    const client = consoleWorkspaceClient(ctx, workspaceId, { caller: "shareCopy" });
    if (client === null) return { workspaceId, sent: 0, skipped, outcome: "no_gateway" as const };
    const answer = (await client.shareTokens.replace({ rows, at: now })) as { kept?: boolean; unindexed?: number; error?: string } | null;
    // Counts and ids only: never a token, a hash or a recipient.
    console.log(JSON.stringify({ event: "share_copy", workspaceId, sent: rows.length, skipped, kept: answer?.kept ?? null, unindexed: answer?.unindexed ?? null }));
    if (answer === null || typeof answer.error === "string") return { workspaceId, sent: 0, skipped, outcome: "refused" as const };
    return { workspaceId, sent: rows.length, skipped, outcome: answer.kept === true ? ("kept" as const) : ("older" as const) };
  },
});

/** The backfill: one `copyWorkspace` per workspace, a page at a time. `dryRun` counts and writes nothing. */
export const copyAll = internalAction({
  args: { cursor: v.optional(v.union(v.string(), v.null())), dryRun: v.optional(v.boolean()) },
  returns: v.object({ scheduled: v.number(), done: v.boolean() }),
  handler: async (ctx, { cursor, dryRun }) => {
    const page = await ctx.runQuery(internal.functions.shareObjectCopy.workspaceIdsPage, { cursor: cursor ?? null });
    for (const workspaceId of page.ids) await ctx.scheduler.runAfter(0, internal.functions.shareObjectCopy.copyWorkspace, { workspaceId, ...(dryRun === true ? { dryRun: true } : {}) });
    if (!page.done) await ctx.scheduler.runAfter(0, internal.functions.shareObjectCopy.copyAll, { cursor: page.cursor, ...(dryRun === true ? { dryRun: true } : {}) });
    return { scheduled: page.ids.length, done: page.done };
  },
});
