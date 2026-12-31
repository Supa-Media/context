/** Puts a workspace on its object, where Convex keeps no copy of its tree (`copyStale`, `functions/lib/nodes/treeCopyStop.ts`). */

import type { Id } from "../_generated/dataModel";
import type { TestConvex } from "./fixtures.helpers";

export async function putOnObject(t: TestConvex, workspaceId: Id<"workspaces">): Promise<void> {
  await t.run(async (ctx) => {
    const held = await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique();
    if (held === null) await ctx.db.insert("workspaceObjectHomes", { workspaceId, home: "object", since: 0 });
    else await ctx.db.patch(held._id, { home: "object" });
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
