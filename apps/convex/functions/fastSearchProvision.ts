/**
 * Deleting one workspace's old search database (D1), a copy of its notes that nothing fills or searches any more.
 *
 * An `internalAction` reached only by a schedule edge ("scheduling is not calling",
 * `docs/decisions/storage-and-credentials.md`), so nothing that starts a release is a path to the credential it opens.
 * `SEARCH_D1_API_TOKEN` and `SEARCH_D1_ACCOUNT_ID` come from `appSecrets`; without them the row stays `releasing`, never
 * forgotten with the database still there.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction, type ActionCtx } from "../_generated/server";
import { D1_ACCOUNT_SECRET, D1_TOKEN_SECRET, deleteDatabase, type D1Config } from "./lib/d1";

/**
 * Read both halves of the credential, or `null` if either is missing.
 *
 * Both or neither: a token with no account id, or an account id with no token,
 * is a half-configured deployment and reads exactly like an unconfigured one
 * to everything downstream. Reporting them separately would be two error
 * states with one cure.
 */
async function configFor(ctx: ActionCtx): Promise<D1Config | null> {
  const apiToken = await ctx.runAction(
    internal.functions.admin.readIntegrationSecret,
    { name: D1_TOKEN_SECRET },
  );
  const accountId = await ctx.runAction(
    internal.functions.admin.readIntegrationSecret,
    { name: D1_ACCOUNT_SECRET },
  );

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
 * Delete a released workspace's database, then forget the row.
 *
 * **The row is only forgotten once Cloudflare confirms the delete.** A release
 * that removed the row first and then failed would leave the derived copy on
 * our infrastructure with nothing left pointing at it — which is precisely the
 * outcome the opt-out exists to prevent, arrived at by tidying up.
 *
 * A failure here leaves the row `releasing`, which serves nothing and still
 * says which database is left to delete.
 */
export const releaseIndex = internalAction({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, args): Promise<{ released: boolean }> => {
    const binding = await ctx.runQuery(
      internal.functions.fastSearch.bindingForWorkspace,
      { workspaceId: args.workspaceId },
    );
    if (binding === null) return { released: true };
    // Not released: the row still says the database is this workspace's.
    if (binding.optedIn) return { released: false };

    if (binding.databaseId === undefined) {
      await ctx.runMutation(internal.functions.fastSearch.forgetIndex, {
        workspaceId: args.workspaceId,
      });
      return { released: true };
    }

    const config = await configFor(ctx);
    if (config === null) {
      // Nothing can be deleted without the token. The row stays `releasing`
      // rather than being forgotten with the database still there.
      return { released: false };
    }

    try {
      await deleteDatabase(config, binding.databaseId);
    } catch {
      // Left `releasing` deliberately. See the header: a failed delete must
      // not become a forgotten row.
      return { released: false };
    }

    await ctx.runMutation(internal.functions.fastSearch.forgetIndex, {
      workspaceId: args.workspaceId,
    });
    return { released: true };
  },
});
