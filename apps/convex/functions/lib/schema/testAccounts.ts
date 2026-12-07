import { defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * Accounts marked as test users (Dev, 2026-12-07: "just mark them as test users or something and get them out of my
 * dashboards, and out of my emails"). A mark hides the account from the staff console's People list by default, from
 * its Growth and Usage figures, from the usage sheets (Active humans, sign-ups) and from the staff sign-up alert mail.
 * Nothing else changes: the account signs in, texts and keeps its data. Deleted with the account.
 *
 * `why`: `fictional_phone`, made with a 555-01XX number no real person holds (`lib/testAccounts.ts`). The only reason
 * so far.
 */
export const testAccountTables = {
  testAccounts: defineTable({
    userId: v.id("users"),
    why: v.literal("fictional_phone"),
    markedAt: v.number(),
  }).index("by_user", ["userId"]),
};
