/**
 * What is left here of access on Convex's own rows. Who can see something is kept and changed in the workspace object
 * (`apps/mcp/src/workspaceStore/accessWrite.js`).
 */

import { v } from "convex/values";
import { internalQuery, query } from "../_generated/server";
import { exportLineValidator, labelledLines, settingValidator } from "./lib/nodes/exportAccessRows";

/** An archive's settings with each grant named (`lib/filesFns/exportAccess.ts`), for the caller it already judged. */
export const exportAccessState = internalQuery({
  args: { lines: v.array(settingValidator) },
  returns: v.array(exportLineValidator),
  handler: async (ctx, { lines }) => await labelledLines(ctx, lines),
});

/**
 * The share dialog of an app from before 2026-12-31 asks this when its workspace's object is slow, and a missing
 * function would throw as it draws. `null` is what it has answered every workspace on its object. Goes with the next
 * release of the app.
 */
export const shareList = query({
  args: { workspaceId: v.id("workspaces"), path: v.string() },
  returns: v.null(),
  handler: () => null,
});
