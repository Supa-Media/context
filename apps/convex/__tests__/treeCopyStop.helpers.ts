/**
 * Puts a workspace where `copyStale` (`functions/lib/nodes/treeCopyStop.ts`) answers true, one half at a time: on its
 * object (`workspaceObjectHomes`), and Convex's copy of its tree stopped (`files.tree-copy-stopped` for everyone). A
 * test that sets only one half sees what the flag off, or a workspace not on its object, still does (SUPA-93).
 */

import type { Id } from "../_generated/dataModel";
import { TREE_COPY_STOP_FLAG } from "../functions/lib/nodes/treeCopyStop";
import type { TestConvex } from "./fixtures.helpers";

export async function putOnObject(t: TestConvex, workspaceId: Id<"workspaces">): Promise<void> {
  await t.run(async (ctx) => {
    const held = await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique();
    if (held === null) await ctx.db.insert("workspaceObjectHomes", { workspaceId, home: "object", since: 0 });
    else await ctx.db.patch(held._id, { home: "object" });
  });
}

export async function stopTreeCopy(t: TestConvex): Promise<void> {
  await t.run(async (ctx) => {
    const by = (await ctx.db.query("users").first())!._id;
    await ctx.db.insert("featureFlags", { flagId: TREE_COPY_STOP_FLAG, mode: "everyone", updatedAt: 1, updatedBy: by });
  });
}

/** Cancel every scheduled job, so the next cron pass is read on its own. */
export async function clearScheduled(t: TestConvex): Promise<void> {
  await t.run(async (ctx) => {
    for (const job of await ctx.db.system.query("_scheduled_functions").collect()) {
      if (job.state.kind === "pending") await ctx.scheduler.cancel(job._id);
    }
  });
}
