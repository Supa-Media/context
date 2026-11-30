/**
 * Which of a person's Gmail connections sends their email, and whether they
 * have room to send it (`lib/personEmail.ts`,
 * `docs/decisions/communications/sending-email.md`).
 *
 * One mutation, so the check and the spend are one transaction: every limit
 * is read first and only then, when all have room, spent together. A refusal
 * spends nothing. With `spend: false` it only answers whether the email would
 * go, which the gateway asks before it puts the email to the person, so they
 * are never asked to approve something the limits would refuse.
 *
 * With `draft: true` it is a draft saved in the person's Gmail instead: the
 * connection must have granted `gmail.compose`, the draft limits are spent in
 * place of the sending ones, and the audit says a draft was saved.
 */

import { v } from "convex/values";
import { internalMutation } from "./lib/rowWatch/mutations";
import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { recordAudit } from "./lib/audit";
import { ownAccountClearance } from "./lib/controlPlane/ownAccount";
import { GMAIL_COMPOSE_SCOPE, canSendEmail, personEmailDraftPolicies, personEmailPolicies } from "./lib/personEmail";
import type { RateLimitPolicy } from "./lib/rateLimit";
import { tryConsumeRateLimit } from "./lib/rateLimit";
import { aiAccessNeeded, aiScopesOf } from "./lib/googleConnect/aiScopes";
import { aliasOf, sendingAddressesOf } from "./lib/gmailSendAs";

const refusal = v.union(
  v.literal("not_allowed"),
  v.literal("no_sender"),
  // The From is none of their connected Gmails and no accepted "Send mail as" address of one (`lib/gmailSendAs.ts`).
  v.literal("not_their_address"),
  v.literal("ai_access_needed"),
  v.literal("reconnect_required"),
  v.literal("hourly_limit"),
  v.literal("daily_limit"),
  v.literal("recipient_limit"),
);

/** The one mailbox among `healthy` whose address is the person's own sign-in email, or null when none or several are. */
async function signInMailbox<Row extends { address: string }>(ctx: MutationCtx, userId: Id<"users">, healthy: Row[]): Promise<Row | null> {
  const user = await ctx.db.get(userId);
  const email = typeof user?.email === "string" ? user.email.trim().toLowerCase() : "";
  if (email === "") return null;
  const matches = healthy.filter((row) => row.address.trim().toLowerCase() === email);
  return matches.length === 1 ? matches[0]! : null;
}

/** Whether this key has room for one more, without spending it. */
async function hasRoom(ctx: MutationCtx, policy: RateLimitPolicy): Promise<boolean> {
  const row = await ctx.db
    .query("rateLimits")
    .withIndex("by_key", (q) => q.eq("key", policy.key))
    .unique();
  if (row === null || Date.now() - row.windowStartedAt >= policy.windowMs) return true;
  return row.count < policy.limit;
}

