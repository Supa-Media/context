/**
 * A folder's Sort setting: how its rows are drawn, for everybody in the workspace (owner, 2026-11-04;
 * `docs/decisions/app-and-console/folder-sort.md`, the rules in `listingSort.cjs`).
 *
 * The setting is on the folder's row in the workspace's object, so it follows the folder through every rename and
 * move. The top level has no row: its setting, which a folder
 * with none of its own also draws by, is the workspace's (`workspaces.treeSort`), set from the sort button at the
 * top of the tree. It changes what everybody sees, so it takes an editor, the role reordering takes. A folder the
 * caller cannot see is refused as not found, and never written to.
 * The object judges the caller itself (`lib/nodes/arrangeInObject.ts`).
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { action, query } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { callerId } from "./lib/filesFns/access";
import { requireFolderPath } from "./lib/fileOps/paths";
import { toConvexError } from "./lib/filesFns/operationErrors";
import { FileOpError } from "./lib/fileOps/errors";
import { arrange } from "./lib/nodes/arrangeInObject";
import { getAuthUserId } from "./lib/signedIn";
import { getMembership } from "./lib/workspaceAuth";
import { isListingSort } from "@context/shared/src/listingSort.cjs";
import { fileAccessOf } from "./lib/filesFns/fileAccess";

const sortValidator = v.union(v.string(), v.null());

/** The workspace's own setting, for a member; null for none, or for somebody who is not one. */
export const workspaceSort = query({
  args: { workspaceId: v.id("workspaces") },
  returns: sortValidator,
  handler: async (ctx, { workspaceId }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    if ((await getMembership(ctx, workspaceId, userId)) === null) return null;
    const workspace = await ctx.db.get(workspaceId);
    return workspace !== null && isListingSort(workspace.treeSort) ? workspace.treeSort : null;
  },
});

/** Writes the workspace's own setting, or clears it with null. INTERNAL: `set` has judged the caller. */
export const write = internalMutation({
  args: { workspaceId: v.id("workspaces"), sort: sortValidator },
  returns: v.null(),
  handler: async (ctx, { workspaceId, sort }) => {
    await ctx.db.patch(workspaceId, { treeSort: sort === null ? undefined : sort });
    return null;
  },
});

/** Sort `folder` (`""`: the top level) by `sort`, or back to the order with no setting (null). Editor. */
export const set = action({
  args: {
    workspaceId: v.id("workspaces"),
    folder: v.string(),
    sort: sortValidator,
    /** Also clear the setting of every folder beneath, so they draw by this one ("Apply to folders inside"). */
    inside: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    try {
      const folder = requireFolderPath(args.folder);
      if (args.sort !== null && !isListingSort(args.sort)) throw new FileOpError("PATH_INVALID", "That is not a way to sort.");
      const actorUserId = await callerId(ctx);
      const { scope, grantedNames } = await fileAccessOf(ctx, {
        actorUserId,
        workspaceId: args.workspaceId,
        minimum: "editor",
      });
      const reader = { scope, groups: grantedNames ?? [], userId: actorUserId };
      const arrangement = { folder, ...(folder === "" ? {} : { sort: args.sort }), ...(args.inside === true ? { inside: true } : {}) };
      await arrange(ctx, args.workspaceId, reader, arrangement);
      // The top level has no row in the object: its setting is the workspace's.
      if (folder === "") await ctx.runMutation(internal.functions.folderSort.write, { workspaceId: args.workspaceId, sort: args.sort });
      return null;
    } catch (error) {
      throw toConvexError(error);
    }
  },
});
