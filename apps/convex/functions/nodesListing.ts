/**
 * One folder from the Convex tree's rows, for a workspace that is not on its object. The app lists through the gateway
 * (`docs/decisions/storage-and-credentials/app-reads-through-gateway.md`, SUPA-93).
 */

import { v } from "convex/values";
import { internalQuery, query } from "../_generated/server";
import { clearanceOf } from "./lib/clearance";
import { listingValidator } from "./lib/filesFns/validators";
import { listFolderFromNodes, treeServesNow } from "./lib/nodes/listing";
import { copyStale } from "./lib/nodes/treeCopyStop";

/**
 * The listing for the file-operation barrier's `list` (shared folder
 * links, share cards, routines and plugins), which has already decided who is
 * asking and at what clearance. `null` while the tree does not serve, or for a
 * workspace on its object (`copyStale`), and the barrier answers `NOT_SERVED`.
 */
export const listServed = internalQuery({
  args: {
    workspaceId: v.id("workspaces"),
    path: v.string(),
    scope: v.union(v.literal("private"), v.literal("team")),
    grantedNames: v.optional(v.array(v.string())),
  },
  returns: v.union(v.null(), listingValidator),
  handler: async (ctx, { workspaceId, path, scope, grantedNames }) => {
    if (!(await treeServesNow(ctx.db, workspaceId))) return null;
    // A workspace on its object that could not answer is not served: nothing falls back to Convex (SUPA-93).
    if (await copyStale(ctx, workspaceId)) return null;
    const listing = await listFolderFromNodes(ctx, workspaceId, path, clearanceOf(scope, grantedNames ?? []));
    return { kind: "listing" as const, ...listing };
  },
});


/** What app tabs opened before 2026-12-31 still ask. `null` leaves their tree to its socket; delete in the next release. */
export const listFolder = query({
  args: { workspaceId: v.id("workspaces"), path: v.string() },
  returns: v.null(),
  handler: () => null,
});
