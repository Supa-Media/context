/** A workspace whose notes live in its object, a real one behind the real door, and an action's context to ask it from. */

import type { ActionCtx } from "../_generated/server";
import { seedStorageBinding, seedTreeRows, type TestConvex } from "./fixtures.helpers";
import { drain, setFolder, setHome, world } from "./workspaceObjectWorld.helpers";

/** An action's context over the test deployment: what `servedNodesStore` runs its queries and the door's ticket through. */
export function actionCtx(t: TestConvex): ActionCtx {
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    runQuery: (ref: any, args: any) => t.query(ref, args),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    runMutation: (ref: any, args: any) => t.mutation(ref, args),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    runAction: (ref: any, args: any) => t.action(ref, args),
  } as unknown as ActionCtx;
}

export const PATHS = ["plans/a.md", "plans/b.md", "secret/rates.md", "todo.md", "zeta/deep/one.md"];

/** A workspace on its object, its rows and rules pushed through the real door, with `secret/` private. */
export async function pushedWorld() {
  const w = await world();
  const { t, owner, workspaceId, stores } = w;
  await seedStorageBinding(t, { workspaceId, boundBy: owner, status: "connected" });
  await seedTreeRows(t, workspaceId, PATHS);
  await setFolder(t, workspaceId, owner, "plans", "team");
  await setFolder(t, workspaceId, owner, "secret", "private");
  await setHome(t, workspaceId, "object");
  await t.run(async (ctx) => {
    const ids = (await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId)).collect()).map((row) => row._id);
    await ctx.db.insert("workspaceObjectOutbox", { workspaceId, nodeIds: ids, access: true, at: Date.now() });
  });
  await drain(t, workspaceId);
  stores.get(`workspace:${workspaceId}`)!.rows.setHome("object");
  return w;
}
