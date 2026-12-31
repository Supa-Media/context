/**
 * How Tex talks (`lib/texInstructions.ts`, Dev2, 2026-11-01): a person's own
 * instructions and progress updates, set in the app or by texting, and a group
 * chat's, set by any member there. A group uses only its own; nobody's personal
 * instructions reach a shared chat.
 *
 * The app's two functions name no user: the caller is the only key, as
 * `appearance.ts`. By text they change through Tex's own commands (`texCommands.ts`).
 */

import { accountForPhone } from "./lib/identities";
import { v } from "convex/values";
import { getAuthUserId, requireAuthId } from "./lib/signedIn";
import type { Id } from "../_generated/dataModel";
import { internalQuery, query, type QueryCtx } from "../_generated/server";
import { mutation } from "./lib/rowWatch/mutations";
import { instructionsChangeValidator, QUICK_PICKS, texUpdatesValidator } from "./lib/texInstructions";
import { personRow, setPersonSettings, settingsOf } from "./lib/texChatRules";
import { isPhoneNumber } from "./textLinks";

const settingsValidator = v.object({ instructions: v.optional(v.string()), updates: v.optional(texUpdatesValidator) });
/** A change refused, by why: a pick nobody made, too long, or nothing to undo. */
const savedValidator = v.union(settingsValidator, v.object({ refused: v.union(v.literal("bad_request"), v.literal("too_long"), v.literal("nothing_to_undo")) }));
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

/** The account a number answers for: one lookup, a texted link or a confirmed sign-in (`lib/identities.ts`). */
async function linkedUser(ctx: QueryCtx, phone: string): Promise<Id<"users"> | null> {
  return isPhoneNumber(phone) ? await accountForPhone(ctx, phone) : null;
}

/** The settings a 1:1 texted turn uses: the linked person's own, `{}` when unset or unlinked. */
export const textsStyle = internalQuery({
  args: { phone: v.string() },
  returns: settingsValidator,
  handler: async (ctx, args) => await settingsForUser(ctx, await linkedUser(ctx, args.phone)),
});

/** The same settings for an in-app chat, by user id (`appChat.ts`): `{}` for a malformed id, as for an unlinked phone. */
export const textsStyleOfUser = internalQuery({
  args: { userId: v.string() },
  returns: settingsValidator,
  handler: async (ctx, args) => await settingsForUser(ctx, ctx.db.normalizeId("users", args.userId)),
});

async function settingsForUser(ctx: QueryCtx, userId: Id<"users"> | null) {
  return userId === null ? {} : settingsOf((await personRow(ctx, userId)) ?? {});
}

