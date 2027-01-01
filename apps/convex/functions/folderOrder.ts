/**
 * The order a folder's rows are drawn in, set by a person (owner, 2026-10-18; replaces
 * number prefixes: `docs/decisions/app-and-console/folder-jobs.md`).
 *
 * "Move up", "Move down" and dragging a row among its siblings send the rows
 * of one level in the order wanted; each gets `order` on its row, in steps of
 * ten (`compareListingEntries` draws folders by it, and `listingSort.cjs`
 * draws every row by it in a folder set to custom order, owner 2026-11-04:
 * `functions/folderSort.ts`). Notes are named beside folders since then. It
 * changes what everybody's list looks like, so it takes an editor, the role
 * renaming takes. A row the caller cannot see is not touched and not named:
 * it keeps the place it had. The rows are the workspace object's to write
 * (`lib/nodes/arrangeInObject.ts`).
 */

import { v } from "convex/values";
import { action } from "../_generated/server";
import { callerId } from "./lib/filesFns/access";
import { requireFolderPath } from "./lib/fileOps/paths";
import { toConvexError } from "./lib/filesFns/operationErrors";
import { FileOpError } from "./lib/fileOps/errors";
import { arrange } from "./lib/nodes/arrangeInObject";
import { fileAccessOf } from "./lib/filesFns/fileAccess";

/** Rows one call may order: past any real level, a bound on the writes. */
export const FOLDER_ORDER_MAX = 500;

/** Draw the rows (folders and notes) under `parent` in the order given. Editor. Rows not named keep their place. */
export const set = action({
  args: {
    workspaceId: v.id("workspaces"),
    parent: v.string(),
    /** The rows of `parent` in the order wanted, folders and notes alike; named `folders` from before notes were. */
    folders: v.array(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    try {
      const parent = requireFolderPath(args.parent);
      const prefix = parent === "" ? "" : `${parent}/`;
      if (args.folders.length > FOLDER_ORDER_MAX) throw new FileOpError("PATH_INVALID", "That is too many rows to order at once.");
      const folders = args.folders.map((path) => requireFolderPath(path));
      if (
        new Set(folders).size !== folders.length ||
        folders.some((path) => !path.startsWith(prefix) || path.slice(prefix.length).includes("/") || path === parent)
      ) {
        throw new FileOpError("PATH_INVALID", "Each row must sit directly in the folder being ordered, once.");
      }
      const actorUserId = await callerId(ctx);
      const { scope, grantedNames } = await fileAccessOf(ctx, {
        actorUserId,
        workspaceId: args.workspaceId,
        minimum: "editor",
      });
      const reader = { scope, groups: grantedNames ?? [], userId: actorUserId };
      await arrange(ctx, args.workspaceId, reader, { folder: parent, order: folders });
      return null;
    } catch (error) {
      throw toConvexError(error);
    }
  },
});
