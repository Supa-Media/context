/**
 * Edit grants already on a person's Tex folder, counted and taken away (Architect, 2026-11-30: "count any existing
 * edit grants on a tex/ folder (a number only, no names), revoke any you find, and paste the count"). New ones are
 * refused where a list is written (`lib/nodes/setAccess.ts`, `workspaceStore/accessWrite.js`); this is for the ones
 * made before.
 *
 * Run from the `Tex folder edit grants` workflow, whose log is public: it answers counts and a cursor only, never a
 * workspace, a path or a name. `dryRun` counts and changes nothing. A revoke rewrites the row's list without its edit
 * grants, through `setAccessRow` as the owner, so the change is audited and reaches an object-home workspace's object
 * as any list change does. Read grants on the row are kept.
 */

import { v } from "convex/values";
import { insideTexFolder } from "@context/shared/src/texFolderEdit.cjs";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { texFolderPath } from "./lib/noteIds/texHome";
import { granteeInputOf, setAccessRow, type GranteeInput } from "./lib/nodes/setAccess";

/** Workspaces read per page. */
const PAGE = 50;

export const sweep = internalMutation({
  args: { dryRun: v.boolean(), cursor: v.optional(v.string()) },
  returns: v.object({ dryRun: v.boolean(), people: v.number(), found: v.number(), revoked: v.number(), failed: v.number(), done: v.boolean(), cursor: v.string() }),
  handler: async (ctx, { dryRun, cursor }) => {
    const page = await ctx.db.query("workspaces").paginate({ cursor: cursor ?? null, numItems: PAGE });
    let people = 0;
    let found = 0;
    let revoked = 0;
    let failed = 0;
    for (const workspace of page.page) {
      if (workspace.kind !== "personal") continue;
      people += 1;
      const texFolder = await texFolderPath(ctx.db, workspace._id);
      if (texFolder === null) continue;
      const edits = (await ctx.db
        .query("nodeAccess")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspace._id))
        .collect()).filter((grant) => grant.role === "edit");
      if (edits.length === 0) continue;
      const byNode = new Map<string, Doc<"nodeAccess">[]>();
      for (const grant of edits) byNode.set(grant.nodeId, [...(byNode.get(grant.nodeId) ?? []), grant]);
      for (const grants of byNode.values()) {
        const row = await ctx.db.get(grants[0].nodeId);
        if (row === null || row.goneAt !== undefined || !insideTexFolder(row.path, texFolder)) continue;
        found += grants.length;
        if (dryRun) continue;
        const done = await revokeEdits(ctx, workspace, row);
        if (done) revoked += grants.length;
        else failed += grants.length;
      }
    }
    return { dryRun, people, found, revoked, failed, done: page.isDone, cursor: page.continueCursor };
  },
});

/** The row's own list again, without its edit grants. Shares and derived grants are not the owner's list and stay. */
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
    actor: { userId: workspace.createdBy, role: "owner", clientId: "context_tex_folder_guard" },
  });
  return answer.ok;
}
