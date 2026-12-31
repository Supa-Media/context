/**
 * The scheduling arithmetic behind the Google forward sync loop.
 *
 * A LEAF: this module imports nothing from `functions/`, and that is the whole
 * reason it exists. `functions/googleSync.ts` owns the loop and needs the
 * connect module's helpers; `functions/googleConnect.ts` owns the console's
 * listing and needs the loop's status view. Putting the shared half in either
 * of them makes the two import each other, and a cycle in the Convex module
 * graph does not fail loudly — it fails as an export that is *sometimes*
 * missing, depending on which module the loader happened to enter first. That
 * is not a hypothetical: it showed up as `revokeGoogleGrant` resolving to "no
 * such export" in roughly one full-suite run in six, in a test about deleting
 * an account, which has nothing to do with either file.
 *
 * Everything here is a pure function of a row. See `functions/googleSync.ts`
 * for what the numbers mean and `docs/decisions/communications.md` for why
 * they are what they are.
 */

import type { Doc } from "../../_generated/dataModel";

/**
 * The lowest interval this deployment will accept, in minutes — **refused
 * server-side**, not merely absent from a picker. A client that posts 1 is
 * refused with the same error as one that posts 0 or 4.5.
 */
export const MIN_SYNC_INTERVAL_MINUTES = 5;

/**
 * The interval every connection runs at, which is the floor.
 *
 * It was 15 and a picker offered six values, so a person could ask for mail
 * every five minutes or once a day. The picker is gone (2026-09-18, the
 * owner): six buttons per account, on a page that drew every account three
 * times, was eighteen controls for a question nobody had — and the honest
 * answer to "how fresh is my context" is one number the product can state
 * rather than a preference somebody has to find.
 *
 * Five, because a connection that syncs slower than the floor is a context
 * that is quietly stale, and this is the only remaining reason the floor
 * exists as a separate constant: the refusal below still holds for anything
 * that reaches the mutation layer from elsewhere.
 *
 * The cost is real and was taken deliberately: an account left at the old
 * default is now polled three times as often.
 */
export const DEFAULT_SYNC_INTERVAL_MINUTES = MIN_SYNC_INTERVAL_MINUTES;

/**
 * The longest interval, one day. Not a policy about attention — a bound on
 * cursor expiry: Gmail drops a `historyId` after about a week, and under a
 * forward-only policy an expired cursor is mail nobody ever fetches.
 */
export const MAX_SYNC_INTERVAL_MINUTES = 24 * 60;

/**
 * How long a claimed pass may be silent before another may start.
 *
 * The same fifteen minutes, and the same argument, as
 * `fastSearch.sweepStalledBackfills`: a pass that is still running must never
 * be overtaken by a second one, and the only evidence a mutation has of a
 * running action is that something wrote to the row recently. `syncStartedAt`
 * is that heartbeat — set when the pass is claimed, cleared when it reports.
 */
export const SYNC_STALL_MS = 15 * 60 * 1000;

/**
 * The floor on how soon a *failed* pass is retried, whatever the interval.
 *
 * A connection Google is rate-limiting, or one whose grant has been revoked,
 * would otherwise be retried every five minutes forever by whoever chose the
 * floor — which is the request pattern most likely to keep it rate-limited.
 */
export const SYNC_FAILURE_BACKOFF_MS = 15 * 60 * 1000;

/**
 * The ceiling on that backoff: six hours.
 *
 * A ladder with no cap turns a fortnight of failures into a connection nobody
 * ever checks again, and the failures this actually meets — a revoked grant, a
 * daily quota, a bucket somebody has to reconnect — are all fixed by a person
 * doing something, after which the next pass should be hours away rather than
 * days.
 */
export const MAX_SYNC_BACKOFF_MS = 6 * 60 * 60 * 1000;

/**
 * How long to wait after a failure: the failure ladder, plus a per-connection
 * spread so a deployment's connections do not all wake in the same minute
 * after a Google outage ends.
 *
 * The owner's interval is deliberately NOT a floor here. A failure is retried
 * on the ladder (fifteen minutes, doubling, capped at six hours) whatever the
 * interval; `max(interval, ladder)` put a connection on a 24-hour interval
 * (`syncIntervalMinutes` 1440, a legacy value) a day away from its first retry.
 *
 * The spread is derived from the row id rather than drawn at random, because
 * this is computed inside a mutation and a value a test cannot predict is a
 * value a test cannot pin.
 */
