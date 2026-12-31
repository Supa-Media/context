/**
 * Paths under a built-in folder's default name, carried to the folder doing
 * that job (`lib/nodes/folderJobs.ts`, `canonicalJobPath`). Asked by the
 * credential barrier's job lens (`lib/filesFns/jobLens.ts`).
 *
 * A workspace on its object keeps its folders there, so this answers
 * `{ stopped: true }` and carries nothing (`copyStale`); the lens then asks the
 * object (`ws.facts.rows`, ask `jobs`).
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
