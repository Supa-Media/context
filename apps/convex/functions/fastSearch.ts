import { v } from "convex/values";
import { query } from "../_generated/server";
import { requireUserId } from "./lib/meaningFns/helpers";
import { requireWorkspaceAccess } from "./lib/workspaceAuth";

/** For app builds from before 2027-01-01, which draw a progress bar for anything else. Goes at the next app release. */
export const status = query({
  args: { workspaceId: v.id("workspaces") },
  returns: v.object({ state: v.literal("on"), canChange: v.boolean() }),
  handler: async (ctx, args) => {
    await requireWorkspaceAccess(ctx, args.workspaceId, await requireUserId(ctx));
    return { state: "on" as const, canChange: false };
  },
});
