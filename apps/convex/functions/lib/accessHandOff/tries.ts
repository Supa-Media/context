/**
 * When a queued take-away (`functions/accessTakeAway.ts`) is tried, and tried again.
 *
 * A try is an action, which Convex runs at most once: it can throw, or never run at all. So every try is booked
 * together with a look back at it (`retried`), in the transaction that queues it. A scheduled mutation always runs, and
 * it does nothing when the entry has finished or moved on. No entry is ever left with nothing booked for it before
 * `MAX_ATTEMPTS`.
 */

import { internal } from "../../../_generated/api";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";

/** Tries before it stops and says so in the logs: about a day with the backoff below. */
export const MAX_ATTEMPTS = 12;

export const backoffMs = (attempt: number) => Math.min(30_000 * 2 ** attempt, 6 * 60 * 60 * 1000);

/**
 * How long after a try starts it is taken as lost. A removal is one call on one object and safe to overlap, and someone
 * is looking at its row; a chat's connections last fifteen minutes, and somebody who left still opens its home. The other kinds may put rows, so theirs is past the ten minutes an action can run.
 */
export const lostAfterMs = (kind: Doc<"accessTakeAways">["kind"]) => (kind === "connection" || kind === "chat" || kind === "home" || kind === "bound" ? 2 : 15) * 60 * 1000;

/** Book the entry's try for `attempt`, `wait` from now, and the look back at it. */
export async function bookTry(ctx: MutationCtx, id: Id<"accessTakeAways">, kind: Doc<"accessTakeAways">["kind"], attempt = 0, wait = 0): Promise<void> {
  await ctx.scheduler.runAfter(wait, internal.functions.accessTakeAway.run, { id, attempt });
  await ctx.scheduler.runAfter(wait + lostAfterMs(kind), internal.functions.accessTakeAway.retried, { id, attempt });
}
