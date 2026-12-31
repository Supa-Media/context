/**
 * Gmail push, the control plane's half: which mailboxes are watched, a
 * landed push's check-in, and a watch's renewal. The reasons are
 * `lib/gmailPush/mailboxes.ts` and `lib/texCheckIn.ts`; the gateway
 * reaches these through `lib/gatewayRoutes/gmailPush.ts`.
 *
 * The Google token is minted and used here, in the action, and never returned.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx, MutationCtx } from "../_generated/server";
import { internalAction, internalQuery } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { listPushMailboxes, pushMailboxFor } from "./lib/gmailPush/mailboxes";
import { stalledMailboxes } from "./lib/gmailPush/stalled";
import { tellTexOfMail } from "./lib/texCheckIn";
import { wakeMailRoutines } from "./lib/routines/wake";
import { markPushPending, PUSH_MIN_GAP_MS } from "./lib/googlePush/pending";
import { TOPIC_SHAPE } from "./lib/googlePush/config";
import { GooglePushError, watchGmail } from "./lib/googlePush/watch";
import { timeoutFetch } from "./lib/filesFns/forwardSyncSupport";

type RenewResult = { ok: true; expiresAt: number } | { ok: false; why: string };

export const mailboxes = internalQuery({
  args: {},
  returns: v.array(v.object({ connectionId: v.string(), address: v.string() })),
  handler: async (ctx) => await listPushMailboxes(ctx),
});

/**
 * Flagged mailboxes that got pushes and no copy pass for two hours, as counts
 * and the reason each stalled one last recorded (`lib/gmailPush/stalled.ts`).
 * The Google sync health job reads it and opens the `gmail-push-alert` issue
 * when any are stalled.
 */
export const stalled = internalQuery({
  args: {},
  returns: v.object({
    flagged: v.number(),
    stalled: v.number(),
    reasons: v.record(v.string(), v.number()),
    dayNotes: v.record(v.string(), v.number()),
  }),
  handler: async (ctx) => await stalledMailboxes(ctx, Date.now()),
});

/** Whether this connection is a push mailbox, as an id, or null. Only the renewal action asks. */
export const eligible = internalQuery({
  args: { connectionId: v.string() },
  returns: v.union(v.id("googleConnections"), v.null()),
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("googleConnections", args.connectionId);
    if (id === null) return null;
    return (await pushMailboxFor(ctx, id)) === null ? null : id;
  },
});

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * A push landed for this mailbox: mark its Gmail pending and bring its next
 * pass forward, as the old Convex receiver did (`functions/googlePush.ts`);
 * bring the owner's next check-in forward, as a Gmail pass that wrote mail
 * would; and bring forward the mail looks and `wake: mail` routines of the
 * chats this mailbox is shared with. Only a flagged mailbox is touched, and the
 * chats are woken whatever the check-in answered. The address is only compared,
 * never logged.
 */
export const landed = internalMutation({
  args: { connectionId: v.string(), address: v.string() },
  returns: v.object({ status: v.string() }),
  handler: async (ctx, args): Promise<{ status: string }> => {
    const id = ctx.db.normalizeId("googleConnections", args.connectionId);
    const { status, woken } = await landedStatus(ctx, id, args.address);
    console.log(JSON.stringify({ event: "gmail_push_landed", connection: id ?? null, status, woken }));
    return { status };
  },
});

async function landedStatus(
  ctx: MutationCtx,
  id: Id<"googleConnections"> | null,
  address: string,
): Promise<{ status: string; woken: number }> {
  if (id === null) return { status: "unknown", woken: 0 };
  const row = await ctx.db.get(id);
  if (row === null || !same(row.address, address)) return { status: "unknown", woken: 0 };
  const mailbox = await pushMailboxFor(ctx, id);
  if (mailbox === null) return { status: "not_flagged", woken: 0 };
  const now = Date.now();
  const marked = await markPushPending(ctx, mailbox.connection, "gmail", now);
  if (marked === "marked") {
    // Give the burst its usual settling gap. A repeat, a disabled mailbox
    // or an outstanding backoff never queues another wake.
    await ctx.scheduler.runAfter(PUSH_MIN_GAP_MS, internal.functions.mailCopy.startFlagged, {
      pushed: { connectionId: mailbox.connection._id, markedAt: now },
    });
  }
  const status = await tellTexOfMail(ctx, { workspaceId: mailbox.workspaceId });
  const woken = await wakeMailRoutines(ctx, mailbox.connection, now);
  return { status, woken };
}

