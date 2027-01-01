/**
 * The pinned workspace's rows as its move to "team means members" left them in October 2026 (decided by the owner,
 * 2026-10-19; `docs/decisions/privacy-and-sharing/all-context-users.md`), made from a world written the older way:
 * every `team` row but the bug reports open to every account too, and every row in the old Members position (base
 * `private` with the built-in `members` grant) at base `team`.
 */
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { refreshSnapshot } from "../../functions/lib/nodes/accessBackfill";
import { PINNED_CONTEXT_SLUG } from "@context/shared";

const BUGS = "areas/tex-bugs";

export async function movePinnedRows(ctx: MutationCtx): Promise<void> {
  const pinned = await ctx.db.query("workspaces").filter((q) => q.eq(q.field("slug"), PINNED_CONTEXT_SLUG)).first();
  if (pinned === null) throw new Error("no pinned workspace");
  const workspaceId: Id<"workspaces"> = pinned._id;
  const rows = (await ctx.db.query("nodes").collect()).filter((row) => row.workspaceId === workspaceId && row.goneAt === undefined);
  for (const row of rows) {
    const grants = (await ctx.db.query("nodeAccess").withIndex("by_node", (q) => q.eq("nodeId", row._id)).collect()).filter((grant) => grant.source !== "share");
    if (row.access?.base === "team" && row.path !== BUGS && !row.path.startsWith(`${BUGS}/`) && !grants.some((grant) => grant.granteeKind === "accounts")) {
      await ctx.db.insert("nodeAccess", { workspaceId, nodeId: row._id, granteeKind: "accounts", role: "view", at: Date.now(), source: "owner" });
    }
    const members = grants.filter((grant) => grant.granteeKind === "members");
    if (row.access?.base !== "private" || members.length === 0) continue;
    await ctx.db.patch(row._id, { access: { base: "team" } });
    for (const grant of members) await ctx.db.delete(grant._id);
  }
  await refreshSnapshot(ctx, workspaceId);
}
