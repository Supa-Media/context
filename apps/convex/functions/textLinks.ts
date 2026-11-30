import { keepEarlierToken } from "./lib/controlPlane/earlierTokens";
import { getAuthUserId } from "./lib/signedIn";
import { phoneSignInPaused, requireProofForPhone } from "./lib/emailProof";
import { ConvexError, v } from "convex/values";
import { action, internalQuery, query, type MutationCtx, type QueryCtx } from "../_generated/server";
import { internalMutation, mutation } from "./lib/rowWatch/mutations";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { recordAudit } from "./lib/audit";
import {
  SCOPE_PRIVATE,
  SCOPE_READ,
  SCOPE_WRITE,
  clampScopes,
  hasOperationScope,
} from "./lib/consentScopes";
import { hashToken } from "./lib/crypto";
import { consumeRateLimit } from "./lib/rateLimit";
import { getMembership } from "./lib/workspaceAuth";
import { accountTimeZone } from "./lib/routines/access";
import { effectiveTimeZone } from "./lib/routines/model";
import { armDream } from "./lib/dreams/model";
import { armHeartbeat } from "./lib/heartbeats/model";
import { armHousekeeping } from "./lib/housekeeping/model";
import { acceptPhoneInvitations } from "./lib/invitations/join";
import { refreshTexting } from "./lib/textingRefresh";
import { hashOneTimeCode } from "./lib/oneTimeCodes";
import { texNumberHere } from "./lib/adminFns/texAllowlist";
import { clearTextingStopped, markTextingStopped, syncSignInNumber } from "./lib/numberList";
import { forgetGrantResolveCache } from "./lib/controlPlane/grantCacheRows";

/**
 * Linking a phone to an account, so the person can text the Context assistant.
 *
 * ## How a link is made, and why both halves are needed
 *
 * The sending number is the whole of a texter's identity (Tex's Worker only
 * answers iMessage, whose senders Apple authenticates). So a link proves two
 * things at once: the signed-in app asks for a code **for one number**, and the
 * link is made only when that code is texted **from that number**. Holding the
 * account alone, or the phone alone, links nothing.
 *
 * ## What a texted question can reach
 *
 * Exactly what any other connection of that person's reaches: the grant is
 * minted on their personal workspace, which is what an unaddressed question
 * answers from, and the gateway resolves the rest of its reach from their live
 * memberships, as it does for every grant. Group chats never get here: a
 * group has its own grant on one shared workspace (`textGroups.ts`), so an
 * answer from this one only ever goes back to the person whose grant
 * produced it.
 */

/** E.164: a plus, a non-zero country digit, 7 to 15 digits in all. */
const E164 = /^\+[1-9]\d{6,14}$/;

/** No 0/O, 1/I/L: a code is read off a screen and typed on a phone. */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 8;
export const CODE_TTL_MS = 10 * 60 * 1000;
export const MAX_WRONG_TRIES = 5;

/** The client id texting grants are filed under, and what the person sees. */
export const TEXTS_CLIENT_ID = "context_texts";
export const TEXTS_CLIENT_NAME = "Tex";
/** What the client was called before it took Tex's name (owner, 2026-10-14). */
export const LEGACY_TEXTS_CLIENT_NAME = "Texts (iMessage)";

/**
 * A grant per text, short-lived. The Worker mints one for each message it
 * answers, so a grant only has to outlast one answer.
 */
export const TEXTS_GRANT_TTL_MS = 15 * 60 * 1000;
export const TEXTS_SCOPES = [SCOPE_READ, SCOPE_WRITE, SCOPE_PRIVATE];

/** How long a texted sign-in link stays open. */
export const INVITE_TTL_MS = 30 * 60 * 1000;
/** Links texted to one phone per hour. */
const INVITE_LIMIT = 10;
const INVITE_WINDOW_MS = 60 * 60 * 1000;
export const TEXTS_LINK_ROUTE = "/texts";

