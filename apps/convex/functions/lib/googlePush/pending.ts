/**
 * What a push notification does to a connection: mark one product pending and
 * make the connection due soon. Nothing else — the pass that follows is the
 * ordinary scheduled pass, claimed by the ordinary sweep, behind every gate it
 * already has.
 */

import type { Doc } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { DAILY_LIMIT_REASONS, SYNC_STALL_MS, productBackingOff } from "../googleSchedule";

export type PushProduct = "gmail" | "calendar" | "chat";

/**
 * The shortest gap between the end of one pass and a push-started next one.
 * A burst of mail is a burst of notifications; this folds it into one pass a
 * little later rather than a pass per message.
 */
export const PUSH_MIN_GAP_MS = 30_000;

/** Google's per-user "slow down" reasons: a limit that lifts in seconds or minutes, unlike the daily ones. */
const RETRYABLE_REASONS: ReadonlySet<string> = new Set(["rateLimitExceeded", "userRateLimitExceeded"]);

/**
 * The failure a Gmail pass recorded before the response-body fix (`gmailDayStore`): an object-home
 * day read threw this, so every pass with mail failed on it and backed off, and the backoff outlived
 * the bug. Such a failure is retryable, like a rate limit, once the fix is deployed.
 */
const BODY_ALREADY_READ = "body already read";

/**
 * Whether `product`'s backoff has run out on a failure that a retry can clear: its own `retryAt` is
 * spent (or never set), and the last failure was Google's per-user "slow down", or the transient
 * `GOOGLE_SYNC_FAILED` of a body already read. Never true for a daily or quota limit (a retry does
 * not refill a day), for a connection that needs reconnecting, or for a disconnected one.
 */
export function spentRetryableBackoff(row: Doc<"googleConnections">, product: PushProduct, now: number): boolean {
  if (row.disconnectedAt !== undefined || row.health === "reconnect_required") return false;
  const turn = row[product];
  if (turn === undefined) return false;
  if (turn.retryAt !== undefined && turn.retryAt > now) return false;
  const reason = turn.lastFailureReason;
  if (reason !== undefined && DAILY_LIMIT_REASONS.has(reason)) return false;
  if (reason !== undefined && RETRYABLE_REASONS.has(reason)) return true;
  const code = row.lastSyncFailureCode ?? row.errorCode ?? turn.lastFailureCode;
  const text = row.lastSyncFailure ?? row.lastError ?? turn.lastFailure ?? "";
  return code === "GOOGLE_SYNC_FAILED" && text.includes(BODY_ALREADY_READ);
}

type Pending = NonNullable<NonNullable<Doc<"googleConnections">["push"]>["pending"]>;

export function pendingProducts(row: Pick<Doc<"googleConnections">, "push">): PushProduct[] {
  const pending = row.push?.pending ?? {};
  return (["gmail", "calendar", "chat"] as const).filter((product) => pending[product] !== undefined);
}

/**
 * What `markPushPending` did, so a caller that counts marks counts real writes.
 *
 * - `marked`: wrote the mark and brought the next pass forward.
 * - `backingOff`: wrote the mark, but the connection is failing, so its
 *   `nextSyncAt` (the backoff) was kept.
 * - `already`: the mark was already set and no pass has claimed it; nothing written.
 * - `skipped`: not written: disconnected, product not on the row, or reconnect required.
 */
export type PushMarkOutcome = "marked" | "backingOff" | "already" | "skipped";

/**
 * Mark `product` pending on `row` and bring its next pass forward.
 *
 * A connection that is failing keeps its backoff: a notification is not a
 * reason to hammer a grant Google is refusing, and the pending mark is still
 * served when the backoff ends. A pass already running is not overtaken
 * either; `settlePending` sees the mark when that pass reports.
 */
