/**
 * The staff console's People page: each account's last 30 days (texts to Tex, notes created and changed, AI client
 * calls, active days), read once per visit. An action, because the notes are Analytics Engine points; the staff check
 * is the internal query every admin action uses. The logic is `lib/adminFns/peopleActivity.ts`.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { action, internalQuery } from "../_generated/server";
import { toConvexError } from "./lib/adminFns/errors";
import { ACTIVE_MAX_DAYS, activeArgsValidator, activePeopleHandler, activeRange, activeWriters } from "./lib/adminFns/activePeople";
import { growthTotalsArgs, growthTotalsHandler } from "./lib/adminFns/growthTotals";
import { workspaceDays } from "./lib/adminFns/usageCounts";
import {
  activityDays,
  activityRowsHandler,
  activityRowsValidator,
  joinActivity,
  peopleActivityValidator,
  personNotes,
  type ActivityRows,
  type PeopleActivity,
  workspaceDaysValidator,
} from "./lib/adminFns/peopleActivity";

/** The control plane's counters for the 30 days. Internal: only `peopleActivity` asks, after the staff check. */
export const activityRows = internalQuery({
  args: { at: v.optional(v.number()), active: v.optional(activeArgsValidator), totals: v.optional(growthTotalsArgs), counted: v.optional(workspaceDaysValidator) },
  returns: activityRowsValidator,
  handler: async (ctx, args) => {
    const now = args.at ?? Date.now();
    // The Growth page asks for its counts only.
    if (args.totals !== undefined) {
      const totals = await growthTotalsHandler(ctx, now, args.totals.writers);
      return { people: [], truncated: totals.cut, totals };
    }
    // The Active people page asks for its window only (`lib/adminFns/activePeople.ts`): the 30 days aren't read.
    if (args.active !== undefined) {
      const active = await activePeopleHandler(ctx, now, args.active.window, args.active.writers);
      return { people: [], truncated: active.truncated, active };
    }
    return await activityRowsHandler(ctx, now, args.counted ?? []);
  },
});

/**
 * With `window` (days, at most 30), the Active people page's answer instead (`active`): who texted Tex or saved a note
 * in the app on each day of the window ending today, by handle, marked staff or not (SUPA-188).
 *
 * With `totals`, the Growth page's counts instead (`growthTotals.ts`, SUPA-364): numbers only, nobody's id or name.
 */
export const peopleActivity = action({
  args: { window: v.optional(v.number()), totals: v.optional(v.boolean()) },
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
    if (args.totals === true) {
      const writers = await activeWriters(env, activeRange(ACTIVE_MAX_DAYS, now).from);
      const unread = typeof writers === "string";
      const rows = (await ctx.runQuery(internal.functions.consolePeopleActivity.activityRows, {
        at: now,
        // Null, never an empty list: without the app's saves an activity count would read low, so none is given.
        totals: { writers: unread ? null : writers },
      })) as ActivityRows;
      return { people: [], truncated: rows.truncated, notesError: unread ? writers : null, totals: rows.totals };
    }
    if (args.window !== undefined) {
      const writers = await activeWriters(env, activeRange(args.window, now).from);
      const rows = (await ctx.runQuery(internal.functions.consolePeopleActivity.activityRows, {
        at: now,
        active: { window: args.window, writers: typeof writers === "string" ? [] : writers },
      })) as ActivityRows;
      return { people: [], truncated: rows.truncated, notesError: typeof writers === "string" ? writers : null, active: rows.active };
    }
    const [counted, notes] = await Promise.all([
      // Refused, the page still shows the rest and says so, as it does for the notes.
      workspaceDays(env, activityDays(now)[0]).catch((error: unknown) => ({ workspaces: [], cut: false, refused: String(error instanceof Error ? error.message : error) })),
      personNotes(env, now),
    ]);
    const rows = (await ctx.runQuery(internal.functions.consolePeopleActivity.activityRows, { at: now, counted: counted.workspaces })) as ActivityRows;
    const out = joinActivity({ ...rows, truncated: rows.truncated || counted.cut }, notes, now);
    return "refused" in counted ? { ...out, notesError: out.notesError ?? counted.refused } : out;
  },
});