export function failureBackoffMs(failures: number, connectionId: string): number {
  const step = Math.max(0, Math.min(Math.floor(failures) - 1, 8));
  const ladder = Math.min(MAX_SYNC_BACKOFF_MS, SYNC_FAILURE_BACKOFF_MS * 2 ** step);
  return ladder + spreadMs(connectionId);
}

/**
 * Google's reasons for a limit that is counted per day, not per second or
 * minute: waiting minutes would only meet it again, so these keep the ladder.
 */
export const DAILY_LIMIT_REASONS: ReadonlySet<string> = new Set(["dailyLimitExceeded", "quotaExceeded"]);

/** The first wait after a per-second or per-minute limit. */
export const RATE_LIMIT_BACKOFF_MS = 60 * 1000;

/**
 * How long a product waits after this failure. A rate limit Google counts per
 * second or per minute (or a 429 with no reason) lifts within a minute, so it
 * climbs from one minute and stops at the quarter hour the ladder starts at:
 * on production (2026-10-19) the ladder held a rate-limited mailbox for
 * fifteen and then thirty minutes, with its pushes for new mail waiting
 * behind it. Everything else takes `failureBackoffMs`.
 */
export function productBackoffMs(
  code: string | undefined,
  reason: string | undefined,
  failures: number,
  connectionId: string,
): number {
  if (code !== "GOOGLE_RATE_LIMITED" || (reason !== undefined && DAILY_LIMIT_REASONS.has(reason))) {
    return failureBackoffMs(failures, connectionId);
  }
  const step = Math.max(0, Math.min(Math.floor(failures) - 1, 8));
  return Math.min(SYNC_FAILURE_BACKOFF_MS, RATE_LIMIT_BACKOFF_MS * 2 ** step) + spreadMs(connectionId);
}

/** Up to a minute, stable for one connection, different between connections. */
function spreadMs(connectionId: string): number {
  let hash = 0;
  for (let index = 0; index < connectionId.length; index += 1) {
    hash = (hash * 31 + connectionId.charCodeAt(index)) % 60_000;
  }
  return hash;
}

/**
 * Which products the loop can actually advance today.
 *
 * The loop is built around the *account* rather than one Google product: one
 * row, one grant, one claim, one report. Gmail, Calendar and Chat all run
 * through it. They do not need separate crons, claims, or status fields.
 */
export const ENGINE_PRODUCTS = ["gmail", "calendar", "chat"] as const;

type SyncableProduct = (typeof ENGINE_PRODUCTS)[number];

type ProductTurns = { lastSyncedAt?: number; lastAttemptAt?: number; retryAt?: number };

/**
 * The failures that belong to one product and lift by themselves: Google
 * rate-limiting it, or being briefly unavailable or slow. Anything else (a
 * refused grant, storage that cannot do what a product needs, a quota) still
 * fails the account, because a person has to do something about it.
 */
export const PRODUCT_TRANSIENT_CODES: ReadonlySet<string> = new Set([
  "GOOGLE_RATE_LIMITED",
  "GOOGLE_UNAVAILABLE",
  "GOOGLE_SYNC_TIMEOUT",
  // The access token was refused; the pass dropped it and the next one refreshes.
  "GOOGLE_TOKEN_REJECTED",
]);

/**
 * The bytes counted against a connection's write quota so far.
 *
 * Counted as growth since 2026-10-20 (`writeDayPart`). A counter from before
 * that (no `syncBytesBasis`) holds every rewrite of today's note since the
 * account connected, which is how a busy mailbox reached a lifetime ceiling
 * it had never really used and stopped for good. It starts again at zero:
 * the quota is a ceiling against runaway writes, and an undercount there is
 * a mailbox that keeps working, not one that loses mail.
 */
export function syncBytesUsed(connection: { syncBytesWritten?: number; syncBytesBasis?: "growth" }): number {
  return connection.syncBytesBasis === "growth" ? (connection.syncBytesWritten ?? 0) : 0;
}

export function isProductTransient(code: string | undefined): boolean {
  return code !== undefined && PRODUCT_TRANSIENT_CODES.has(code);
}

