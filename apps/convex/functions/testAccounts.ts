/**
 * Marks the accounts made with a fictional 555-01XX number before `newPhoneAccount` marked them itself (Dev,
 * 2026-12-07: the six @signup accounts the staging sign-up scripts left on production). Run from
 * `.github/workflows/test-accounts-backfill.yml`: a page of accounts at a time, each page scheduling the next, and
 * running it again marks nothing new. Logs counts only, never a number. See `lib/testAccounts.ts`.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalMutation } from "./lib/rowWatch/mutations";
import { isFictionalPhone, markTestAccount } from "./lib/testAccounts";

/** Accounts read per page. */
const PAGE = 200;

export const backfill = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())), marked: v.optional(v.number()), read: v.optional(v.number()) },
  returns: v.object({ marked: v.number(), read: v.number(), done: v.boolean() }),
  handler: async (ctx, args) => {
    const page = await ctx.db.query("users").paginate({ cursor: args.cursor ?? null, numItems: PAGE });
    let marked = args.marked ?? 0;
    const read = (args.read ?? 0) + page.page.length;
    for (const user of page.page) {
      if (isFictionalPhone(user.phone) && (await markTestAccount(ctx, user._id, "fictional_phone"))) marked += 1;
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.functions.testAccounts.backfill, { cursor: page.continueCursor, marked, read });
    } else {
      console.log(JSON.stringify({ event: "test_accounts_backfill_done", marked, read }));
    }
    return { marked, read, done: page.isDone };
  },
});
