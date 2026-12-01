/**
 * Context's side of Tex's check-in (`lib/texCheckIn.ts`): sending Tex its
 * signals, and emptying the tables Tex's jobs kept here before.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { MAX_SIGNAL_TRIES, SIGNAL_RETRY_MS, postTexSignal } from "./lib/texCheckIn";

const urgency = v.union(v.literal("emergency"), v.literal("asked"), v.literal("fyi"));

export const texSignal = v.union(
  v.object({ signal: v.literal("mail"), userId: v.string(), timeZone: v.string() }),
  v.object({ signal: v.literal("attention"), userId: v.string(), urgency, timeZone: v.string() }),
  v.object({ signal: v.literal("dream"), userId: v.string(), timeZone: v.string() }),
);

/** One signal to Tex's Worker; tried again a minute later, a few times, when it was not taken. Logs codes only. */
export const sendSignal = internalAction({
  args: { signal: texSignal, attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, { signal, attempt }) => {
    const answer = await postTexSignal(signal);
    if (answer !== null) return null;
    if (attempt < MAX_SIGNAL_TRIES) {
      await ctx.scheduler.runAfter(SIGNAL_RETRY_MS, internal.functions.texCheckIns.sendSignal, { signal, attempt: attempt + 1 });
    } else {
      console.warn(JSON.stringify({ event: "tex_signal_unsent", signal: signal.signal, attempts: attempt }));
    }
    return null;
  },
});

/** Rows each retired table loses per run. */
const RETIRED_BATCH = 500;
const RETIRED_TABLES = ["texDreams", "texHeartbeats", "texHousekeeping"] as const;

/**
 * Hourly (`crons.ts`): empty `texDreams`, `texHeartbeats` and `texHousekeeping`,
 * which nothing reads since Tex keeps its own job schedule. Answers how many
 * rows went; once it answers 0 everywhere, the definitions can be removed.
 */
export const emptyRetiredJobTables = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    let removed = 0;
    for (const table of RETIRED_TABLES) {
      for (const row of await ctx.db.query(table).take(RETIRED_BATCH)) {
        await ctx.db.delete(row._id);
        removed += 1;
      }
    }
    return removed;
  },
});
