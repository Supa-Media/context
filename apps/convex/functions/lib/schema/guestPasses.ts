import { defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * Opening a note by phone, for the people in a Tex group chat who have no account (`functions/guestPass.ts`,
 * decided by the owner, 2026-10-27, and changed 2026-10-31 so a code makes an account).
 *
 * No phone number is kept. A number is kept only as a keyed hash (`lib/guestPhones.ts`), and the key
 * lives in the deployment's environment, so the hashes can't be walked back to numbers from these rows alone.
 */
export const guestPassTables = {
  /**
   * Who is in each chat answered from its home, as hashes: rewritten from the participants every time the chat is
   * tagged. A number here may be texted a code that makes an account named on the home.
   */
  chatGuestPhones: defineTable({
    chatId: v.id("textGroups"),
    workspaceId: v.id("workspaces"),
    phoneHash: v.string(),
    seenAt: v.number(),
  })
    .index("by_phone_hash", ["phoneHash"])
    .index("by_chat", ["chatId"]),
};
