/**
 * Cloud transcription consent, kept on the account
 * (`docs/decisions/meetings/transcription-consent.md`).
 *
 * The person's own yes or no to sending recording audio to Cloudflare Workers
 * AI, with the disclosure version it answered. Every function that takes a
 * person names no user: the caller is the only key, so nobody can read or
 * change another account's answer. The two internal functions are what the
 * transcription boundaries ask (`meetings/transcribe.ts`, and the gateway
 * through `POST /gateway/transcription/consent`) before any audio is
 * forwarded.
 */

import { v } from "convex/values";
import { ConvexError } from "convex/values";
import { getAuthUserId, requireAuthId } from "./lib/signedIn";
import {
  CLOUD_TRANSCRIPTION_CONSENT_VERSION,
  CLOUD_TRANSCRIPTION_DISCLOSURE,
  DICTATION_CONSENT_VERSION,
  DICTATION_DISCLOSURE,
  isCurrentDictationConsent,
  isCurrentTranscriptionConsent,
} from "@context/shared";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { internalQuery, query } from "../_generated/server";
import { mutation } from "./lib/rowWatch/mutations";
import { resolveGrantByAccessTokenHandler } from "./lib/controlPlane/session";
import { consumeRateLimit } from "./lib/rateLimit";

/** Generous for somebody flicking a switch, small for a client stuck in a loop. */
const WRITES_PER_HOUR = 60;
const CONSENT_WINDOW_MS = 60 * 60 * 1000;

/** Which question an answer is to: the meetings one when absent, or speaking a message (SUPA-388). */
const aboutShape = v.optional(v.literal("dictation"));
/** The `version` of a row that only ever answered about speaking a message: no meeting disclosure had it. */
const NO_MEETING_ANSWER = 0;

async function rowFor(ctx: QueryCtx, userId: Id<"users">) {
  return await ctx.db
    .query("transcriptionConsents")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
}

/** Whether this account's stored answer is a yes to the current disclosure. */
export async function hasCurrentTranscriptionConsent(ctx: QueryCtx, userId: Id<"users">): Promise<boolean> {
  return isCurrentTranscriptionConsent(await rowFor(ctx, userId));
}

const answerShape = v.object({
  /** A yes to the disclosure this deployment shows now. */
  allowed: v.boolean(),
  /** The version the stored answer was given to, or null when there is none. */
  answeredVersion: v.union(v.number(), v.null()),
  /** The version this deployment asks for. */
  currentVersion: v.number(),
  /** A yes given to an older disclosure: asked again, never carried over. */
  outdated: v.boolean(),
  grantedAt: v.union(v.number(), v.null()),
  withdrawnAt: v.union(v.number(), v.null()),
  /** Whose answer this is: a device keeps an unconfirmed Turn off under it. */
  account: v.string(),
  /** The separate answer about speaking a message in the phone app. */
  dictation: v.object({ allowed: v.boolean(), currentVersion: v.number() }),
});

/** The caller's answer, or null when signed out. */
export const myTranscriptionConsent = query({
  args: {},
  returns: v.union(answerShape, v.null()),
  handler: async (ctx) => {
    const userId = (await getAuthUserId(ctx)) as Id<"users"> | null;
    if (userId === null) return null;
    const kept = await rowFor(ctx, userId);
    const row = kept?.version === NO_MEETING_ANSWER ? null : kept;
    return {
      allowed: isCurrentTranscriptionConsent(row),
      answeredVersion: row?.version ?? null,
      currentVersion: CLOUD_TRANSCRIPTION_CONSENT_VERSION,
      outdated: row !== null && row.withdrawnAt === undefined && row.version !== CLOUD_TRANSCRIPTION_CONSENT_VERSION,
      grantedAt: row?.grantedAt ?? null,
      withdrawnAt: row?.withdrawnAt ?? null,
      account: userId,
      dictation: { allowed: isCurrentDictationConsent(kept), currentVersion: DICTATION_CONSENT_VERSION },
    };
  },
});

