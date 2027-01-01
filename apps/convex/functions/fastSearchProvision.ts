/**
 * Deleting one workspace's old search database (D1), a copy of its notes that nothing fills or searches any more, and
 * before that carrying out the one thing only it holds: the replay's oldest lines.
 *
 * An `internalAction` reached only by a schedule edge ("scheduling is not calling",
 * `docs/decisions/storage-and-credentials.md`), so nothing that starts a release is a path to the credential it opens.
 * `SEARCH_D1_API_TOKEN` and `SEARCH_D1_ACCOUNT_ID` come from `appSecrets`; without them the row stays `releasing`, never
 * forgotten with the database still there.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalAction, type ActionCtx } from "../_generated/server";
import { oldDatabaseOf } from "./lib/fastSearch";
import { consoleHistoryCopy } from "./lib/searchStoreWipe";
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

/** Door calls one run makes, each about 15 seconds of copying. The next hourly sweep carries on. */
const COPY_CALLS = 20;

/** One workspace's old replay lines carried into its own tables (`apps/mcp/src/history/fromOldDatabase.js`), and kept as done. */
async function copyHistory(ctx: ActionCtx, workspaceId: Id<"workspaces">): Promise<void> {
  const databaseId = oldDatabaseOf(await ctx.runQuery(internal.functions.fastSearch.bindingForWorkspace, { workspaceId }));
  const config = databaseId === null ? null : await configFor(ctx);
  const copy = config === null ? null : consoleHistoryCopy(ctx, workspaceId, { databaseId: databaseId!, ...config });
  if (copy === null) return;
  try {
    for (let calls = 0; calls < COPY_CALLS; calls += 1) {
      if (!(await copy())) continue;
      await ctx.runMutation(internal.functions.fastSearch.forgetIndex, { workspaceId, historyCopied: true });
      return;
    }
  } catch {
    console.warn(JSON.stringify({ event: "old_history_copy_failed", workspaceId }));
  }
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
  args: { workspaceId: v.id("workspaces"), history: v.optional(v.literal(true)) },
  handler: async (ctx, args): Promise<{ released: boolean }> => {
    if (args.history === true) {
      await copyHistory(ctx, args.workspaceId);
      return { released: false };
    }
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
