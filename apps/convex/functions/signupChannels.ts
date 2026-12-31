/**
 * Each account's sign-up channel (Dev2, 2026-11-28), for `@supa`
 * `data/usage/sign-ups.csv` (`usagePeople.exportRows`, then the gateway's
 * `runUsage.js`). One row per account in `signupChannels`, written once (only the
 * person's own answer to `heard` can change it later):
 *
 * - when the account is made (`auth.ts` `onUserCreated`, `newPhoneAccount`),
 *   from what the server knows itself (an invitation, a referral, a guest
 *   pass, an account set up by texting Tex) and the first touch the waitlist
 *   row kept;
 * - else within `FROM_APP_WINDOW_MS` of it, from the first touch the signed-in
 *   page sends (`fromApp`).
 *
 * Beside the channel, the first touch's `ref` token (`refTokenOf`), from the
 * same touch the channel was read from: the waitlist row's, so a person who
 * joined from a tagged link and later set up by texting Tex keeps it, else the
 * page's. A row written before the page's touch arrived (an invitation known
 * at creation) is given the token once, inside the same window.
 *
 * An account set up by texting Tex may have no touch at all. Where its first
 * text said where the person found Tex (`TEXTED_SOURCES`, SUPA-326), that
 * source is the `ref`, unless the waitlist row's touch has one. It never
 * picks the channel, which stays `tex`.
 *
 * Nothing is written for an account older than that window, so the accounts
 * made before this shipped stay `unknown`: no channel is invented or
 * backfilled. The classifier is `signupChannelOf` in `@context/shared`.
 */

import { v } from "convex/values";
import { isSignupSite, normalizeEmail, refTokenOf, signupChannelOf, storedTouchOf, TEXTED_SOURCES, type FirstTouch, type InvitedAs, type SignupFacts, type SignupSite, type TextedSource } from "@context/shared";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { query } from "../_generated/server";
import { internalMutation, mutation } from "./lib/rowWatch/mutations";
import { getAuthUserId } from "./lib/signedIn";
import { hasLiveInvite } from "./lib/referrals";
import { firstTouchValidator } from "./lib/waitlistCampaign";

export const textedSourceValidator = v.union(...TEXTED_SOURCES.map((source) => v.literal(source)));

/** How long after an account is made its page may still say where it came from. */
export const FROM_APP_WINDOW_MS = 60 * 60 * 1000;

const INVITATIONS_READ = 50;

/**
 * The switch that splits `invite` into `invitation`, `referral` and `guest_pass` (SUPA-121): `on` in staging, set by
 * the deploy workflows. Anything else, or unset, keeps every invited account `invite`, as before.
 */
export const SIGNUP_CHANNEL_SPLIT_ENV = "SIGNUP_CHANNEL_SPLIT";

export function signupChannelSplitOn(env: Record<string, string | undefined> = process.env): boolean {
  return (env[SIGNUP_CHANNEL_SPLIT_ENV] ?? "").trim().toLowerCase() === "on";
}

/**
 * Which invitation was waiting for this account's address or phone: a workspace invitation (`invitation`), else a
 * friend's referral (`referral`), else none.
 */
async function wasInvited(ctx: MutationCtx, user: { email?: string; phone?: string }, now: number): Promise<InvitedAs | null> {
  const invitees: { kind: "email" | "phone"; value: string }[] = [];
  const email = typeof user.email === "string" ? normalizeEmail(user.email) : "";
  if (email.length > 0) invitees.push({ kind: "email", value: email });
  if (typeof user.phone === "string" && user.phone.length > 0) invitees.push({ kind: "phone", value: user.phone });
  for (const { kind, value } of invitees) {
    const invitations = await ctx.db
      .query("workspaceInvitations")
      .withIndex("by_invitee", (q) => q.eq("inviteeKind", kind).eq("invitee", value))
      .take(INVITATIONS_READ);
    // Accepted counts too: a link in invitation mail may be accepted in the same sign-in that made the account.
    if (invitations.some((row) => (row.status === "pending" && row.expiresAt > now) || row.status === "accepted")) return "invitation";
  }
  return email.length > 0 && (await hasLiveInvite(ctx.db, email, now)) ? "referral" : null;
}

