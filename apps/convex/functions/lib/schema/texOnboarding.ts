import { defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * Tex onboarding events (`functions/texOnboarding.ts`, `docs/decisions/data-and-metrics/onboarding-funnel.md`): one row
 * per setup step's outcome, connect attempt moment, or change in a fact Tex reports. Codes and numbers only, from the
 * closed lists in `lib/texOnboarding.ts`: never a word the person wrote. Read as counts (the Lab's onboarding map) and,
 * through the usage source, as rows keyed by the person MAC (`@supa` `data/usage/onboarding.csv`). Deleted with the
 * account (`lib/account/personalRows.ts`).
 */
export const texOnboardingTables = {
  texOnboardingEvents: defineTable({
    userId: v.id("users"),
    kind: v.union(v.literal("step"), v.literal("connect"), v.literal("fact")),
    /** A step, a connect product or a fact, from `lib/texOnboarding.ts`. */
    name: v.string(),
    /** A step's or connect's outcome; absent on a fact. */
    outcome: v.optional(v.string()),
    /** A failed connect's cause code. */
    cause: v.optional(v.string()),
    /** A fact's value from this moment on. */
    value: v.optional(v.number()),
    at: v.number(),
  })
    .index("by_user_kind_name", ["userId", "kind", "name"])
    .index("by_at", ["at"]),
};
