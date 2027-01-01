/**
 * The storage binding a workspace's object keeps, sealed, for the gateway (decided by the owner, 2026-11-02;
 * `docs/decisions/storage-and-credentials/credential-basics.md`, "A binding kept in its workspace's object is sealed
 * to it"; `apps/mcp/src/workspaceStore/bindingRows.js`).
 *
 * The control plane never puts one there and cannot read one: the gateway seals what `/gateway/binding` answered
 * with a key only it derives. What the control plane does is take it away whenever what it is made of changes
 * (`lib/rowWatch/watch.ts` `BINDING_TABLES`). A kept copy may be served for days (`store/objectBinding.js`
 * `SERVE_STALE_MS`), so a clear is owed until the object took it: `workspaceObjectHomes.bindingClearDue`, written with
 * the change, goes only then, and the hourly sweep (`workspaceObjectsMove.ts`) runs again what was lost.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import { objectDoor } from "./lib/rowWatch/objectDoor";

/** How soon a clear that failed is tried again; after the last, the hourly sweep takes it. */
const RETRY_MS = [5_000, 30_000, 2 * 60_000, 10 * 60_000];

/** Clear the binding `workspaceId`'s object keeps, and try again while it can't be reached. */
export const clear = internalAction({
  args: { workspaceId: v.id("workspaces"), attempt: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { workspaceId, attempt = 0 }) => {
    // Read before the object is asked, so a change made while it clears is still owed afterwards.
    const at = await ctx.runQuery(internal.functions.workspaceObjectPush.pending, { workspaceId });
    if (at === null) return null;
    try {
      await objectDoor(ctx, workspaceId)("ws.binding.clear");
      await ctx.runMutation(internal.functions.workspaceObjectPush.ack, { workspaceId, at });
    } catch (error) {
      console.warn(JSON.stringify({ event: "workspace_binding_clear_failed", workspaceId, attempt, reason: error instanceof Error ? error.message : "failed" }));
      const wait = RETRY_MS[attempt];
      if (wait !== undefined) await ctx.scheduler.runAfter(wait, internal.functions.workspaceObjectBinding.clear, { workspaceId, attempt: attempt + 1 });
    }
    return null;
  },
});