/** The first touch and site the waitlist row this account came from kept, if one did. */
async function waitlistOrigin(ctx: MutationCtx, user: { email?: string; phone?: string }): Promise<{ touch?: FirstTouch; site?: SignupSite }> {
  const email = typeof user.email === "string" ? normalizeEmail(user.email) : "";
  let row =
    email.length > 0
      ? await ctx.db.query("waitlist").withIndex("by_email", (q) => q.eq("email", email)).unique()
      : null;
  if (row === null && typeof user.phone === "string" && user.phone.length > 0) {
    row = await ctx.db.query("waitlist").withIndex("by_phone", (q) => q.eq("phone", user.phone)).first();
  }
  return {
    ...(row?.touch === undefined ? {} : { touch: row.touch as FirstTouch }),
    ...(row?.site === undefined ? {} : { site: row.site as SignupSite }),
  };
}

/** How long an admitted phone's pending web touch and site are kept on its waitlist row (`phoneSignIn.start`). */
export const PENDING_PHONE_ORIGIN_TTL_MS = 24 * 60 * 60 * 1000;

/** Clear the pending admitted-phone fields on one waitlist row, leaving the row's join touch and site alone. */
async function clearPendingFields(ctx: MutationCtx, rowId: Id<"waitlist">): Promise<void> {
  await ctx.db.patch(rowId, { pendingTouch: undefined, pendingSite: undefined, pendingAt: undefined });
}

/**
 * The pending web touch and site from `phoneSignIn.start` for an admitted phone, if one is waiting on its
 * existing admitted waitlist row (`by_phone`). Expired ones are ignored and cleared here; they are also
 * deleted by the scheduled `clearPendingPhoneOrigin` 24 hours after they were written.
 */
async function pendingPhoneOrigin(
  ctx: MutationCtx,
  user: { phone?: string },
  now: number,
): Promise<{ touch?: FirstTouch; site?: SignupSite; rowId?: Id<"waitlist"> }> {
  if (typeof user.phone !== "string" || user.phone.length === 0) return {};
  const row = await ctx.db
    .query("waitlist")
    .withIndex("by_phone", (q) => q.eq("phone", user.phone!))
    .first();
  if (row === null || row.status !== "admitted") return {};
  const hasPending = row.pendingAt !== undefined || row.pendingTouch !== undefined || row.pendingSite !== undefined;
  if (!hasPending) return {};
  if (row.pendingAt === undefined || row.pendingAt + PENDING_PHONE_ORIGIN_TTL_MS <= now) {
    await clearPendingFields(ctx, row._id);
    return {};
  }
  return {
    ...(row.pendingTouch === undefined ? {} : { touch: row.pendingTouch as FirstTouch }),
    ...(row.pendingSite === undefined ? {} : { site: row.pendingSite as SignupSite }),
    rowId: row._id,
  };
}


/**
 * Write the account's channel unless it has one. `touch` is the page's; the
 * waitlist row's touch is used when the page sent none. Nothing is written
 * when nothing is known.
 */
