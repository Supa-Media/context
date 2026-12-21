/**
 * Paths under a built-in folder's default name, carried to the folder doing
 * that job (`lib/nodes/folderJobs.ts`, `canonicalJobPath`). Asked by the
 * credential barrier's job lens (`lib/filesFns/jobLens.ts`).
 *
 * Off Convex (SUPA-93): this reads Convex's copy of the tree. Once that copy
 * has stopped for a workspace on its object (`copyStale`), it answers
 * `{ stopped: true }` and carries nothing: a folder renamed in the object since
 * would be missed, and a job's folder made there since would not be seen. The
 * lens then asks the object (`ws.facts.rows`, ask `jobs`).
 */

import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import { canonicalJobPath } from "./lib/nodes/folderJobs";
import { copyStale } from "./lib/nodes/treeCopyStop";

/** Paths one call carries: a `readMany` page, with room. */
const MAX_PATHS = 200;

export const carry = internalQuery({
  args: { workspaceId: v.id("workspaces"), paths: v.array(v.string()) },
  returns: v.union(v.array(v.string()), v.object({ stopped: v.literal(true) })),
  handler: async (ctx, { workspaceId, paths }) => {
    if (await copyStale(ctx, workspaceId)) return { stopped: true as const };
    const out: string[] = [];
    for (const path of paths.slice(0, MAX_PATHS)) out.push(await canonicalJobPath(ctx.db, workspaceId, path));
    return [...out, ...paths.slice(MAX_PATHS)];
  },
});
