/**
 * The chaos score for the app: how organized a workspace is, from 0 (calm)
 * to 100 (chaos), and what would calm it most (decided by the owner,
 * 2026-10-10; `docs/decisions/chaos-score.md`). Any member may ask, and is
 * answered from the numbers their clearance allows — see
 * `lib/filesFns/chaosOps.ts`. `available: false` means the workspace has not
 * been scored yet, or has no tree database to score it in.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { action, type ActionCtx } from "../_generated/server";
import { callerId } from "./lib/filesFns/access";
import { NO_CHAOS, type ChaosScoreResult } from "./lib/filesFns/chaosOps";

/** The app's chaos score; off (Dev2, 2026-12-16). */
const CHAOS_SCORE_ON = false;
import { chaosScoreValidator } from "./lib/filesFns/validators";
import { fileAccessOf } from "./lib/filesFns/fileAccess";

export async function chaosScoreHandler(
  ctx: ActionCtx,
  args: { workspaceId: Id<"workspaces">; folder?: string },
): Promise<ChaosScoreResult> {
  // Switched off by Dev2 (2026-12-16): a score walked the whole tree, and open tabs, old builds included, asked after
  // every change. Answered as a workspace that has not been scored, which every surface draws as nothing.
  if (!CHAOS_SCORE_ON) return NO_CHAOS;
  const actorUserId = await callerId(ctx);
  const { scope, grantedNames } = await fileAccessOf(ctx, {
    actorUserId,
    workspaceId: args.workspaceId,
    minimum: "member",
  });
  const result = await ctx.runAction(internal.functions.files.runFileOperation, {
    workspaceId: args.workspaceId,
    scope,
    grantedNames,
    operation: { kind: "chaosScore", ...(args.folder === undefined ? {} : { folder: args.folder }) },
  });
  return result as ChaosScoreResult;
}

export const chaosScore = action({
  args: { workspaceId: v.id("workspaces"), folder: v.optional(v.string()) },
  returns: chaosScoreValidator,
  handler: async (ctx, args): Promise<ChaosScoreResult> => await chaosScoreHandler(ctx, args),
});