export async function recordSignupChannel(
  ctx: MutationCtx,
  userId: Id<"users">,
  { touch, site, via, source, invited, invitedAs }: { touch?: FirstTouch; site?: SignupSite; via?: SignupFacts["via"]; source?: TextedSource; invited?: boolean; invitedAs?: InvitedAs } = {},
): Promise<void> {
  const held = await ctx.db
    .query("signupChannels")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
  const user = await ctx.db.get(userId);
  if (user === null) return;
  const now = Date.now();
  const waitlist = await waitlistOrigin(ctx, user);
  const pending = await pendingPhoneOrigin(ctx, user, now);
  const first = waitlist.touch ?? pending.touch ?? touch;
  const chosenSite = waitlist.site ?? pending.site ?? site;
  // Clean the touch for storage: ref only as a token, source and medium as bounded labels (`storedTouchOf`).
  const cleanedTouch = first === undefined ? undefined : storedTouchOf(first);
  const storedTouch = cleanedTouch !== undefined && Object.keys(cleanedTouch).length > 0 ? cleanedTouch : undefined;
  const ref = refTokenOf(first?.ref) ?? source;
  // The pending fields belong only to account creation: clear them whether the channel row is new or held.
  if (pending.rowId !== undefined) await clearPendingFields(ctx, pending.rowId);
  if (held !== null && held.ref !== undefined && (held.touch !== undefined || storedTouch === undefined) && (held.site !== undefined || chosenSite === undefined)) return;
  if (held !== null) {
    // The channel is written once; a token, touch or site it was written without is added, once.
    const patch: { ref?: string; touch?: FirstTouch; site?: SignupSite } = {};
    if (held.ref === undefined && ref !== undefined) patch.ref = ref;
    if (held.touch === undefined && storedTouch !== undefined) patch.touch = storedTouch;
    if (held.site === undefined && chosenSite !== undefined) patch.site = chosenSite;
    if (Object.keys(patch).length > 0) await ctx.db.patch(held._id, patch);
    return;
  }
  // The caller's word (a guest pass) wins; else what was waiting for the address.
  const found = invitedAs ?? (await wasInvited(ctx, user, now));
  const split = signupChannelSplitOn();
  const facts: SignupFacts = {
    invited: invited === true || found !== null,
    ...(found === null ? {} : { invitedAs: found }),
    ...(split ? { split } : {}),
    ...(via === undefined ? {} : { via }),
  };
  const channel = signupChannelOf(first, facts);
  if (channel === null) return;
  await ctx.db.insert("signupChannels", {
    userId,
    channel,
    at: now,
    ...(ref === undefined ? {} : { ref }),
    ...(chosenSite === undefined ? {} : { site: chosenSite }),
    ...(storedTouch === undefined ? {} : { touch: storedTouch }),
  });
}

/**
 * The signed-in page's first touch, sent once after sign-in. Counts only for an
 * account made in the last hour that has no channel yet; anything else is a
 * no-op, so an old account can never be given one.
 */
export const fromApp = mutation({
  args: { touch: firstTouchValidator, site: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { touch, site }) => {
    const userId = (await getAuthUserId(ctx)) as Id<"users"> | null;
    if (userId === null) return null;
    const user = await ctx.db.get(userId);
    if (user === null || Date.now() - user._creationTime > FROM_APP_WINDOW_MS) return null;
    const cleanSite = isSignupSite(site) ? site : undefined;
    await recordSignupChannel(ctx, userId, { touch, ...(cleanSite === undefined ? {} : { site: cleanSite }) });
    return null;
  },
});

const viaValidator = v.optional(v.union(v.literal("tex"), v.literal("agent")));
const invitedAsValidator = v.optional(v.union(v.literal("invitation"), v.literal("referral"), v.literal("guest_pass")));

/** The channel the server can give an account the moment it is made. Scheduled, so nothing in it fails a sign-in. */
export const atCreation = internalMutation({
  args: { userId: v.id("users"), via: viaValidator, source: v.optional(textedSourceValidator), site: v.optional(v.string()), invited: v.optional(v.boolean()), invitedAs: invitedAsValidator },
  returns: v.null(),
  handler: async (ctx, { userId, via, source, site, invited, invitedAs }) => {
    const cleanSite = isSignupSite(site) ? site : undefined;
    await recordSignupChannel(ctx, userId, {
      ...(via === undefined ? {} : { via }),
      ...(source === undefined ? {} : { source }),
      ...(cleanSite === undefined ? {} : { site: cleanSite }),
      ...(invited === undefined ? {} : { invited }),
      ...(invitedAs === undefined ? {} : { invitedAs }),
    });
    return null;
  },
});