/** Codes one person may ask for per hour. */
const START_LIMIT = 10;
/** Link attempts per phone per hour, right or wrong. */
const LINK_ATTEMPT_LIMIT = 10;
const START_LINK_WINDOW_MS = 60 * 60 * 1000;
const LINK_ATTEMPT_WINDOW_MS = 60 * 60 * 1000;

export function isPhoneNumber(value: string): boolean {
  return E164.test(value);
}

function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  // 256 is not a multiple of 31, so this is very slightly biased toward the
  // first eight letters. Over 8 characters that costs well under a bit of
  // entropy, against a code that lives ten minutes and allows five tries.
  return Array.from(bytes, (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join("");
}

export async function personalWorkspaceOf(
  ctx: QueryCtx,
  userId: Id<"users">,
): Promise<Id<"workspaces"> | null> {
  const memberships = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(200);
  for (const membership of memberships) {
    if (membership.role !== "owner") continue;
    const workspace = await ctx.db.get(membership.workspaceId);
    if (workspace?.kind === "personal" && workspace.createdBy === userId) return workspace._id;
  }
  return null;
}

// ── The app's side ─────────────────────────────────────────────────────────

/**
 * Ask for a code to link `phone`. An action because hashing is Web Crypto; the
 * plaintext code goes back to the signed-in person and only its hash is kept.
 */
export const startPhoneLink = action({
  args: { phone: v.string() },
  returns: v.object({ code: v.string(), expiresAt: v.number() }),
  handler: async (ctx, args): Promise<{ code: string; expiresAt: number }> => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      throw new ConvexError({ code: "NOT_AUTHENTICATED", message: "Not authenticated" });
    }
    if (!isPhoneNumber(args.phone)) {
      throw new ConvexError({
        code: "INVALID_ARGUMENT",
        message: "Enter the number with its country code, like +15555550100.",
      });
    }
    const code = newCode();
    const expiresAt = Date.now() + CODE_TTL_MS;
    await ctx.runMutation(internal.functions.textLinks.storeLinkCode, {
      userId: userId as Id<"users">,
      phone: args.phone,
      hashedCode: await hashOneTimeCode("text-link", code),
      expiresAt,
    });
    return { code, expiresAt };
  },
});

export const storeLinkCode = internalMutation({
  args: {
    userId: v.id("users"),
    phone: v.string(),
    hashedCode: v.string(),
    expiresAt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await storeCode(ctx, args);
    return null;
  },
});

/**
 * Show a code for the phone a texted link was sent to. The person never types
 * their number: the link carries it, and only its hash names it here. The code
 * still has to be texted back from that phone (`consumeLinkCode`), so a link
 * that was forwarded or seen over a shoulder links nothing on its own.
 */
export const claimPhoneLinkInvite = action({
  args: { token: v.string() },
  // `line`: Tex's number, so the page opens Messages with the code typed; null without a dedicated line.
  returns: v.object({ code: v.string(), expiresAt: v.number(), phoneEnding: v.string(), line: v.union(v.string(), v.null()) }),
  handler: async (ctx, args): Promise<{ code: string; expiresAt: number; phoneEnding: string; line: string | null }> => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      throw new ConvexError({ code: "NOT_AUTHENTICATED", message: "Not authenticated" });
    }
    if (args.token.length === 0 || args.token.length > 128) throw deadInvite();
    const code = newCode();
    const expiresAt = Date.now() + CODE_TTL_MS;
    const phone: string = await ctx.runMutation(internal.functions.textLinks.storeInviteCode, {
      userId: userId as Id<"users">,
      hashedToken: await hashToken(args.token),
      hashedCode: await hashOneTimeCode("text-link", code),
      expiresAt,
    });
    const line = texNumberHere({ TEX_NUMBER: process.env.TEX_NUMBER, TEX_LINE_NUMBERS: process.env.TEX_LINE_NUMBERS });
    return { code, expiresAt, phoneEnding: phone.slice(-4), line };
  },
});

function deadInvite(): ConvexError<{ code: string; message: string }> {
  return new ConvexError({
    code: "INVITE_DEAD",
    message: "This link has expired. Text the same number again for a new one.",
  });
}

