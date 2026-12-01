/**
 * Subscription events that arrived before the checkout that names their
 * subscription.
 *
 * A plan learns its subscription id from the checkout event, and every later
 * event is matched by that id (`resolvePlan`). Stripe does not order its
 * deliveries, so an `updated` or `deleted` can arrive first. Answering it
 * "no context" with a 200 used to drop it for good: Stripe does not resend a
 * delivery it was told succeeded, and a cancellation lost that way left a plan
 * on Premium with nothing left to turn it off (state-machine audit,
 * 2026-12-01). So the event is kept here, keyed by the subscription id, and
 * replayed through the same rules the moment a checkout adopts that id.
 *
 * Nothing here selects a plan: a parked event is applied only once a checkout
 * that came home through our own `billingSessions` row has named its
 * subscription. Events for subscriptions that are never adopted (another
 * product on the same Stripe account, a subscription since replaced) are
 * swept after `PARKED_RETENTION_MS`.
 */

import { v, type Infer } from "convex/values";
import type { MutationCtx } from "../../../_generated/server";

/** What `http.ts` hands to `applyStripeEvent`, and what a parked row keeps. */
export const stripeEventFields = {
  id: v.string(),
  type: v.string(),
  createdSeconds: v.number(),
  customerId: v.optional(v.string()),
  subscriptionId: v.optional(v.string()),
  checkoutRef: v.optional(v.string()),
  rawStatus: v.optional(v.string()),
  sessionStatus: v.optional(v.string()),
  paymentStatus: v.optional(v.string()),
  currentPeriodEndSeconds: v.optional(v.number()),
  cancelAtPeriodEnd: v.optional(v.boolean()),
};
const stripeEvent = v.object(stripeEventFields);
export type StripeEvent = Infer<typeof stripeEvent>;

/** Long enough for any checkout Stripe still lets somebody pay; a Checkout Session lives a day. */
export const PARKED_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const SWEEP_BATCH = 200;

export async function park(ctx: MutationCtx, subscriptionId: string, event: StripeEvent): Promise<void> {
  const already = await ctx.db
    .query("stripeParkedEvents")
    .withIndex("by_subscription", (q) => q.eq("subscriptionId", subscriptionId))
    .collect();
  if (already.some((row) => row.event.id === event.id)) return;
  await ctx.db.insert("stripeParkedEvents", { subscriptionId, event, parkedAt: Date.now() });
}

/** Every event parked for `subscriptionId`, oldest first, removed as it is handed back. */
export async function takeParked(ctx: MutationCtx, subscriptionId: string): Promise<StripeEvent[]> {
  const rows = await ctx.db
    .query("stripeParkedEvents")
    .withIndex("by_subscription", (q) => q.eq("subscriptionId", subscriptionId))
    .collect();
  for (const row of rows) await ctx.db.delete(row._id);
  return rows.map((row) => row.event).sort((a, b) => a.createdSeconds - b.createdSeconds);
}

export async function sweepParked(ctx: MutationCtx): Promise<{ deleted: number; moreRemaining: boolean }> {
  const stale = await ctx.db
    .query("stripeParkedEvents")
    .withIndex("by_parkedAt", (q) => q.lt("parkedAt", Date.now() - PARKED_RETENTION_MS))
    .take(SWEEP_BATCH);
  for (const row of stale) await ctx.db.delete(row._id);
  return { deleted: stale.length, moreRemaining: stale.length === SWEEP_BATCH };
}
