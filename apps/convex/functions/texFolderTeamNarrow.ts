/**
 * Team bases already in a person's Tex folder, set private with the workspace's object told first (Billy,
 * 2026-12-01: set all of them private, the owner keeps everything).
 *
 * The sweep (`texFolderEditGrants.ts`) narrowed them from a bare mutation. In production three came back on team within
 * minutes, twice: a narrowing written to Convex with no mark open in the object (`lib/rowWatch/objectFirst.ts`) is not
 * what the object holds, and the object's own later writes to those notes carried team back. So each workspace's
 * narrowing runs here, inside `objectFirst`, as every other narrowing write does: the mark opens, the mutation commits,
 * and the mark closes once the object has the rows.
 *
 * Run from the `Tex folder edit grants` workflow, whose log is public: counts and a cursor only.
 */

import { v } from "convex/values";
import { texTeamRefused } from "@context/shared/src/texFolderEdit.cjs";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalAction, internalQuery } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { objectFirst } from "./lib/rowWatch/objectFirst";
import { texFolderPath } from "./lib/noteIds/texHome";
import { setAccessRow } from "./lib/nodes/setAccess";
import { located } from "./lib/nodes/paths";
import { GUARD_CLIENT, teamRowsInside } from "./texFolderEditGrants";

/** Workspaces read per page. */
const PAGE = 50;

/** The personal workspaces in one page that hold a team base in their Tex folder. */
export const withTeamBases = internalQuery({
  args: { cursor: v.optional(v.string()) },
  returns: v.object({ workspaceIds: v.array(v.id("workspaces")), done: v.boolean(), cursor: v.string() }),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query("workspaces").paginate({ cursor: cursor ?? null, numItems: PAGE });
    const workspaceIds: Id<"workspaces">[] = [];
    for (const workspace of page.page) {
      if (workspace.kind !== "personal") continue;
      const texFolder = await texFolderPath(ctx.db, workspace._id);
      if (texFolder === null) continue;
      const rows = await teamRowsInside(ctx, workspace, texFolder);
      if (rows.some((row) => texTeamRefused(row.path, texFolder, row.access?.base))) workspaceIds.push(workspace._id);
    }
    return { workspaceIds, done: page.isDone, cursor: page.continueCursor };
  },
});

/** One workspace's Tex-folder team bases, set private as its owner. */
export const narrowIn = internalMutation({
  args: { workspaceId: v.id("workspaces") },
  returns: v.object({ narrowed: v.number(), failed: v.number() }),
  handler: async (ctx, { workspaceId }) => {
    const workspace = await ctx.db.get(workspaceId);
    if (workspace === null || workspace.kind !== "personal") return { narrowed: 0, failed: 0 };
    const texFolder = await texFolderPath(ctx.db, workspaceId);
    if (texFolder === null) return { narrowed: 0, failed: 0 };
    let narrowed = 0;
    let failed = 0;
    for (const row of await teamRowsInside(ctx, workspace, texFolder)) {
      if (!texTeamRefused(row.path, texFolder, row.access?.base)) continue;
      // A row's stored path can be one its parents no longer spell. Narrowing by that path would find no row and only
      // leave a pending entry (answered ok), so the team base stayed: production, 2026-12-01, three times.
      const live = await located(ctx.db, row);
      if (live === null) {
        // No path reaches it, so nobody reads it; its base is set private on the row itself.
        await ctx.db.patch(row._id, { access: { base: "private" } });
        narrowed += 1;
        continue;
      }
      if (!texTeamRefused(live.path, texFolder, row.access?.base)) continue;
      const answer = await setAccessRow(ctx, { workspaceId, path: live.path, base: "private", actor: { userId: workspace.createdBy, role: "owner", clientId: GUARD_CLIENT } });
      if (answer.ok) narrowed += 1;
      else failed += 1;
    }
    return { narrowed, failed };
  },
});

/** One page of workspaces, each narrowed inside its object's mark. A workspace whose object refused counts as failed. */
export const narrow = internalAction({
  args: { cursor: v.optional(v.string()) },
  returns: v.object({ workspaces: v.number(), narrowed: v.number(), failed: v.number(), done: v.boolean(), cursor: v.string() }),
  handler: async (ctx, { cursor }): Promise<{ workspaces: number; narrowed: number; failed: number; done: boolean; cursor: string }> => {
    const page: { workspaceIds: Id<"workspaces">[]; done: boolean; cursor: string } = await ctx.runQuery(internal.functions.texFolderTeamNarrow.withTeamBases, { cursor });
    let narrowed = 0;
    let failed = 0;
    for (const workspaceId of page.workspaceIds) {
      try {
        const answer: { narrowed: number; failed: number } = await objectFirst(ctx, workspaceId, () => ctx.runMutation(internal.functions.texFolderTeamNarrow.narrowIn, { workspaceId }));
        narrowed += answer.narrowed;
        failed += answer.failed;
      } catch {
        failed += 1;
      }
    }
    return { workspaces: page.workspaceIds.length, narrowed, failed, done: page.done, cursor: page.cursor };
  },
});
