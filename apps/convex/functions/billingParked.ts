/** The daily sweep of parked Stripe events no checkout adopted (`lib/billing/parked.ts`). */

import { v } from "convex/values";
import { internalMutation } from "./lib/rowWatch/mutations";
import { sweepParked } from "./lib/billing/parked";

export const sweepParkedStripeEvents = internalMutation({
  args: {},
  returns: v.object({ deleted: v.number(), moreRemaining: v.boolean() }),
  handler: async (ctx) => await sweepParked(ctx),
});