/** Schedule `atCreation` from the mutation that made the account. */
export async function scheduleSignupChannel(
  ctx: MutationCtx,
  userId: Id<"users">,
  facts: { via?: "tex" | "agent"; source?: TextedSource; site?: SignupSite; invited?: boolean; invitedAs?: InvitedAs } = {},
): Promise<void> {
  await ctx.scheduler.runAfter(0, internal.functions.signupChannels.atCreation, { userId, ...facts });
}

/**
 * "How did you hear about us?" (Dev2, 2026-11-28, boards c1 and c2 in project
 * files `signup-channel-chip/`): the field above Continue on the username page,
 * and the channel each names. Asked only when nothing said where the person
 * came from, so it only ever replaces `direct` (or no channel yet), or
 * the person's own earlier answer (Dev2, 2026-12-30).
 * "A friend" stays `invite` with the split on too: the person's own word can't
 * say which door it was.
 */
export const HEARD_ANSWERS = { search: "search", ai: "ai", x: "social", friend: "invite", other: "other" } as const;
export type HeardAnswer = keyof typeof HEARD_ANSWERS;

/** How long after sign-up the question may be answered: the first run happens right after. */
export const HEARD_WINDOW_MS = 24 * 60 * 60 * 1000;

const answerValidator = v.union(v.literal("search"), v.literal("ai"), v.literal("x"), v.literal("friend"), v.literal("other"));

type Ask = { ask: false } | { ask: true; answered?: HeardAnswer };

/** Whether to ask, and the answer already given. */
export const heardAsk = query({
  args: {},
  returns: v.union(v.object({ ask: v.literal(false) }), v.object({ ask: v.literal(true), answered: v.optional(answerValidator) })),
  handler: async (ctx): Promise<Ask> => {
    const userId = (await getAuthUserId(ctx)) as Id<"users"> | null;
    if (userId === null) return { ask: false };
    const user = await ctx.db.get(userId);
    if (user === null || Date.now() - user._creationTime > HEARD_WINDOW_MS) return { ask: false };
    const row = await ctx.db.query("signupChannels").withIndex("by_user", (q) => q.eq("userId", userId)).first();
    if (row === null) return { ask: true };
    if (row.heard === true) {
      const answered = (Object.keys(HEARD_ANSWERS) as HeardAnswer[]).find((key) => HEARD_ANSWERS[key] === row.channel);
      return answered === undefined ? { ask: true } : { ask: true, answered };
    }
    return row.channel === "direct" ? { ask: true } : { ask: false };
  },
});

/**
 * The person's answer. Becomes the channel only where nothing better is known:
 * no channel yet (after the server has tried the waitlist row and invitations)
 * or `direct`. A channel a referrer, a link or an invitation named is never
 * replaced. Their own answer is theirs to change for as long as the question
 * is asked, and `null` takes it back: the channel is `direct` again.
 */
export const heard = mutation({
  args: { answer: v.union(answerValidator, v.null()) },
  returns: v.boolean(),
  handler: async (ctx, { answer }) => {
    const userId = (await getAuthUserId(ctx)) as Id<"users"> | null;
    if (userId === null) return false;
    const user = await ctx.db.get(userId);
    if (user === null || Date.now() - user._creationTime > HEARD_WINDOW_MS) return false;
    // What the server knows on its own comes first: the waitlist row's touch, an invitation.
    await recordSignupChannel(ctx, userId);
    const row = await ctx.db.query("signupChannels").withIndex("by_user", (q) => q.eq("userId", userId)).first();
    if (answer === null) {
      if (row?.heard === true) await ctx.db.patch(row._id, { channel: "direct", heard: undefined });
      return row === null || row.heard === true || row.channel === "direct";
    }
    const channel = HEARD_ANSWERS[answer];
    if (row === null) {
      await ctx.db.insert("signupChannels", { userId, channel, at: Date.now(), heard: true });
      return true;
    }
    if (row.heard !== true && row.channel !== "direct") return false;
    await ctx.db.patch(row._id, { channel, heard: true });
    return true;
  },
});