export const storeInviteCode = internalMutation({
  args: {
    userId: v.id("users"),
    hashedToken: v.string(),
    hashedCode: v.string(),
    expiresAt: v.number(),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    const invite = await ctx.db
      .query("phoneLinkInvites")
      .withIndex("by_hashed_token", (q) => q.eq("hashedToken", args.hashedToken))
      .unique();
    if (invite === null || invite.expiresAt <= Date.now()) throw deadInvite();
    // The link stays open until it expires, so reloading the page works; each
    // visit replaces the code it showed last.
    await storeCode(ctx, {
      userId: args.userId,
      phone: invite.phone,
      hashedCode: args.hashedCode,
      expiresAt: args.expiresAt,
    });
    return invite.phone;
  },
});

async function storeCode(
  ctx: MutationCtx,
  args: { userId: Id<"users">; phone: string; hashedCode: string; expiresAt: number },
): Promise<void> {
  // A linked phone signs in too, so a different one is a big change.
  await requireProofForPhone(ctx, args.userId, args.phone);
  await consumeRateLimit(ctx, {
    key: `texts.startLink:${args.userId}`,
    limit: START_LIMIT,
    windowMs: START_LINK_WINDOW_MS,
  });
  if ((await personalWorkspaceOf(ctx, args.userId)) === null) {
    throw new ConvexError({
      code: "NO_PERSONAL_WORKSPACE",
      message: "Texting answers from your personal workspace, and this account has none.",
    });
  }
  // One live code per person: asking again replaces the last one.
  const previous = await ctx.db
    .query("phoneLinkCodes")
    .withIndex("by_user", (q) => q.eq("userId", args.userId))
    .collect();
  for (const row of previous) await ctx.db.delete(row._id);
  await ctx.db.insert("phoneLinkCodes", { ...args, wrongTries: 0 });
}

/** The number this person has linked, if any. Only ever their own. */
export const myPhoneLink = query({
  args: {},
  returns: v.union(v.null(), v.object({ phone: v.string(), linkedAt: v.number() })),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const link = await ctx.db
      .query("phoneLinks")
      .withIndex("by_user", (q) => q.eq("userId", userId as Id<"users">))
      .first();
    return link === null ? null : { phone: link.phone, linkedAt: link.linkedAt };
  },
});

/** Stop answering texts from this person's phone, and end any live grant. */
export const unlinkPhone = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      throw new ConvexError({ code: "NOT_AUTHENTICATED", message: "Not authenticated" });
    }
    await removeLinksOf(ctx, userId as Id<"users">, "texts.phone.unlinked");
    return null;
  },
});

async function removeLinksOf(ctx: MutationCtx, userId: Id<"users">, action: string) {
  // Turning Tex off sticks: the sign-in number is not put back on the list (`lib/numberList.ts`) until they link again.
  if (action === "texts.phone.unlinked") await markTextingStopped(ctx, userId);
  const links = await ctx.db
    .query("phoneLinks")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const link of links) await ctx.db.delete(link._id);
  await refreshTexting(ctx, userId); // the person object revokes its texting tokens too (`lib/textingRefresh.ts`)

  const grants = await ctx.db
    .query("oauthGrants")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const grant of grants) {
    if (grant.clientId === TEXTS_CLIENT_ID && grant.status === "active") {
      await forgetGrantResolveCache(ctx, { grantId: grant._id, hashedAccessToken: grant.hashedAccessToken });
      await ctx.db.patch(grant._id, { status: "revoked" });
    }
  }

  if (links.length > 0) {
    const workspaceId = await personalWorkspaceOf(ctx, userId);
    if (workspaceId !== null) {
      await recordAudit(ctx, { workspaceId, actorUserId: userId, action, details: {} });
    }
  }
}

// ── The Worker's side (reached only through `/agent-texts/*`) ──────────────

/**
 * Open a sign-in link for a phone that texted without being linked. One live
 * link per phone: a new one replaces the last. Never throws, so the count holds.
 */
