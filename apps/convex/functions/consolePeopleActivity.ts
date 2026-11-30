/**
 * The staff console's People page: each account's last 30 days (texts to Tex, notes created and changed, AI client
 * calls, active days), read once per visit. An action, because the notes are Analytics Engine points; the staff check
 * is the internal query every admin action uses. The logic is `lib/adminFns/peopleActivity.ts`.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { action, internalQuery } from "../_generated/server";
import { toConvexError } from "./lib/adminFns/errors";
import {
  activityRowsHandler,
  activityRowsValidator,
  joinActivity,
  peopleActivityValidator,
  personNotes,
  type ActivityRows,
  type PeopleActivity,
} from "./lib/adminFns/peopleActivity";

/** The control plane's counters for the 30 days. Internal: only `peopleActivity` asks, after the staff check. */
export const activityRows = internalQuery({
  args: { at: v.optional(v.number()) },
  returns: activityRowsValidator,
  handler: async (ctx, args) => await activityRowsHandler(ctx, args.at ?? Date.now()),
});

export const peopleActivity = action({
  args: {},
  returns: peopleActivityValidator,
  handler: async (ctx): Promise<PeopleActivity> => {
    try {
      await ctx.runQuery(internal.functions.admin.requireAdminActor, {});
    } catch (error) {
      throw toConvexError(error);
    }
    const now = Date.now();
    const [rows, notes] = await Promise.all([
      ctx.runQuery(internal.functions.consolePeopleActivity.activityRows, { at: now }) as Promise<ActivityRows>,
      personNotes(
        {
          CLOUDFLARE_ANALYTICS_TOKEN: process.env.CLOUDFLARE_ANALYTICS_TOKEN,
          CLOUDFLARE_ANALYTICS_ACCOUNT_ID: process.env.CLOUDFLARE_ANALYTICS_ACCOUNT_ID,
          APP_ENV: process.env.APP_ENV,
        },
        now,
      ),
    ]);
    return joinActivity(rows, notes, now);
  },
});