/**
 * Is this product waiting out a failure of its own?
 *
 * A product Google rate-limited backs off by itself (`retryAt`), so its
 * siblings on the same account keep their turns and the account is not
 * stopped over one service's limit.
 */
export function productBackingOff(
  connection: { gmail?: ProductTurns; calendar?: ProductTurns; chat?: ProductTurns },
  product: SyncableProduct,
  now: number,
): boolean {
  const retryAt = connection[product]?.retryAt;
  return retryAt !== undefined && retryAt > now;
}

function lastSyncedAtFor(
  connection: {
    gmail?: ProductTurns;
    calendar?: ProductTurns;
    chat?: ProductTurns;
  },
  product: SyncableProduct,
): number | undefined {
  return connection[product]?.lastSyncedAt;
}

/**
 * When the product last had a turn, successful or not.
 *
 * Scheduling reads this; "has it ever synced" keeps reading `lastSyncedAt`. A
 * product that fails every pass would otherwise never stop being the oldest
 * and would take every turn from its siblings (`schema/google.ts`).
 */
export function lastTurnAtFor(
  connection: Parameters<typeof lastSyncedAtFor>[0],
  product: SyncableProduct,
): number | undefined {
  const synced = connection[product]?.lastSyncedAt;
  const attempted = connection[product]?.lastAttemptAt;
  if (synced === undefined) return attempted;
  if (attempted === undefined) return synced;
  return Math.max(synced, attempted);
}

/**
 * The interval in force for a row.
 *
 * A stored value is still honoured where a row has one — rows written before
 * the picker was removed carry 15, 60 or 1440, and silently speeding somebody
 * up to five minutes is a change to their bill's inputs, not a UI cleanup. A
 * row with none runs at the default, which is now the floor, so every account
 * connected from here on is checked every five minutes.
 */
export function syncIntervalMinutesOf(connection: { syncIntervalMinutes?: number }): number {
  const chosen = connection.syncIntervalMinutes;
  if (typeof chosen !== "number" || !Number.isFinite(chosen)) {
    return DEFAULT_SYNC_INTERVAL_MINUTES;
  }
  return Math.max(MIN_SYNC_INTERVAL_MINUTES, Math.floor(chosen));
}

/** Products on this row the loop can sync. Empty means there is nothing to poll for. */
export function syncableProductsOf(connection: { products: string[] }): SyncableProduct[] {
  return ENGINE_PRODUCTS.filter((product) => connection.products.includes(product));
}

/**
 * Is this connection due, by the contract the cron is written against:
 * `now >= lastSyncAt + interval`.
 *
 * Derived from `lastSyncAt` rather than read from `nextSyncAt`, on purpose.
 * `nextSyncAt` exists so the sweep can ask an index for candidates instead of
 * reading every connection in the deployment; it is a materialized copy, and a
 * copy is the thing that can be stale. The answer comes from the two facts it
 * was computed from.
 */
export function isDue(
  connection: {
    products: string[];
    gmail?: ProductTurns;
    calendar?: ProductTurns;
    chat?: ProductTurns;
    lastSyncAt?: number;
    syncIntervalMinutes?: number;
    syncCatchUp?: boolean;
    syncFailures?: number;
    nextSyncAt?: number;
    push?: { pending?: { gmail?: number; calendar?: number; chat?: number } };
  },
  now: number,
): boolean {
  /*
    A pass that ran out of pages is due again at once, whatever the interval.
    The interval is how often to *ask whether anything changed*; this
    connection is not asking, it is draining a backlog it has already seen the
    edge of, and every pass makes real progress because the cursor moved to the
    last record walked.
  */
  if (connection.syncCatchUp === true) return true;
  /*
    Google said something changed. When to act on it is `nextSyncAt`, which a
    notification brings forward (`lib/googlePush/pending.ts`) and the sweep's
    index range already enforces; this only says the interval is not the
    reason to wait.
  */
  const pending = connection.push?.pending;
  if (
    pending !== undefined &&
    syncableProductsOf(connection).some(
      (product) => pending[product] !== undefined && !productBackingOff(connection, product, now),
    )
  ) {
    return true;
  }
  const products = syncableProductsOf(connection);
  if (products.length > 0 && products.every((product) => productBackingOff(connection, product, now))) {
    return false;
  }
  /*
    A connection that is failing keeps its own schedule: the failure ladder,
    or a product's retry time, is what `nextSyncAt` holds. Without this the
    interval below counted from the failed turn itself (`lastAttemptAt`), so a
    failure on a long interval was not retried until a full interval later,
    whatever the ladder said. Once that schedule has come, the connection is due.
  */
  const failing =
    (connection.syncFailures ?? 0) > 0 ||
    ENGINE_PRODUCTS.some((product) => connection[product]?.retryAt !== undefined);
  if (failing && connection.nextSyncAt !== undefined) return now >= connection.nextSyncAt;
  const completedAt = products.map((product) => lastTurnAtFor(connection, product));
  // A product newly added to an already-running Google account has never had
  // a chance to establish its own cursor. The account's recent Gmail pass
  // must not make that new Chat product look current.
  if (
    completedAt.length > 1 &&
    completedAt.some((at) => at !== undefined) &&
    completedAt.some((at) => at === undefined)
  ) {
    return true;
  }
  if (completedAt.length === 0) return false;
  if (completedAt.every((at) => at === undefined)) {
    if (connection.lastSyncAt === undefined) return true;
    return now >= connection.lastSyncAt + syncIntervalMinutesOf(connection) * 60_000;
  }
  return now >= Math.min(...(completedAt as number[])) + syncIntervalMinutesOf(connection) * 60_000;
}

