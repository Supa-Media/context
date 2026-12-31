/**
 * How Tex talks (`lib/texInstructions.ts`, Dev2, 2026-11-01): a person's own
 * instructions and progress updates, set in the app or by texting, and a group
 * chat's, set by any member there. A group uses only its own; nobody's personal
 * instructions reach a shared chat.
 *
 * The app's two functions name no user: the caller is the only key, as
 * `appearance.ts`. By text they change through Tex's own commands (`texCommands.ts`).
 */

import { v } from "convex/values";
import { getAuthUserId, requireAuthId } from "./lib/signedIn";
import type { Id } from "../_generated/dataModel";
import { query } from "../_generated/server";
import { mutation } from "./lib/rowWatch/mutations";
import { instructionsChangeValidator, QUICK_PICKS, texUpdatesValidator } from "./lib/texInstructions";
import { personRow, setPersonSettings, settingsOf, textSettingsValidator } from "./lib/texChatRules";

/** A change refused, by why: a pick nobody made, too long, or nothing to undo. */
const savedValidator = v.union(textSettingsValidator, v.object({ refused: v.union(v.literal("bad_request"), v.literal("too_long"), v.literal("nothing_to_undo")) }));
const askValidator = { change: v.optional(instructionsChangeValidator), updates: v.optional(texUpdatesValidator) };

/** The caller's own settings and the quick picks to offer, or null signed out. */
export const myTexStyle = query({
  args: {},
  returns: v.union(v.object({ instructions: v.optional(v.string()), updates: v.optional(texUpdatesValidator), picks: v.array(v.object({ id: v.string(), label: v.string() })) }), v.null()),
  handler: async (ctx) => {
    const userId = (await getAuthUserId(ctx)) as Id<"users"> | null;
    if (userId === null) return null;
    return { ...settingsOf((await personRow(ctx, userId)) ?? {}), picks: QUICK_PICKS.map(({ id, label }) => ({ id, label })) };
  },
});

/** Change the caller's own instructions or progress updates. A change off its rules is refused whole. */
export const setMyTexStyle = mutation({
  args: askValidator,
  returns: savedValidator,
  handler: async (ctx, args) => {
    const userId = (await requireAuthId(ctx)) as Id<"users">;
    return await setPersonSettings(ctx, userId, args);
  },
});

