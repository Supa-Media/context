import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "../../_generated/api";
import {
  MINUTE,
  enableMailSync,
  patchConnection,
  readConnection,
  scenario,
  sweep,
} from "./fixtures.helpers";

/*
 * Two rules about the wait after a pass that did not sync.
 *
 * A FAILURE waits its failure ladder (fifteen minutes, doubling, capped at six
 * hours) plus a per-connection spread, whatever the owner's interval is. The
 * interval used to be a floor on it, so a connection on a 24-hour interval
 * waited a day after its first failure; and the sweep then also counted the
 * interval from the failed turn, so even the ladder's own retry was late.
 *
 * A SKIP says why and keeps the push mark that says mail is waiting, and it
 * takes the normal interval, not the ladder. The mark is what lets the stalled
 * alert see a mailbox that keeps skipping, so the mark must survive a skip and
 * the skip must not turn into a loop.
 */

const BASE = Date.UTC(2026, 10, 28, 17, 0);

beforeEach(() => {
  enableMailSync();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(BASE);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a failure waits its ladder, not the owner's interval", () => {
  test("on a 24-hour interval, the first retry is fifteen minutes out, plus spread", async () => {
    const { t, connectionId } = await scenario();
    await patchConnection(t, connectionId, { syncIntervalMinutes: 1440 });
    await t.mutation(internal.functions.googleSync.recordGoogleForwardSyncPass, {
      connectionId,
      status: "failed",
      errorCode: "GOOGLE_UNAVAILABLE",
      error: "Google did not answer reliably.",
    });
    const row = await readConnection(t, connectionId);
    const wait = row.nextSyncAt! - row.lastSyncAt!;
    expect(wait).toBeGreaterThanOrEqual(15 * MINUTE);
    expect(wait).toBeLessThan(16 * MINUTE);
  });

  test("the sweep takes the retry when the ladder says so, not a day later", async () => {
    const { t, connectionId } = await scenario();
    await patchConnection(t, connectionId, { syncIntervalMinutes: 1440 });
    await t.mutation(internal.functions.googleSync.recordGoogleForwardSyncPass, {
      connectionId,
      status: "failed",
      errorCode: "GOOGLE_UNAVAILABLE",
      error: "Google did not answer reliably.",
    });
    // Not yet: the ladder has not run out.
    expect((await sweep(t)).started).toBe(0);
    // Sixteen minutes on, the ladder is up. The interval (a day) has not passed.
    vi.setSystemTime(BASE + 16 * MINUTE);
    expect((await sweep(t)).started).toBe(1);
  });

  test("a failure on the default five-minute interval still waits the ladder, not five minutes", async () => {
    const { t, connectionId } = await scenario();
    await patchConnection(t, connectionId, { syncIntervalMinutes: 5 });
    await t.mutation(internal.functions.googleSync.recordGoogleForwardSyncPass, {
      connectionId,
      status: "failed",
      errorCode: "GOOGLE_UNAVAILABLE",
      error: "Google did not answer reliably.",
    });
    vi.setSystemTime(BASE + 10 * MINUTE);
    expect((await sweep(t)).started).toBe(0);
  });
});

describe("a skipped pass says why, keeps its mark, and does not spin", () => {
  test("the push mark survives, the reason lands on the row and the product, and lastSyncAt does not move", async () => {
    const { t, connectionId } = await scenario();
    await patchConnection(t, connectionId, { push: { pending: { gmail: BASE }, lastPushAt: BASE } });
    await t.mutation(internal.functions.googleSync.recordGoogleForwardSyncPass, {
      connectionId,
      product: "gmail",
      status: "skipped",
      errorCode: "GOOGLE_AI_ACCESS_NEEDED",
    });
    const row = await readConnection(t, connectionId);
    expect(row.push?.pending?.gmail).toBe(BASE);
    expect(row.lastSyncFailureCode).toBe("GOOGLE_AI_ACCESS_NEEDED");
    expect(row.lastSyncFailureAt).toBe(BASE);
    expect(row.gmail?.lastFailureCode).toBe("GOOGLE_AI_ACCESS_NEEDED");
    expect(row.gmail?.lastAttemptAt).toBe(BASE);
    expect(row.lastSyncAt).toBeUndefined();
    expect(row.syncStartedAt).toBeUndefined();
  });

  test("the next look is on the normal interval, not a hot loop, and then it is taken", async () => {
    const { t, connectionId } = await scenario();
    await patchConnection(t, connectionId, { push: { pending: { gmail: BASE }, lastPushAt: BASE } });
    await t.mutation(internal.functions.googleSync.recordGoogleForwardSyncPass, {
      connectionId,
      product: "gmail",
      status: "skipped",
      errorCode: "GOOGLE_AI_ACCESS_NEEDED",
    });
    const row = await readConnection(t, connectionId);
    expect(row.nextSyncAt).toBe(BASE + 5 * MINUTE);
    // Still marked, but not due: the sweep does not claim it on every tick.
    expect((await sweep(t)).started).toBe(0);
    vi.setSystemTime(BASE + 5 * MINUTE);
    expect((await sweep(t)).started).toBe(1);
  });

  test("a skip after a rate limit is not read as a spent backoff, so a push does not pull it into another skip", async () => {
    const { t, connectionId } = await scenario();
    const row0 = await readConnection(t, connectionId);
    await patchConnection(t, connectionId, {
      push: { gmail: { address: "person@example.invalid" }, pending: { gmail: BASE }, lastPushAt: BASE },
      gmail: { ...row0.gmail!, lastFailureReason: "rateLimitExceeded", lastFailureCode: "GOOGLE_RATE_LIMITED" },
    });
    await t.mutation(internal.functions.googleSync.recordGoogleForwardSyncPass, {
      connectionId,
      product: "gmail",
      status: "skipped",
      errorCode: "GOOGLE_AI_ACCESS_NEEDED",
    });
    expect((await readConnection(t, connectionId)).gmail?.lastFailureReason).toBeUndefined();
    vi.setSystemTime(BASE + MINUTE);
    await t.mutation(internal.functions.googlePush.pokeFromPubsub, { gmailAddress: "person@example.invalid" });
    expect((await readConnection(t, connectionId)).nextSyncAt).toBe(BASE + 5 * MINUTE);
    expect((await sweep(t)).started).toBe(0);
  });

  test("a skip without a product still records the row's reason", async () => {
    const { t, connectionId } = await scenario();
    await t.mutation(internal.functions.googleSync.recordGoogleForwardSyncPass, {
      connectionId,
      status: "skipped",
      errorCode: "GOOGLE_RECONNECT_REQUIRED",
    });
    const row = await readConnection(t, connectionId);
    expect(row.lastSyncFailureCode).toBe("GOOGLE_RECONNECT_REQUIRED");
    expect(row.lastSyncAt).toBeUndefined();
  });
});