/** The schedule as the console reads it. One implementation, two readers. */
export function syncStatusOf(connection: Doc<"googleConnections">): {
  intervalMinutes: number;
  everSynced: boolean;
  cursorReady: boolean;
  catchingUp: boolean;
  lastAttemptAt?: number;
  nextDueAt?: number;
  lastFailureAt?: number;
  lastFailureCode?: string;
  lastFailure?: string;
} {
  const intervalMinutes = syncIntervalMinutesOf(connection);
  const products = syncableProductsOf(connection);
  const productLastSyncedAt = products.map((product) =>
    lastSyncedAtFor(connection, product),
  );
  return {
    intervalMinutes,
    /* A successful provider read, not merely a connected grant. */
    everSynced: productLastSyncedAt.some((at) => at !== undefined),
    /* Gmail has an explicit history cursor. Chat's successful first pass
       establishes its per-space baselines, including the valid zero-space case. */
    cursorReady:
      connection.gmail?.historyId !== undefined ||
      connection.calendar?.syncToken !== undefined ||
      connection.calendar?.lastSyncedAt !== undefined ||
      connection.chat?.lastSyncedAt !== undefined,
    catchingUp: connection.syncCatchUp === true,
    lastAttemptAt: connection.lastSyncAt,
    nextDueAt:
      connection.disconnectedAt !== undefined
        ? undefined
        : (connection.nextSyncAt ??
          (connection.lastSyncAt === undefined
            ? undefined
            : connection.lastSyncAt + intervalMinutes * 60_000)),
    lastFailureAt: connection.lastSyncFailureAt,
    lastFailureCode: connection.lastSyncFailureCode,
    lastFailure: connection.lastSyncFailure,
  };
}

/**
 * Which product one claimed pass syncs. One account owns one claim, but each
 * product owns its own cursor: a product Google has just pushed goes first,
 * then the one whose last turn is oldest, so a Gmail pass cannot starve Chat on
 * a row that carries both grants. A turn is a success or a failure: a product
 * that fails every pass still goes to the back of the line. A missing
 * timestamp wins, which lets a newly-added product establish its baseline
 * before the already-running sibling is polled again.
 */
export function nextProductToSync<P extends SyncableProduct>(
  connection: Parameters<typeof lastSyncedAtFor>[0] & {
    push?: { pending?: Partial<Record<SyncableProduct, number>> };
  },
  candidates: readonly P[],
  now: number,
): P | undefined {
  // A product waiting out its own backoff has no turn, pushed or not.
  const products = candidates.filter((product) => !productBackingOff(connection, product, now));
  if (products.length === 0) return undefined;
  const pushed = products.filter((product) => connection.push?.pending?.[product] !== undefined);
  const last = (product: P) => lastTurnAtFor(connection, product) ?? Number.NEGATIVE_INFINITY;
  return [...(pushed.length > 0 ? pushed : products)].sort((left, right) => last(left) - last(right))[0]!;
}
