/**
 * A page's cover, kept for its link's card (`lib/shares/pageCover.ts`). The
 * gateway reports the cover it drew (`lib/gatewayRoutes/pageCover.ts`); the
 * bytes go to the owner's bucket and each link of the page keeps the leaf. A
 * link made later finds the picture by the note's id (`lib/shares/entryNote.ts`).
 */

import { v } from "convex/values";
import { internalMutation } from "./lib/rowWatch/mutations";
import { isCoverable } from "./lib/shares/pageCover";
import { MAX_ACTIVE_SHARES } from "./lib/shares/standing";

/** Keep the leaf on the page's live links. INTERNAL: the caller has checked the writer and the page. */
export const recordCover = internalMutation({
  args: { workspaceId: v.id("workspaces"), noteId: v.string(), leaf: v.string() },
  returns: v.null(),
  handler: async (ctx, { workspaceId, noteId, leaf }) => {
    const shares = await ctx.db
      .query("noteShares")
      .withIndex("by_workspace_status", (q) => q.eq("workspaceId", workspaceId).eq("status", "active"))
      .take(MAX_ACTIVE_SHARES);
    for (const share of shares) if (share.entryNoteId === noteId && isCoverable(share)) await ctx.db.patch(share._id, { pageCover: leaf });
    return null;
  },
});
