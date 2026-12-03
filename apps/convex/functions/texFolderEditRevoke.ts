/**
 * Edit grants already in a person's Tex folder, taken away with the workspace's object told first (Architect,
 * 2026-11-30: revoke any you find).
 *
 * The sweep (`texFolderEditGrants.ts`) revoked them from a bare mutation, and at each row's stored path. Both let a
 * revoked edit come back. A list written to Convex with no mark open in the object (`lib/rowWatch/objectFirst.ts`) is
 * not what the object holds, and the object's own later writes can carry the old list back, as they did for team bases
 * (`texFolderTeamNarrow.ts`). And a stored path can name where another row now lives: the revoke then wrote this row's
 * remaining list onto that other row and left this row's edit grant in place. So each workspace's revoke runs here,
 * inside `objectFirst`, and writes at each row's live path.
 *
 * Run from the `Tex folder edit grants` workflow, whose log is public: counts and a cursor only.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalAction, internalQuery, type MutationCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { objectFirst } from "./lib/rowWatch/objectFirst";
import { texFolderPath } from "./lib/noteIds/texHome";
import { granteeInputOf, setAccessRow, type GranteeInput } from "./lib/nodes/setAccess";
import { editRowsInside, GUARD_CLIENT } from "./texFolderEditGrants";

/** Workspaces read per page. */
const PAGE = 50;

/** The personal workspaces in one page that hold an edit grant in their Tex folder. */
export const withEdits = internalQuery({
  args: { cursor: v.optional(v.string()) },
  returns: v.object({ workspaceIds: v.array(v.id("workspaces")), done: v.boolean(), cursor: v.string() }),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query("workspaces").paginate({ cursor: cursor ?? null, numItems: PAGE });
    const workspaceIds: Id<"workspaces">[] = [];
    for (const workspace of page.page) {
      if (workspace.kind !== "personal") continue;
      const texFolder = await texFolderPath(ctx.db, workspace._id);
      if (texFolder === null) continue;
      if ((await editRowsInside(ctx, workspace._id, texFolder)).inside.length > 0) workspaceIds.push(workspace._id);
    }
    return { workspaceIds, done: page.isDone, cursor: page.continueCursor };
  },
});

/** One workspace's Tex-folder edit grants, taken away as its owner. Counted by grant. */
export const revokeIn = internalMutation({
  args: { workspaceId: v.id("workspaces") },
  returns: v.object({ revoked: v.number(), failed: v.number() }),
  handler: async (ctx, { workspaceId }) => {
    const workspace = await ctx.db.get(workspaceId);
    if (workspace === null || workspace.kind !== "personal") return { revoked: 0, failed: 0 };
    const texFolder = await texFolderPath(ctx.db, workspaceId);
    if (texFolder === null) return { revoked: 0, failed: 0 };
    let revoked = 0;
    let failed = 0;
    for (const { row, grants } of (await editRowsInside(ctx, workspaceId, texFolder)).inside) {
      if (await revokeEdits(ctx, workspace, row)) revoked += grants.length;
      else failed += grants.length;
    }
    return { revoked, failed };
  },
});

/** One page of workspaces, each revoked inside its object's mark. A workspace whose object refused counts as failed. */
export const revoke = internalAction({
  args: { cursor: v.optional(v.string()) },
  returns: v.object({ workspaces: v.number(), revoked: v.number(), failed: v.number(), done: v.boolean(), cursor: v.string() }),
  handler: async (ctx, { cursor }): Promise<{ workspaces: number; revoked: number; failed: number; done: boolean; cursor: string }> => {
    const page: { workspaceIds: Id<"workspaces">[]; done: boolean; cursor: string } = await ctx.runQuery(internal.functions.texFolderEditRevoke.withEdits, { cursor });
    let revoked = 0;
    let failed = 0;
    for (const workspaceId of page.workspaceIds) {
      try {
        const answer: { revoked: number; failed: number } = await objectFirst(ctx, workspaceId, () => ctx.runMutation(internal.functions.texFolderEditRevoke.revokeIn, { workspaceId }));
        revoked += answer.revoked;
        failed += answer.failed;
      } catch {
        failed += 1;
      }
    }
    return { workspaces: page.workspaceIds.length, revoked, failed, done: page.done, cursor: page.cursor };
  },
});

/**
 * The row's own list again, without its edit grants, written at `row.path`, which the caller has located: the row's
 * live path. Shares and derived grants are not the owner's list and stay.
 */
async function revokeEdits(ctx: MutationCtx, workspace: Doc<"workspaces">, row: Doc<"nodes">): Promise<boolean> {
  const held = await ctx.db
    .query("nodeAccess")
    .withIndex("by_node", (q) => q.eq("nodeId", row._id))
    .collect();
  if (held.some((grant) => grant.role === "edit" && grant.source !== "owner")) return false;
  const kept = held
    .filter((grant) => grant.source === "owner" && grant.role !== "edit")
    .map(granteeInputOf)
    .filter((grantee): grantee is GranteeInput => grantee !== null);
  const answer = await setAccessRow(ctx, {
    workspaceId: workspace._id,
    path: row.path,
    // A row holding a list holds a base; were one missing, private is the narrower answer in a personal workspace.
    base: row.access?.base ?? "private",
    grantees: kept,
    actor: { userId: workspace.createdBy, role: "owner", clientId: GUARD_CLIENT },
  });
  return answer.ok;
}