export const issueLinkInvite = internalMutation({
  args: { phone: v.string(), hashedToken: v.string() },
  returns: v.union(v.literal("issued"), v.literal("refused")),
  handler: async (ctx, args) => {
    if (!isPhoneNumber(args.phone)) return "refused";
    try {
      await consumeRateLimit(ctx, {
        key: `texts.invite:${args.phone}`,
        limit: INVITE_LIMIT,
        windowMs: INVITE_WINDOW_MS,
      });
    } catch {
      return "refused";
    }
    const previous = await ctx.db
      .query("phoneLinkInvites")
      .withIndex("by_phone", (q) => q.eq("phone", args.phone))
      .collect();
    for (const row of previous) await ctx.db.delete(row._id);
    await ctx.db.insert("phoneLinkInvites", {
      phone: args.phone,
      hashedToken: args.hashedToken,
      expiresAt: Date.now() + INVITE_TTL_MS,
    });
    return "issued";
  },
});

/**
 * Unlink whoever `phone` belongs to, because the phone asked. Holding the
 * phone is what linked it, so it is enough to unlink it too.
 */
export const unlinkByPhone = internalMutation({
  args: { phone: v.string() },
  returns: v.union(v.literal("unlinked"), v.literal("not_linked")),
  handler: async (ctx, args) => {
    if (!isPhoneNumber(args.phone)) return "not_linked";
    const links = await ctx.db
      .query("phoneLinks")
      .withIndex("by_phone", (q) => q.eq("phone", args.phone))
      .collect();
    for (const link of links) await removeLinksOf(ctx, link.userId, "texts.phone.unlinked");
    return links.length > 0 ? "unlinked" : "not_linked";
  },
});

/** Hourly: texted links and codes nobody used, with the numbers they name. */
export const purgeExpiredPhoneLinkInvites = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const expired = await ctx.db
      .query("phoneLinkInvites")
      .withIndex("by_expires", (q) => q.lte("expiresAt", Date.now()))
      .take(500);
    for (const row of expired) await ctx.db.delete(row._id);
    return null;
  },
});

/**
 * Link `phone` if `hashedCode` is the code shown for it. Never throws for a
 * wrong code: the attempt has to count, and a throw would roll the count back.
 */
