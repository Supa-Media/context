/**
 * Context's side of Tex's check-in (`lib/texCheckIn.ts`): sending Tex its
 * signals. Registrations only.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import { mailArrivedValidator } from "./lib/texMailArrived";
import { MAX_SIGNAL_TRIES, SIGNAL_RETRY_MS, postTexSignal } from "./lib/texCheckIn";

const urgency = v.union(v.literal("emergency"), v.literal("asked"), v.literal("fyi"));

export const texSignal = v.union(
  v.object({ signal: v.literal("gmailConnected"), userId: v.string(), at: v.number() }),
  v.object({ signal: v.literal("mail"), userId: v.string(), timeZone: v.string() }),
  v.object({ signal: v.literal("attention"), userId: v.string(), urgency, timeZone: v.string() }),
  v.object({ signal: v.literal("forget"), userId: v.string() }),
  v.object({ signal: v.literal("dream"), userId: v.string(), timeZone: v.string() }),
  v.object({ signal: v.literal("invite"), userId: v.string(), timeZone: v.string(), invitationId: v.optional(v.string()) }),
  v.object({ signal: v.literal("mailArrived"), userId: v.string(), timeZone: v.string(), mail: mailArrivedValidator }),
);

/** One signal to Tex's Worker; tried again a minute later, a few times, when it was not taken. Logs codes only. */
export const sendSignal = internalAction({
  args: { signal: texSignal, attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, { signal, attempt }) => {
    const answer = await postTexSignal(signal);
    // The signup phone can still be registering. Redeliver the same event briefly, never a new timestamp.
    if (signal.signal === "gmailConnected" && answer?.status === "ignored" && attempt < MAX_SIGNAL_TRIES) {
      await ctx.scheduler.runAfter(attempt * 1500, internal.functions.texCheckIns.sendSignal, { signal, attempt: attempt + 1 });
    }
    if (answer !== null) return null;
    if (attempt < MAX_SIGNAL_TRIES) {
      await ctx.scheduler.runAfter(SIGNAL_RETRY_MS, internal.functions.texCheckIns.sendSignal, { signal, attempt: attempt + 1 });
    } else {
      console.warn(JSON.stringify({ event: "tex_signal_unsent", signal: signal.signal, attempts: attempt }));
    }
    return null;
  },
});