/**
 * One-off after a deploy: mark every flagged mailbox's Gmail pending now, so a
 * quiet mailbox gets its copy pass without waiting for the next push. The
 * same `markPushPending` a landed push calls, once per mailbox.
 */
export const markFlaggedDueNow = internalMutation({
  args: {},
  returns: v.object({
    /** Mailboxes this call wrote a mark on that brings their next pass forward. */
    marked: v.number(),
    /** Mailboxes this call wrote a mark on that are failing, so their backoff stands. */
    backingOff: v.number(),
    /** Mailboxes that already had a mark no pass had claimed: nothing written. */
    already: v.number(),
    /** Mailboxes this call could not mark: gone, disconnected, reconnect required. */
    skipped: v.number(),
  }),
  handler: async (ctx) => {
    const now = Date.now();
    const counts = { marked: 0, backingOff: 0, already: 0, skipped: 0 };
    for (const { connectionId } of await listPushMailboxes(ctx)) {
      const id = ctx.db.normalizeId("googleConnections", connectionId);
      const row = id === null ? null : await ctx.db.get(id);
      if (row === null) {
        counts.skipped += 1;
        continue;
      }
      const outcome = await markPushPending(ctx, row, "gmail", now);
      counts[outcome] += 1;
    }
    console.log(JSON.stringify({ event: "gmail_push_mark_flagged_due", ...counts }));
    return counts;
  },
});

/** Renew one Gmail watch: mint the mailbox's token here and ask Gmail, to a topic of the right shape. */
export const renew = internalAction({
  args: { connectionId: v.string(), topic: v.string() },
  returns: v.union(
    v.object({ ok: v.literal(true), expiresAt: v.number() }),
    v.object({ ok: v.literal(false), why: v.string() }),
  ),
  handler: async (ctx, args): Promise<RenewResult> => {
    const { connection, result } = await renewWatch(ctx, args);
    console.log(JSON.stringify({ event: "gmail_push_renew", connection, ...(result.ok ? { ok: true } : { ok: false, why: result.why }) }));
    return result;
  },
});

async function renewWatch(
  ctx: ActionCtx,
  args: { connectionId: string; topic: string },
): Promise<{ connection: string | null; result: RenewResult }> {
  if (!TOPIC_SHAPE.test(args.topic)) return { connection: null, result: { ok: false, why: "bad_topic" } };
  const id = await ctx.runQuery(internal.functions.gmailPush.eligible, { connectionId: args.connectionId });
  if (id === null) return { connection: null, result: { ok: false, why: "not_eligible" } };
  const connection = id as string;
  const minted = await ctx.runAction(internal.functions.googleConnect.mintGoogleAccessTokenOutcome, {
    role: "agent" as const,
    connectionId: id,
  });
  if (minted.kind !== "minted") {
    const why = minted.kind === "refused" ? (minted.why ?? "refused") : minted.kind;
    return { connection, result: { ok: false, why: `token_${why}` } };
  }
  try {
    const { expiresAt } = await watchGmail({
      fetchImpl: timeoutFetch,
      accessToken: minted.accessToken,
      topic: args.topic,
      folders: ["inbox"],
    });
    return { connection, result: { ok: true, expiresAt } };
  } catch (error) {
    if (error instanceof GooglePushError) return { connection, result: { ok: false, why: `gmail_${error.status}` } };
    return { connection, result: { ok: false, why: "error" } };
  }
}
