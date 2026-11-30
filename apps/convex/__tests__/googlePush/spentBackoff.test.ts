import { beforeEach, describe, expect, test } from "vitest";
import { internal } from "../../_generated/api";
import type { Doc } from "../../_generated/dataModel";
import { PUSH_MIN_GAP_MS, spentRetryableBackoff } from "../../functions/lib/googlePush/pending";
import { turnOnFlagFor } from "../featureFlags.helpers";
import { MAIL_IN_NOTES_FLAG } from "../../functions/lib/googleSync/mailCopy";
import { MINUTE, enableMailSync, patchConnection, readConnection, scenario } from "../googleSyncLoop/fixtures.helpers";

/**
 * A Gmail connection whose backoff was spent on a rate limit, or on the
 * body-already-read bug, must come due when Google pushes a notification. A
 * push used to return early (its mark was already set and no pass had claimed
 * it) and kept the six-hour `nextSyncAt` of the failed pass, so two busy
 * mailboxes had no Gmail copy pass from 2026-11-29 00:00Z.
 *
 * SABOTAGE RECORD
 *   `markPushPending` without the `spentRetryableBackoff` bypass (the pre-fix
 *   code) -> "the row due on push" failed: nextSyncAt stayed six hours out and
 *   the sweep started no pass.
 *   `spentRetryableBackoff` returning true for daily limits -> the daily-limit
 *   checks failed.
 */

const HOUR = 60 * MINUTE;

/** The row as production held it: health error, body-already-read failure, a spent rate-limit retryAt. */
function stuckRow(now: number): Record<string, unknown> {
  return {
    health: "error",
    errorCode: "GOOGLE_SYNC_FAILED",
    lastError: "TypeError: body already read",
    lastSyncFailureCode: "GOOGLE_SYNC_FAILED",
    lastSyncFailure: "TypeError: body already read",
    lastSyncAt: now - 10 * MINUTE,
    nextSyncAt: now + 6 * HOUR,
    syncStartedAt: now - HOUR,
    syncFailures: 3,
    push: { gmail: { address: "person@example.invalid" }, pending: { gmail: now - 30 * MINUTE }, lastPushAt: now - 30 * MINUTE },
  };
}

async function stick(t: Parameters<typeof readConnection>[0], connectionId: Parameters<typeof readConnection>[1], gmail: Record<string, unknown>, now: number, extra: Record<string, unknown> = {}) {
  const row = await readConnection(t, connectionId);
  await patchConnection(t, connectionId, {
    ...stuckRow(now),
    ...extra,
    gmail: {
      ...row.gmail!,
      failures: 26,
      lastFailureCode: "GOOGLE_SYNC_FAILED",
      lastFailure: "TypeError: body already read",
      lastFailureCall: "messagesGet",
      ...gmail,
    },
  });
}

async function look(t: Parameters<typeof readConnection>[0]) {
  return await t.mutation(internal.functions.mailCopy.startFlagged, {});
}

async function push(t: Parameters<typeof readConnection>[0]) {
  await t.mutation(internal.functions.googlePush.pokeFromPubsub, { gmailAddress: "person@example.invalid" });
}

