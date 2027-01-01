/**
 * What Convex still says of a workspace's access: what its object opens with, whether it is the pinned one, and
 * whether it is owed its first meetings folder. The rules themselves are the object's. Internal only.
 */

import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { firstMeetingsMade, meetingsFolderOwed } from "./lib/workspaces/firstMeetingsFolder";
import { pinnedContextWorkspace } from "./lib/pinnedContext";
import { firstAccess } from "./lib/nodes/firstAccess";

/** The access a new workspace's object opens with (`lib/nodes/firstAccess.ts`). Named as the release before it asked. */
export const accessSet = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.any(),
  handler: async (ctx, { workspaceId }) => await firstAccess(ctx, workspaceId),
});

/** Whether this is the deployment's pinned workspace (`lib/pinnedContext.ts`), the only one a setup read opens. */
export const isPinnedWorkspace = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.boolean(),
  handler: async (ctx, { workspaceId }) => (await pinnedContextWorkspace(ctx))?._id === workspaceId,
});

/**
 * Whether a new personal workspace's first layout still owes it a meetings folder (`lib/scaffold/inObject.ts`). `made`:
 * its object has it now. INTERNAL.
 */
export const scaffoldFolderDefaults = internalMutation({
  args: { workspaceId: v.id("workspaces"), made: v.optional(v.boolean()) },
  returns: v.boolean(),
  handler: async (ctx, { workspaceId, made }) => {
    if (made === true) await firstMeetingsMade(ctx, workspaceId);
    return await meetingsFolderOwed(ctx, workspaceId);
  },
});