export const consumeLinkCode = internalMutation({
  args: { phone: v.string(), hashedCode: v.string() },
  returns: v.union(
    v.object({ status: v.literal("linked"), handle: v.string() }),
    v.object({ status: v.literal("refused") }),
  ),
  handler: async (ctx, args) => {
    const refused = { status: "refused" as const };
    if (!isPhoneNumber(args.phone)) return refused;
    try {
      await consumeRateLimit(ctx, {
        key: `texts.link:${args.phone}`,
        limit: LINK_ATTEMPT_LIMIT,
        windowMs: LINK_ATTEMPT_WINDOW_MS,
      });
    } catch {
      return refused;
    }

    const codes = await ctx.db
      .query("phoneLinkCodes")
      .withIndex("by_phone", (q) => q.eq("phone", args.phone))
      .collect();
    const now = Date.now();
    const match = codes.find((row) => row.hashedCode === args.hashedCode && row.expiresAt > now);
    if (match === undefined) {
      for (const row of codes) {
        if (row.expiresAt <= now || row.wrongTries + 1 >= MAX_WRONG_TRIES) {
          await ctx.db.delete(row._id);
        } else {
          await ctx.db.patch(row._id, { wrongTries: row.wrongTries + 1 });
        }
      }
      return refused;
    }

    await ctx.db.delete(match._id);
    const personal = await personalWorkspaceOf(ctx, match.userId);
    const workspace = personal === null ? null : await ctx.db.get(personal);
    if (workspace === null) return refused;

    // A number belongs to one account. Linking it here moves it: whoever
    // texted the code holds the phone, which is the stronger claim.
    const existing = await ctx.db
      .query("phoneLinks")
      .withIndex("by_phone", (q) => q.eq("phone", args.phone))
      .collect();
    for (const link of existing) {
      if (link.userId !== match.userId) {
        await removeLinksOf(ctx, link.userId, "texts.phone.moved");
      } else {
        await ctx.db.delete(link._id);
      }
    }
    // A phone confirmed on another account is the same claim, recorded in the
    // other place it lives (`users.phone` with `phoneVerificationTime`), and it
    // has to move too: it is write-once, it has no unlink, and since phones
    // sign in (`phoneSignIn.phoneHolder`, which reads it *before* a link) a row
    // left behind would go on signing that account in for whoever holds the
    // number next. One phone, one account — the rule `phoneHeldByAnother`
    // states and this is the only path that can break.
    const confirmed = await ctx.db
      .query("users")
      .withIndex("by_phone", (q) => q.eq("phone", args.phone))
      .take(10);
    for (const user of confirmed) {
      if (user._id === match.userId || user.phoneVerificationTime === undefined) continue;
      await ctx.db.patch(user._id, { phone: undefined, phoneVerificationTime: undefined });
      await syncSignInNumber(ctx, user._id);
      const theirs = await personalWorkspaceOf(ctx, user._id);
      if (theirs !== null) {
        await recordAudit(ctx, {
          workspaceId: theirs,
          actorUserId: user._id,
          action: "texts.phone.moved",
          details: {},
        });
      }
    }
    // And an account has one number: a new one replaces the old.
    await removeLinksOf(ctx, match.userId, "texts.phone.replaced");
    await ctx.db.insert("phoneLinks", { userId: match.userId, phone: args.phone, linkedAt: now, via: "text" });
    await clearTextingStopped(ctx, match.userId);
    await refreshTexting(ctx, match.userId);
    // A workspace that invited this number from a Tex group chat is joined now: the code proved it.
    await acceptPhoneInvitations(ctx, match.userId, args.phone);

    await recordAudit(ctx, {
      workspaceId: workspace._id,
      actorUserId: match.userId,
      action: "texts.phone.linked",
      details: {},
    });
    // The handle goes back in the confirmation text, so whoever texted the
    // code sees whose Context the phone now answers from. Without it, someone
    // could make a code for *your* number on *their* account and talk you into
    // texting it, and your questions would quietly land in their notes.
    return { status: "linked" as const, handle: workspace.slug };
  },
});

/**
 * Mint a grant for whoever linked `phone`, on their personal workspace. The
 * token hashes come from the calling action; the plaintext never reaches here.
 */
export const applyTextsGrant = internalMutation({
  args: {
    phone: v.string(),
    hashedAccessToken: v.string(),
    hashedRefreshToken: v.string(),
    expiresAt: v.number(),
  },
  returns: v.union(v.literal("linked"), v.literal("unlinked")),
  handler: async (ctx, args) => await keepTextsGrant(ctx, args),
});

/**
 * The same grant for the in-app chat (`appChat.ts`): the person is named by user id, not phone, and nothing else
 * about the grant changes. An id that is not a user's (malformed, or none) is "unlinked", never a throw.
 */
export const applyAppTextsGrant = internalMutation({
  args: {
    userId: v.string(),
    hashedAccessToken: v.string(),
    hashedRefreshToken: v.string(),
    expiresAt: v.number(),
  },
  returns: v.union(v.literal("linked"), v.literal("unlinked")),
  handler: async (ctx, args) => {
    const userId = ctx.db.normalizeId("users", args.userId);
    if (userId === null) return "unlinked";
    return await keepTextsGrantForUser(ctx, userId, { ...args, via: "app" });
  },
});

/**
 * The texting grant for whoever linked `phone`, with this token's hash: re-checked (linked, not paused, a member who
 * may operate) on every text, then the dream, check-in and housekeeping re-armed and the audit row written. Also how a
 * session the person object opened is copied here (`textingObjects.ts` `keepOpened`), with `personalWorkspaceId`
 * naming whose object it was: any other person's phone is "unlinked".
 */
