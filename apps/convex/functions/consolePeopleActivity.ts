/**
 * The staff console's People page: each account's last 30 days (texts to Tex, notes created and changed, AI client
 * calls, active days), read once per visit. An action, because the notes are Analytics Engine points; the staff check
 * is the internal query every admin action uses. The logic is `lib/adminFns/peopleActivity.ts`.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { action, internalQuery } from "../_generated/server";
import { toConvexError } from "./lib/adminFns/errors";
import { activeArgsValidator, activePeopleHandler, activeRange, activeWriters } from "./lib/adminFns/activePeople";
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
  args: { at: v.optional(v.number()), active: v.optional(activeArgsValidator) },
  returns: activityRowsValidator,
  handler: async (ctx, args) => {
    const now = args.at ?? Date.now();
    // The Active people page asks for its window only (`lib/adminFns/activePeople.ts`): the 30 days aren't read.
    if (args.active !== undefined) {
      const active = await activePeopleHandler(ctx, now, args.active.window, args.active.writers);
      return { people: [], truncated: active.truncated, active };
    }
    return await activityRowsHandler(ctx, now);
  },
});

/**
 * With `window` (days, at most 30), the Active people page's answer instead (`active`): who texted Tex or saved a note
 * in the app on each day of the window ending today, by handle, marked staff or not (SUPA-188).
 */
export const peopleActivity = action({
  args: { window: v.optional(v.number()) },
  returns: peopleActivityValidator,
  handler: async (ctx, args): Promise<PeopleActivity> => {
    try {
      await ctx.runQuery(internal.functions.admin.requireAdminActor, {});
    } catch (error) {
      throw toConvexError(error);
    }
    const now = Date.now();
    const env = {
      CLOUDFLARE_ANALYTICS_TOKEN: process.env.CLOUDFLARE_ANALYTICS_TOKEN,
      CLOUDFLARE_ANALYTICS_ACCOUNT_ID: process.env.CLOUDFLARE_ANALYTICS_ACCOUNT_ID,
      APP_ENV: process.env.APP_ENV,
    };
    if (args.window !== undefined) {
      const writers = await activeWriters(env, activeRange(args.window, now).from);
      const rows = (await ctx.runQuery(internal.functions.consolePeopleActivity.activityRows, {
        at: now,
        active: { window: args.window, writers: typeof writers === "string" ? [] : writers },
      })) as ActivityRows;
      return { people: [], truncated: rows.truncated, notesError: typeof writers === "string" ? writers : null, active: rows.active };
    }
    const [rows, notes] = await Promise.all([
      ctx.runQuery(internal.functions.consolePeopleActivity.activityRows, { at: now }) as Promise<ActivityRows>,
      personNotes(env, now),
    ]);
    return joinActivity(rows, notes, now);
  },
});
