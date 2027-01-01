/**
 * List the people the caller has blocked and let the caller unblock them.
 * A report can add a block through `submitReport` in `reports.ts`.
 * See `lib/blocks.ts` and `docs/decisions/privacy-and-sharing/reporting-and-blocking.md`.
 */

import { v } from "convex/values";
import { requireAuthId } from "./lib/signedIn";
import { query } from "../_generated/server";
import { mutation } from "./lib/rowWatch/mutations";
import type { Id } from "../_generated/dataModel";
import { MAX_BLOCKS, removeBlock } from "./lib/blocks";
import { handleForUser } from "./lib/identities";
import { sharerName } from "./lib/shares/inboxTitle";

export const unblockPerson = mutation({
  args: {
    /** As `listBlockedPeople` gave it. A string, so a malformed id is one more no-op. */
    userId: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = (await requireAuthId(ctx)) as Id<"users">;
    const blockedId = ctx.db.normalizeId("users", args.userId);
    if (blockedId === null) return null;
    await removeBlock(ctx, userId, blockedId);
    return null;
  },
});

/** The people I blocked, newest first: who they are to me, nothing more. */
export const listBlockedPeople = query({
  args: {},
  returns: v.array(
    v.object({
      userId: v.id("users"),
      /** Their handle without the `@`, or `null` for an account with none. */
      handle: v.union(v.string(), v.null()),
      name: v.union(v.string(), v.null()),
      blockedAt: v.number(),
    }),
  ),
  handler: async (ctx) => {
    const userId = (await requireAuthId(ctx)) as Id<"users">;
    const rows = await ctx.db
      .query("userBlocks")
      .withIndex("by_blocker", (q) => q.eq("blockerId", userId))
      .order("desc")
      .take(MAX_BLOCKS);
    const people = [];
    for (const row of rows) {
      people.push({
        userId: row.blockedId,
        handle: await handleForUser(ctx, row.blockedId),
        name: await sharerName(ctx, row.blockedId),
        blockedAt: row.createdAt,
      });
    }
    return people;
  },
});