export const claimPersonEmail = internalMutation({
  args: {
    hashedAccessToken: v.string(),
    expectedWorkspaceId: v.string(),
    /** SHA-256 of each lowercased recipient address; the addresses never come here. */
    recipientHashes: v.array(v.string()),
    /** The connected address to send from, lowercased; null when only one can (several answer `choose_sender`). */
    from: v.union(v.string(), v.null()),
    /**
     * The connected address that holds the message a reply or forward names, when `from` is a "Send mail as" address
     * of it rather than the mailbox itself; the email goes through that mailbox, from `from`.
     */
    mailbox: v.optional(v.string()),
    /**
     * A reply or forward whose id named no mailbox (`from` null): its message is in the one that sends, so only the
     * person's only Gmail that can send may be it. Never the sign-in default, which picks one of two.
     */
    holdsMessage: v.optional(v.boolean()),
    spend: v.boolean(),
    /** Save it as a draft in their Gmail rather than send it. */
    draft: v.optional(v.boolean()),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      from: v.string(),
      /** Gmail's display name for a send-as address it goes from; absent for the mailbox's own. */
      fromName: v.optional(v.string()),
      /** The connected mailbox it goes through, which is `from` unless that is a send-as address. */
      mailbox: v.string(),
      connectionId: v.id("googleConnections"),
    }),
    v.object({ ok: v.literal(false), refused: refusal }),
    // More than one Gmail could send and the email named none: the AI names one (`from`), never the oldest by default.
    v.object({ ok: v.literal(false), refused: v.literal("choose_sender"), senders: v.array(v.string()) }),
  ),
  handler: async (ctx, args) => {
    // The grant's own person sends, from their personal workspace's mail, or
    // a group chat's tagger (`lib/controlPlane/ownAccount.ts`): an editor
    // grant on a shared workspace must not reach the mail of whoever holds it.
    const cleared = await ownAccountClearance(ctx, {
      hashedAccessToken: args.hashedAccessToken,
      expectedWorkspaceId: args.expectedWorkspaceId,
    });
    if (cleared === null) return { ok: false as const, refused: "not_allowed" as const };
    // Only a connection whose consent granted sending may send (either Gmail
    // write scope), and only one that granted composing may save a draft.
    const draft = args.draft === true;
    const granted = (scopes: readonly string[]) => (draft ? scopes.includes(GMAIL_COMPOSE_SCOPE) : canSendEmail(scopes));
    const personal = cleared.personal;
    const connections = await ctx.db
      .query("googleConnections")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", personal._id))
      .take(20);
    /*
      The From names the mailbox itself or one of its accepted "Send mail as" addresses (Dev2, 2026-11-26: seyi@… sends
      as reception@…). A reply or forward names the mailbox holding its message too, and the From must be that one's.
    */
    const mailbox = args.mailbox?.toLowerCase();
    const sendsAs = (row: (typeof connections)[number]) =>
      (mailbox === undefined || row.address.toLowerCase() === mailbox) && (args.from === null || sendingAddressesOf(row).includes(args.from));
    const live = connections.filter((row) => row.disconnectedAt === undefined && row.products.includes("gmail"));
    if (args.from !== null && !live.some(sendsAs)) return { ok: false as const, refused: "not_their_address" as const };
    const able = live.filter((row) => granted(aiScopesOf(row)) && sendsAs(row));
    // A mailbox whose Google sign-in stopped working cannot send: another one
    // that can is chosen, or the person is told to reconnect it (2026-10-20).
    const healthy = able.filter((row) => row.health !== "reconnect_required");
    /*
      Several Gmails that can send, and the email names none: never the oldest by default. The reviewer workspace's
      stale second Gmail sent an approved email that never reached the connected test account's Sent (2026-11-19),
      while the person was told "sent". The AI names the mailbox (`from`), as a reply and a forward always do.

      One default is not a guess: the healthy mailbox that is the person's own Context sign-in address, when exactly one
      is (2026-11-29: Tex's emails failed 5 of 5, several of them this refusal, for people whose sign-in Gmail is the one
      they send from). It is resolved here, on the check the gateway asks before it holds the email, so the copy the
      person says yes to already reads "From: <that address>" and the held call names it (`emailGate.js`). Two mailboxes
      that could each be it, or none, still answer `choose_sender`.
    */
    const own = args.from === null && healthy.length > 1 && args.holdsMessage !== true ? await signInMailbox(ctx, cleared.actorUserId, healthy) : null;
    if (args.from === null && healthy.length > 1 && own === null) {
      return { ok: false as const, refused: "choose_sender" as const, senders: healthy.map((row) => row.address.toLowerCase()) };
    }
    const sender = own ?? healthy[0];
    if (sender === undefined) {
      if (able.length > 0) return { ok: false as const, refused: "reconnect_required" as const };
      // A Gmail AI may not use until its owner allows AI access: a reconnect would not let it send (`aiAccessNeeded`).
      const waiting = live.some((row) => sendsAs(row) && aiAccessNeeded(row));
      return { ok: false as const, refused: waiting ? ("ai_access_needed" as const) : ("no_sender" as const) };
    }
    const hashes = [...new Set(args.recipientHashes)];
    if (hashes.length === 0 || hashes.some((hash) => !/^[0-9a-f]{64}$/.test(hash))) {
      return { ok: false as const, refused: "not_allowed" as const };
    }
    const policies = draft ? personEmailDraftPolicies(cleared.actorUserId) : personEmailPolicies(cleared.actorUserId, hashes);
    for (const policy of policies) {
      if (!(await hasRoom(ctx, policy))) return { ok: false as const, refused: policy.refusal };
    }
    const alias = args.from === null ? null : aliasOf(sender, args.from);
    const sent = {
      ok: true as const,
      from: alias?.address ?? sender.address,
      ...(alias?.name ? { fromName: alias.name } : {}),
      mailbox: sender.address,
      connectionId: sender._id,
    };
    if (!args.spend) return sent;
    for (const policy of policies) {
      // Every one was checked above in this same transaction, so none refuses here.
      await tryConsumeRateLimit(ctx, policy);
    }
    await recordAudit(ctx, {
      workspaceId: personal._id,
      actorUserId: cleared.actorUserId,
      actorClientId: cleared.clientId,
      action: draft ? "save_email_draft" : "send_email",
      // How many it went to, never to whom or what it said.
      details: { recipients: hashes.length },
    });
    return sent;
  },
});
