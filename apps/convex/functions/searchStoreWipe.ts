/**
 * A deleted workspace's SearchStore wiped, retried until verified empty (SUPA-461, design.md section 2.6 R4).
 *
 * `deleteWorkspaceCascade` schedules this beside `texStoreWipe.wipeWorkspace`. The Tex wipe empties Tex's tables
 * only, so without this call the SearchStore would keep a copy of the deleted workspace's note text and indexes.
 * A failed or not-yet-empty wipe is scheduled again with backoff, the same way Tex's wipe retries.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { internalAction } from "../_generated/server";
import { consoleSearchStoreWipe } from "./lib/searchStoreWipe";

/** Tries before the logs say it is stuck: about a day with the backoff below, then every six hours. */
const SAY_STUCK_AFTER = 12;

/** One minute, doubling, at most six hours. */
function backoffMs(attempt: number): number {
  return Math.min(60_000 * 2 ** attempt, 6 * 60 * 60 * 1000);
}

async function wipe(ctx: ActionCtx, workspaceId: Id<"workspaces">, attempt: number): Promise<null> {
  const run = consoleSearchStoreWipe(ctx, workspaceId);
  // A deployment that cannot reach a gateway has no SearchStore objects either: nothing was ever kept in one.
  if (run === null) return null;
  try {
    const answer = await run();
    if (answer.empty !== true) throw new Error("SEARCH_STORE_NOT_EMPTY");
    console.log(JSON.stringify({ event: "search_store_wiped", workspaceId }));
  } catch {
    if (attempt + 1 >= SAY_STUCK_AFTER) console.error(JSON.stringify({ event: "search_store_wipe_failed", workspaceId, attempts: attempt + 1 }));
    await ctx.scheduler.runAfter(backoffMs(attempt), internal.functions.searchStoreWipe.wipeWorkspace, { workspaceId, attempt: attempt + 1 });
  }
  return null;
}

export const wipeWorkspace = internalAction({
  args: { workspaceId: v.id("workspaces"), attempt: v.number() },
  returns: v.null(),
  handler: (ctx, { workspaceId, attempt }) => wipe(ctx, workspaceId, attempt),
});
