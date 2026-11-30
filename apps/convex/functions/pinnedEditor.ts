/**
 * Whether the signed-in person is an owner or editor of the pinned context
 * (`PINNED_CONTEXT_SLUG`), the people who build the product. A member who only
 * reads there is not. The app uses it to draw where each turn's time went in a
 * chat's history (Dev, 2026-11-03: "only breakdowns for developers", then "not
 * just admin page, any context-lc editor").
 *
 * It decides what the app draws, never what anyone may read: the `timing`
 * block lives on the person's own reply entries, which the gateway hands them
 * whoever they are.
 */

import { v } from "convex/values";
import { PINNED_CONTEXT_SLUG } from "@context/shared";
import { query } from "../_generated/server";
import { getAuthUserId } from "./lib/signedIn";
import { getMembership } from "./lib/workspaceAuth";

export const isPinnedEditor = query({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return false;
    const pinned = await ctx.db
      .query("workspaces")
      .withIndex("by_slug", (q) => q.eq("slug", PINNED_CONTEXT_SLUG))
      .unique();
    if (pinned === null) return false;
    const membership = await getMembership(ctx, pinned._id, userId);
    return membership?.role === "owner" || membership?.role === "editor";
  },
});