export async function keepTextsGrant(
  ctx: MutationCtx,
  args: { phone: string; hashedAccessToken: string; hashedRefreshToken: string; expiresAt: number; personalWorkspaceId?: Id<"workspaces"> },
): Promise<"linked" | "unlinked"> {
  if (!isPhoneNumber(args.phone)) return "unlinked";
  const link = await ctx.db
    .query("phoneLinks")
    .withIndex("by_phone", (q) => q.eq("phone", args.phone))
    .first();
  if (link === null) return "unlinked";
  return await keepTextsGrantForUser(ctx, link.userId, args);
}

/**
 * `keepTextsGrant` once the person is known: the in-app chat's session comes straight here (`applyAppTextsGrant`),
 * with no phone. Every other check is the same for both: not paused, a personal workspace the person is a member of
 * who may operate, one live texting grant, and the re-armed schedules and audit row.
 */
export async function keepTextsGrantForUser(
  ctx: MutationCtx,
  userId: Id<"users">,
  args: { hashedAccessToken: string; hashedRefreshToken: string; expiresAt: number; personalWorkspaceId?: Id<"workspaces">; via?: "app" | "mail" },
): Promise<"linked" | "unlinked"> {
  // "This wasn't me" stops the assistant answering until it is turned back on.
  if (await phoneSignInPaused(ctx, userId)) return "unlinked";
  const workspaceId = await personalWorkspaceOf(ctx, userId);
  if (workspaceId === null) return "unlinked";
  if (args.personalWorkspaceId !== undefined && args.personalWorkspaceId !== workspaceId) return "unlinked";

  const membership = await getMembership(ctx, workspaceId, userId);
  if (membership === null) return "unlinked";
  const scopes = clampScopes(TEXTS_SCOPES, membership.role);
  if (!hasOperationScope(scopes)) return "unlinked";

  await ensureTextsClient(ctx);

  // One live texting grant per person: each mint replaces the last token.
  // The replaced one stays good until its own expiry (`textsEarlierTokens`),
  // since a turn, a job or a review may be using it right now.
  const grants = await ctx.db
    .query("oauthGrants")
    .withIndex("by_workspace_user", (q) =>
      q.eq("workspaceId", workspaceId).eq("userId", userId),
    )
    .collect();
  const reusable = grants.find((g) => g.clientId === TEXTS_CLIENT_ID && g.status === "active");
  const token = {
    scopes,
    hashedRefreshToken: args.hashedRefreshToken,
    hashedAccessToken: args.hashedAccessToken,
    accessTokenExpiresAt: args.expiresAt,
  };
  if (reusable === undefined) {
    await ctx.db.insert("oauthGrants", {
      workspaceId,
      userId,
      clientId: TEXTS_CLIENT_ID,
      ...token,
      status: "active",
      createdAt: Date.now(),
    });
  } else {
    await keepEarlierToken(ctx, reusable);
    await ctx.db.patch(reusable._id, token);
  }
  // Tonight's dream reads this text (`lib/dreams/`), and a check-in that
  // stopped for want of a model or a chat starts again (`lib/heartbeats/`).
  const zone = effectiveTimeZone(undefined, await accountTimeZone(ctx, userId));
  await armDream(ctx, { userId, workspaceId, timeZone: zone, now: Date.now(), texted: true });
  // Check-ins go out as texts, not on the app's chat yet (`docs/decisions/texting-assistant.md`): the app's
  // session never starts them for someone who only chats in the app.
  // Nor does Tex in mail (`texMail.ts`): a bot's mail is not the person texting.
  if (args.via === undefined) await armHeartbeat(ctx, { userId, workspaceId, timeZone: zone, now: Date.now() });
  // And tomorrow's housekeeping, likewise restarted (`lib/housekeeping/`).
  await armHousekeeping(ctx, { userId, workspaceId, timeZone: zone, now: Date.now() });
  await recordAudit(ctx, {
    workspaceId,
    actorUserId: userId,
    actorClientId: TEXTS_CLIENT_ID,
    action: "texts.session.opened",
    details: { scopes: scopes.join(" "), ...(args.via !== undefined ? { via: args.via } : {}) },
  });
  return "linked";
}

