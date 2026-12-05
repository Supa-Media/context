/**
 * Tex's dream now, asked for by the person's own agent (`lib/dreamNow.ts`).
 * Registrations only. When dreams run is Tex's own schedule's; Context keeps
 * who may ask, how often, and the audit.
 */

import { v } from "convex/values";
import { internalMutation } from "./lib/rowWatch/mutations";
import { recordDreamAskedHandler, requestDreamNowHandler } from "./lib/dreamNow";

/** May the person's own agent have a dream now? Changes nothing; the route tells Tex (`gatewayRoutes/dreams.ts`). */
export const requestDreamNow = internalMutation({
  args: { hashedAccessToken: v.string(), expectedWorkspaceId: v.string() },
  returns: v.union(
    v.null(),
    v.object({ status: v.literal("running") }),
    v.object({ status: v.literal("recent"), retryAt: v.number() }),
    v.object({ status: v.literal("not_included") }),
    v.object({ status: v.literal("daily_limit") }),
    v.object({ status: v.literal("unavailable") }),
    v.object({ status: v.literal("not_texting") }),
    v.object({ status: v.literal("started") }),
    v.object({
      status: v.literal("allowed"),
      userId: v.id("users"),
      workspaceId: v.id("workspaces"),
      clientId: v.string(),
      timeZone: v.string(),
    }),
  ),
  handler: requestDreamNowHandler,
});

/** Tex started it: the six-hour window starts, and the ask is audited. */
export const recordDreamAsked = internalMutation({
  args: { userId: v.id("users"), workspaceId: v.id("workspaces"), clientId: v.string() },
  returns: v.null(),
  handler: recordDreamAskedHandler,
});
