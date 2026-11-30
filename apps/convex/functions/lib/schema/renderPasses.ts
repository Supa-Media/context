import { defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * One-time passes that let the page-picture browser open the app as the person who asked
 * (`functions/renderPasses.ts`). Only the pass's hash is kept, so a read of this table signs nobody in. A row is
 * spent once, within `expiresAt`, and deleted when it is.
 */
export const renderPassTables = {
  renderPasses: defineTable({
    userId: v.id("users"),
    /** SHA-256 of the pass, hex. */
    passHash: v.string(),
    expiresAt: v.number(),
  })
    .index("by_pass", ["passHash"])
    .index("by_expiresAt", ["expiresAt"]),
};