async function ensureTextsClient(ctx: MutationCtx): Promise<void> {
  const existing = await ctx.db
    .query("oauthClients")
    .withIndex("by_clientId", (q) => q.eq("clientId", TEXTS_CLIENT_ID))
    .unique();
  if (existing !== null) {
    // A row made under the old name takes Tex's on the next text, so every
    // place that draws the client (caret flags, activity, Connected apps) says Tex.
    if (existing.clientName !== TEXTS_CLIENT_NAME) await ctx.db.patch(existing._id, { clientName: TEXTS_CLIENT_NAME });
    return;
  }
  await ctx.db.insert("oauthClients", {
    clientId: TEXTS_CLIENT_ID,
    clientName: TEXTS_CLIENT_NAME,
    redirectUris: [],
    hashedClientSecret: null,
    tokenEndpointAuthMethod: "none",
    grantTypes: [],
    responseTypes: [],
    createdAt: Date.now(),
  });
}

/** Account deletion: links, pending codes, a setup still owed and Tex's dream, check-in and housekeeping schedules go with the person. */
export async function deleteTextLinksOf(ctx: MutationCtx, userId: Id<"users">): Promise<void> {
  for (const table of ["phoneLinks", "phoneLinkCodes", "textSetups", "textingStops", "texDreams", "texHeartbeats", "texHousekeeping", "texMailRuns"] as const) {
    const rows = await ctx.db
      .query(table)
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    for (const row of rows) await ctx.db.delete(row._id);
  }
}

/**
 * The zone a linked phone's texts are answered in: the account's own (the app
 * keeps it in step with their device), else the routines' default. The same
 * zone their reminders run in, so "in 2 minutes" lands two minutes from now.
 */
export const textsTimeZone = internalQuery({
  args: { phone: v.string() },
  returns: v.string(),
  handler: async (ctx, args) => {
    const link = await ctx.db
      .query("phoneLinks")
      .withIndex("by_phone", (q) => q.eq("phone", args.phone))
      .first();
    return await zoneOfUser(ctx, link === null ? null : link.userId);
  },
});

/** The same zone for an in-app chat, by user id (`appChat.ts`): a malformed id has the routines' default, as an unlinked phone does. */
export const textsTimeZoneOfUser = internalQuery({
  args: { userId: v.string() },
  returns: v.string(),
  handler: async (ctx, args) => await zoneOfUser(ctx, ctx.db.normalizeId("users", args.userId)),
});

async function zoneOfUser(ctx: QueryCtx, userId: Id<"users"> | null): Promise<string> {
  return effectiveTimeZone(undefined, userId === null ? null : await accountTimeZone(ctx, userId));
}

/** An in-app chat's sender (Tex's `worker/appChat.ts`): `app:` and the control plane's user id. */
const APP_SENDER = /^app:([a-z0-9]{16,64})$/;

/**
 * The workspace a 1:1 text's decision is metered against: the sender's personal workspace, resolved as
 * `applyTextsGrant` resolves it (a phone linked by code, texting not paused). Null when they would get no session.
 * An in-app chat's sender is `app:<userId>`, with no phone: its user's personal workspace, as `applyAppTextsGrant`
 * resolves it. Before this every app chat's decide was refused as `no_group`, so two waiting texts were always
 * joined into one turn by the fallback (2026-11-21: a lost turn's day-old ask answered again beside a new question).
 */
export const textsDecideWorkspace = internalQuery({
  args: { phone: v.string() },
  returns: v.union(v.id("workspaces"), v.null()),
  handler: async (ctx, args) => {
    const app = APP_SENDER.exec(args.phone);
    if (app !== null) {
      const userId = ctx.db.normalizeId("users", app[1]!);
      if (userId === null || (await phoneSignInPaused(ctx, userId))) return null;
      return await personalWorkspaceOf(ctx, userId);
    }
    if (!isPhoneNumber(args.phone)) return null;
    const link = await ctx.db
      .query("phoneLinks")
      .withIndex("by_phone", (q) => q.eq("phone", args.phone))
      .first();
    if (link === null || (await phoneSignInPaused(ctx, link.userId))) return null;
    return await personalWorkspaceOf(ctx, link.userId);
  },
});