/**
 * Say yes, to the disclosure the caller was shown.
 *
 * `version` is the one on the dialog the person read. An app older than this
 * deployment shows older words, so its yes is refused rather than recorded
 * against a disclosure the person never saw.
 */
export const allowTranscription = mutation({
  args: { version: v.number(), about: aboutShape },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = (await requireAuthId(ctx)) as Id<"users">;
    if (args.version !== (args.about === "dictation" ? DICTATION_CONSENT_VERSION : CLOUD_TRANSCRIPTION_CONSENT_VERSION)) {
      throw new ConvexError({
        code: "DISCLOSURE_OUTDATED",
        message: "What cloud transcription uses has changed. Update the app and read the new disclosure first.",
      });
    }
    await consumeRateLimit(ctx, { key: `transcription.consent:${userId}`, limit: WRITES_PER_HOUR, windowMs: CONSENT_WINDOW_MS });
    const now = Date.now();
    const row = await rowFor(ctx, userId);
    if (args.about === "dictation") {
      const dictation = { version: DICTATION_CONSENT_VERSION, provider: DICTATION_DISCLOSURE.provider, grantedAt: now };
      if (row !== null) await ctx.db.patch(row._id, { dictation, updatedAt: now });
      else await ctx.db.insert("transcriptionConsents", { userId, version: NO_MEETING_ANSWER, provider: "", grantedAt: now, updatedAt: now, dictation });
      return null;
    }
    const fields = {
      version: CLOUD_TRANSCRIPTION_CONSENT_VERSION,
      provider: CLOUD_TRANSCRIPTION_DISCLOSURE.provider,
      grantedAt: now,
      withdrawnAt: undefined,
      updatedAt: now,
    };
    if (row === null) await ctx.db.insert("transcriptionConsents", { userId, ...fields });
    else await ctx.db.patch(row._id, fields);
    return null;
  },
});

/** Say no. Every boundary refuses this account's audio from the next chunk on. */
export const withdrawTranscription = mutation({
  args: { about: aboutShape },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = (await requireAuthId(ctx)) as Id<"users">;
    await consumeRateLimit(ctx, { key: `transcription.consent:${userId}`, limit: WRITES_PER_HOUR, windowMs: CONSENT_WINDOW_MS });
    const row = await rowFor(ctx, userId);
    const now = Date.now();
    if (args.about === "dictation") {
      if (row?.dictation === undefined || row.dictation.withdrawnAt !== undefined) return null;
      await ctx.db.patch(row._id, { dictation: { ...row.dictation, withdrawnAt: now }, updatedAt: now });
      return null;
    }
    // Nothing to withdraw is not an error: the answer is already no.
    if (row === null || row.version === NO_MEETING_ANSWER || row.withdrawnAt !== undefined) return null;
    await ctx.db.patch(row._id, { withdrawnAt: now, updatedAt: now });
    return null;
  },
});

/** For `meetings/transcribe.ts`: may this account's audio be sent now? */
export const hasConsent = internalQuery({
  args: { userId: v.id("users"), about: aboutShape },
  returns: v.boolean(),
  handler: async (ctx, args) =>
    args.about === "dictation" ? isCurrentDictationConsent(await rowFor(ctx, args.userId)) : await hasCurrentTranscriptionConsent(ctx, args.userId),
});

/**
 * For the gateway: may audio arriving on this token be sent now?
 *
 * The person comes off the token's live grant, never from anything the
 * gateway names, and the grant must reach `expectedWorkspaceId`. Every
 * refusal, a dead token included, is the same `false`. A voice message texted
 * to Tex never asks: sending it is the yes (transcription-consent.md).
 */
export const gatewayConsent = internalQuery({
  args: {
    hashedAccessToken: v.string(),
    expectedWorkspaceId: v.string(),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const session = await resolveGrantByAccessTokenHandler(ctx, { hashedAccessToken: args.hashedAccessToken, places: [args.expectedWorkspaceId] });
    if (session === null) return false;
    if (!session.workspaces.some((entry) => entry.workspaceId === args.expectedWorkspaceId)) return false;
    return await hasCurrentTranscriptionConsent(ctx, session.actorUserId as Id<"users">);
  },
});