export async function markPushPending(
  ctx: MutationCtx,
  row: Doc<"googleConnections">,
  product: PushProduct,
  now: number,
): Promise<PushMarkOutcome> {
  if (row.disconnectedAt !== undefined || !row.products.includes(product)) return "skipped";
  if (row.health === "reconnect_required") return "skipped";
  const pending: Pending = { ...(row.push?.pending ?? {}) };
  const markedAt = pending[product];
  const earliest = Math.max(now, (row.lastSyncAt ?? 0) + PUSH_MIN_GAP_MS);
  // A pass running now is never overtaken, so a spent backoff only counts when no pass is running.
  const running = row.syncStartedAt !== undefined && now - row.syncStartedAt < SYNC_STALL_MS;
  const spent = !running && spentRetryableBackoff(row, product, now);
  // A spent backoff is brought forward once: until its retry time is cleared and the next pass is
  // due soon, a notification is not "already marked" (the old backoff kept the row out of the sweep).
  const unstick =
    spent && (row[product]?.retryAt !== undefined || row.nextSyncAt === undefined || row.nextSyncAt > earliest);
  // Already marked, and no pass has claimed the mark yet: the pass that claims it covers this
  // notification too, so there is nothing to write. A busy mailbox notifies many times a minute,
  // and each write re-ran every query that reads the connection.
  if (markedAt !== undefined && (row.syncStartedAt === undefined || markedAt > row.syncStartedAt) && !unstick) {
    return "already";
  }
  pending[product] = now;
  // The account's own backoff, or this product's (`retryAt`): a notification
  // is no reason to ask Google again before either ends. A spent one is not a backoff.
  const failing = !spent && ((row.syncFailures ?? 0) > 0 || productBackingOff(row, product, now));
  const nextSyncAt = spent
    ? earliest
    : failing || (row.nextSyncAt !== undefined && row.nextSyncAt <= earliest)
      ? row.nextSyncAt
      : earliest;
  // The spent `retryAt` is dropped, the rest of the product's turn kept as it is.
  const turn = row[product];
  const cleared =
    unstick && turn !== undefined && turn.retryAt !== undefined ? withoutRetryAt(turn) : undefined;
  await ctx.db.patch(row._id, {
    push: { ...(row.push ?? {}), pending, lastPushAt: now },
    nextSyncAt,
    ...(cleared === undefined ? {} : { [product]: cleared }),
  });
  // Nothing is scheduled: no pass copies mail any more (owner, 2026-10-21),
  // so a notification is recorded and nothing else (`crons.ts`).
  return failing ? "backingOff" : "marked";
}

function withoutRetryAt<T extends { retryAt?: number }>(turn: T): Omit<T, "retryAt"> {
  const { retryAt: _spent, ...rest } = turn;
  return rest;
}

/**
 * After a pass of `product` that was claimed at `claimedAt`: clear the mark
 * if nothing arrived since the claim (a pass with no claim on record covers
 * whatever was marked, rather than leaving a mark nothing can clear). Answers the pending marks that remain,
 * which the caller turns into a near next pass.
 */
export function settlePending(
  row: Pick<Doc<"googleConnections">, "push">,
  product: PushProduct,
  claimedAt: number | undefined,
): Pending | undefined {
  const pending: Pending = { ...(row.push?.pending ?? {}) };
  const markedAt = pending[product];
  if (markedAt !== undefined && (claimedAt === undefined || markedAt <= claimedAt)) {
    delete pending[product];
  }
  return Object.keys(pending).length === 0 ? undefined : pending;
}

/**
 * The push half of a successful pass's report: clear what it covered, and if
 * a notification arrived while it ran, make the connection due again after the
 * gap. Nothing is queued: no pass is scheduled any more (`crons.ts`). Answers the row's new `push` and
 * the earliest the next pass is due because of it (`Infinity` when nothing is
 * left pending).
 */
export async function settlePushAfterPass(
  ctx: MutationCtx,
  row: Doc<"googleConnections">,
  product: PushProduct,
  now: number,
  _catchUp: boolean,
): Promise<{ push: Doc<"googleConnections">["push"]; dueAt: number }> {
  if (row.push === undefined) return { push: undefined, dueAt: Infinity };
  const pending = settlePending(row, product, row.syncStartedAt);
  return { push: { ...row.push, pending }, dueAt: pending === undefined ? Infinity : now + PUSH_MIN_GAP_MS };
}