describe("a spent retryable backoff clears on the next push", () => {
  beforeEach(() => enableMailSync());

  test("the row described by production is due on push, and the sweep claims it", async () => {
    const { t, owner, connectionId } = await scenario();
    await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, owner);
    const now = Date.now();
    await stick(t, connectionId, { failures: 26, lastFailureReason: "rateLimitExceeded", retryAt: now - 5 * MINUTE }, now);
    expect(await look(t)).toEqual({ started: 0 });

    await push(t);
    const after = await readConnection(t, connectionId);
    expect(after.nextSyncAt).toBeLessThanOrEqual(Date.now() + PUSH_MIN_GAP_MS);
    expect(after.gmail?.retryAt).toBeUndefined();
    expect(after.gmail?.failures).toBe(26);
    expect(after.gmail?.lastFailureReason).toBe("rateLimitExceeded");
    expect(await look(t)).toEqual({ started: 1 });
  });

  test("a rate-limit retryAt still in the future keeps the backoff", async () => {
    const { t, connectionId } = await scenario();
    const now = Date.now();
    await stick(t, connectionId, { lastFailureReason: "rateLimitExceeded", retryAt: now + 20 * MINUTE }, now);
    await push(t);
    const after = await readConnection(t, connectionId);
    expect(after.nextSyncAt).toBe(now + 6 * HOUR);
    expect(after.gmail?.retryAt).toBeGreaterThan(Date.now());
  });

  test("a daily limit keeps the backoff", async () => {
    const { t, connectionId } = await scenario();
    const now = Date.now();
    await stick(t, connectionId, { lastFailureReason: "dailyLimitExceeded", retryAt: now - 5 * MINUTE }, now, {
      lastSyncFailure: "TypeError: body already read",
    });
    await push(t);
    const after = await readConnection(t, connectionId);
    expect(after.nextSyncAt).toBe(now + 6 * HOUR);
    expect(after.gmail?.retryAt).toBeDefined();
  });

  test("an unrelated GOOGLE_SYNC_FAILED keeps the backoff", async () => {
    const { t, connectionId } = await scenario();
    const now = Date.now();
    await stick(t, connectionId, { lastFailureReason: undefined, retryAt: undefined }, now, {
      lastSyncFailure: "Gmail answered messages.get with 500",
      lastError: "Gmail answered messages.get with 500",
    });
    await push(t);
    expect((await readConnection(t, connectionId)).nextSyncAt).toBe(now + 6 * HOUR);
  });

  test("a connection that needs reconnecting keeps its backoff", async () => {
    const { t, connectionId } = await scenario();
    const now = Date.now();
    await stick(t, connectionId, { lastFailureReason: "rateLimitExceeded", retryAt: now - 5 * MINUTE }, now, {
      health: "reconnect_required",
    });
    await push(t);
    expect((await readConnection(t, connectionId)).nextSyncAt).toBe(now + 6 * HOUR);
  });
});

describe("spentRetryableBackoff", () => {
  const now = Date.parse("2026-11-29T12:00:00.000Z");
  const base = (overrides: Record<string, unknown>) =>
    ({
      products: ["gmail"],
      health: "error",
      syncFailures: 3,
      gmail: { scopes: [], lastFailureReason: "rateLimitExceeded", ...overrides },
      ...{},
    }) as unknown as Doc<"googleConnections">;

  test("true for a rate limit whose retryAt is spent or absent", () => {
    expect(spentRetryableBackoff(base({ retryAt: now - 1 }), "gmail", now)).toBe(true);
    expect(spentRetryableBackoff(base({}), "gmail", now)).toBe(true);
  });

  test("true for the body-already-read failure with no reason", () => {
    const row = {
      products: ["gmail"],
      health: "error",
      lastSyncFailureCode: "GOOGLE_SYNC_FAILED",
      lastSyncFailure: "TypeError: body already read",
      gmail: { scopes: [] },
    } as unknown as Doc<"googleConnections">;
    expect(spentRetryableBackoff(row, "gmail", now)).toBe(true);
  });

  test("false for a daily or quota limit, a future retryAt, reconnect, and disconnected rows", () => {
    expect(spentRetryableBackoff(base({ lastFailureReason: "dailyLimitExceeded" }), "gmail", now)).toBe(false);
    expect(spentRetryableBackoff(base({ lastFailureReason: "quotaExceeded" }), "gmail", now)).toBe(false);
    expect(spentRetryableBackoff(base({ retryAt: now + 1 }), "gmail", now)).toBe(false);
    expect(spentRetryableBackoff({ ...base({}), health: "reconnect_required" } as Doc<"googleConnections">, "gmail", now)).toBe(false);
    expect(spentRetryableBackoff({ ...base({}), disconnectedAt: now - 1 } as unknown as Doc<"googleConnections">, "gmail", now)).toBe(false);
  });
});
