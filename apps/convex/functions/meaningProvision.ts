/**
 * Creating and deleting one workspace's meaning index.
 *
 * `fastSearchProvision.ts`'s shape, for the same reasons: both entry points are
 * `internalAction`s reached only by a schedule edge ("scheduling is not
 * calling", `docs/decisions/storage-and-credentials.md`), every exit records a
 * status, a failure records our sentence and code and logs Cloudflare's own
 * account beside the workspace id, and a release forgets the row only once the
 * delete is confirmed.
 *
 * The credential is fast search's (`SEARCH_D1_API_TOKEN`,
 * `SEARCH_D1_ACCOUNT_ID`); its absence records `NOT_CONFIGURED` and stops, and
 * search by words carries on untouched.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction, type ActionCtx } from "../_generated/server";
import { D1_ACCOUNT_SECRET, D1_TOKEN_SECRET } from "./lib/d1";
import { MeaningIndexError, deleteMeaningIndex, type MeaningConfig } from "./lib/vectorize";

/** Both halves of the credential, or `null`. See `fastSearchProvision`'s `configFor`. */
async function configFor(ctx: ActionCtx): Promise<MeaningConfig | null> {
  const apiToken = await ctx.runAction(internal.functions.admin.readIntegrationSecret, {
    name: D1_TOKEN_SECRET,
  });
  const accountId = await ctx.runAction(internal.functions.admin.readIntegrationSecret, {
    name: D1_ACCOUNT_SECRET,
  });
  if (
    typeof apiToken !== "string" ||
    apiToken.length === 0 ||
    typeof accountId !== "string" ||
    accountId.length === 0
  ) {
    return null;
  }
  return { accountId, apiToken };
}

/**
 * Delete the index of a workspace that turned meaning search off (or is being
 * deleted), then forget the row. A failure leaves the row `releasing`.
 */
export const releaseMeaningIndex = internalAction({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, args): Promise<{ released: boolean }> => {
    const row = await ctx.runQuery(internal.functions.meaningSearch.indexForWorkspace, {
      workspaceId: args.workspaceId,
    });
    if (row === null) return { released: true };
    // Turned back on while this was in flight; the provisioner owns it now.
    if (row.enabled) return { released: false };
    if (row.indexName !== undefined) {
      const config = await configFor(ctx);
      if (config === null) return { released: false };
      try {
        await deleteMeaningIndex(config, row.indexName);
      } catch (error) {
        console.error("meaning_search.release_failed", {
          workspaceId: args.workspaceId,
          code: error instanceof MeaningIndexError ? error.code : "REFUSED",
        });
        return { released: false };
      }
    }
    await ctx.runMutation(internal.functions.meaningSearch.forgetIndex, {
      workspaceId: args.workspaceId,
    });
    return { released: true };
  },
});
