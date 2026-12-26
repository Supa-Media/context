/**
 * What the queue does with a finalize that never clears, and with meetings an
 * older build parked for the wrong reason (`core/sync/outboxRecovery.ts`).
 *
 * ## Sabotage record
 *
 * `recoverStaleFinalize`'s own sabotage, against the owner's "stuck on
 * Finalizing for two hours" bug report:
 *
 *   the `retry` branch removed (every stale sighting goes straight to fail)   4
 *   the stale finalize entry not dropped after a `fail` is queued for it      1
 *
 * The clock starting at the gateway's refusal (2026-12-24), each 1 or more:
 *
 *   the clock back on the meeting's own `endedAt`
 *   a fail queued while other writes of the meeting still wait
 *   a fail without an answer to the retry
 *   `reconcileDrain` leaving out what the drain queued
 *   `updatedAt` allowed to repeat within a millisecond
 */

import { ERRORS } from "@context/meetings/protocol";
import { FINALIZE_TIMEOUT_MS } from "@context/meetings/recovery";
import { applyDrain, emptyOutbox, nextDrain, normalizeOutbox, queueWrite, reconcileDrain } from "../src/core/sync/outbox.ts";
import { recoverStaleFinalize, retryUnexplained } from "../src/core/sync/outboxRecovery.ts";
import { newMeetingId } from "@context/meetings";

export function runOutboxRecoveryChecks(check) {
  const sessionId = newMeetingId();

  // -- a stuck finalize is not left stuck forever -----------------------------
  //
  // The pure rule (`checkFinalizeTimeout`, `packages/meetings/src/recovery.js`)
  // is tested with its own fake clock in `packages/meetings/test/recovery.test.mjs`.
  // What is checked here is the glue: that a stale `finalize` entry in *this*
  // queue is retried once and then turned into a queued `fail`, never simply
  // read again forever.
  {
    const endedAt = "2026-09-07T10:00:00.000Z";
    const T0 = Date.parse(endedAt);
    const refusal = { ok: false, code: ERRORS.conflict, message: "409: no", retryable: true, byGateway: true };
    const refused = (outbox, at) => applyDrain(outbox, `${sessionId}:finalize`, refusal, at);
    const queued = queueWrite(emptyOutbox(), {
      sessionId,
      kind: "finalize",
      body: { sessionId, endedAt },
      now: T0,
    });
    const finalizing = refused(queued, T0);

    check(
      "A MEETING ENDED OFFLINE IS NEVER FAILED FOR THE TIME IT WAITED",
      (() => {
        const offline = { ok: false, code: ERRORS.unavailable, message: "the network is unreachable", retryable: true };
        let outbox = queued;
        for (let at = T0; at < T0 + FINALIZE_TIMEOUT_MS * 6; at += FINALIZE_TIMEOUT_MS / 2) {
          outbox = recoverStaleFinalize(applyDrain(outbox, `${sessionId}:finalize`, offline, at), at);
        }
        return outbox.entries.length === 1 && outbox.entries[0].kind === "finalize" && outbox.entries[0].retriedAt === undefined;
      })(),
    );
    check(
      "...nor for time offline after its one retry",
      recoverStaleFinalize(recoverStaleFinalize(finalizing, T0 + FINALIZE_TIMEOUT_MS), T0 + FINALIZE_TIMEOUT_MS * 9).entries[0]?.kind === "finalize",
    );
    check(
      "A FAIL NEVER TAKES THE PLACE OF A SESSION THAT WAS NOT SENT",
      (() => {
        const whole = queueWrite(finalizing, { sessionId, kind: "session", body: { id: sessionId, title: "Planning" }, now: T0 });
        const once = refused(recoverStaleFinalize(whole, T0 + FINALIZE_TIMEOUT_MS), T0 + FINALIZE_TIMEOUT_MS);
        const twice = recoverStaleFinalize(once, T0 + FINALIZE_TIMEOUT_MS * 2);
        return twice.entries.length === 2 && twice.entries.some((entry) => entry.body.title === "Planning");
      })(),
    );
    check(
      "a fail queued by a drain survives a queue that moved meanwhile",
      (() => {
        const before = refused(recoverStaleFinalize(finalizing, T0 + FINALIZE_TIMEOUT_MS), T0 + FINALIZE_TIMEOUT_MS);
        const drained = recoverStaleFinalize(before, T0 + FINALIZE_TIMEOUT_MS * 2);
        const live = queueWrite(before, { sessionId: newMeetingId(), kind: "notes", body: { markdown: "x" }, now: T0 });
        const after = reconcileDrain(before, drained, live);
        return after.entries.length === 2 && after.entries.some((entry) => entry.body.events?.[0]?.type === "fail");
      })(),
    );
    check(
      "a write in the same millisecond as the one in flight is not taken for it",
      (() => {
        const before = queueWrite(emptyOutbox(), { sessionId, kind: "notes", body: { markdown: "a" }, now: T0 });
        const live = queueWrite(before, { sessionId, kind: "notes", body: { markdown: "ab" }, now: T0 });
        return reconcileDrain(before, emptyOutbox(), live).entries[0]?.body.markdown === "ab";
      })(),
    );
    {
      const parkedWith = (message) => ({
        version: 1,
        entries: [{ ...queued.entries[0], state: "parked", attempts: 1, parked: { code: ERRORS.forbidden, message, noticedAt: T0 } }],
      });
      const freed = retryUnexplained(parkedWith("gateway answered 403"), T0 + 5).entries[0];
      check(
        "a meeting an older build parked on a sign-in page is tried again",
        freed.state === "pending" && freed.parked === undefined && freed.nextAttemptAt === T0 + 5,
      );
      check(
        "...and one the gateway explained stays parked",
        retryUnexplained(parkedWith("403: this grant cannot write"), T0 + 5).entries[0].state === "parked",
      );
    }

    check(
      "a finalize entry well within the bound is left alone",
      recoverStaleFinalize(finalizing, T0 + 1_000).entries[0].retriedAt === undefined,
    );

    const retried = recoverStaleFinalize(finalizing, T0 + FINALIZE_TIMEOUT_MS);
    check(
      "at the bound, the entry is stamped retried and put back at the front of the queue",
      retried.entries.length === 1 &&
        retried.entries[0].retriedAt === T0 + FINALIZE_TIMEOUT_MS &&
        retried.entries[0].state === "pending" &&
        retried.entries[0].nextAttemptAt === T0 + FINALIZE_TIMEOUT_MS &&
        retried.entries[0].attempts === 0,
    );
    check(
      "...and it is still the one entry nextDrain offers",
      nextDrain(retried, T0 + FINALIZE_TIMEOUT_MS)?.kind === "finalize",
    );

    check(
      "asking again well inside the retry's own window changes nothing further",
      recoverStaleFinalize(retried, T0 + FINALIZE_TIMEOUT_MS + 1_000).entries[0].retriedAt ===
        T0 + FINALIZE_TIMEOUT_MS,
    );

    const failedAt = T0 + FINALIZE_TIMEOUT_MS * 2;
    const answered = refused(retried, T0 + FINALIZE_TIMEOUT_MS);
    const failed = recoverStaleFinalize(answered, failedAt);
    check(
      "a full timeout window past the retry, the stale finalize is dropped",
      !failed.entries.some((entry) => entry.kind === "finalize"),
    );
    const failEntry = failed.entries.find((entry) => entry.kind === "session");
    check(
      "...and a `session` write carrying a `fail` event is queued in its place",
      failEntry !== undefined &&
        Array.isArray(failEntry.body.events) &&
        failEntry.body.events[0]?.type === "fail" &&
        failEntry.body.events[0]?.at === new Date(failedAt).toISOString() &&
        typeof failEntry.body.events[0]?.reason === "string",
    );
    check(
      "...addressed to the same context the finalize was, so a shared workspace's meeting fails there too",
      (() => {
        const addressed = queueWrite(emptyOutbox(), {
          sessionId,
          kind: "finalize",
          body: { sessionId, endedAt },
          context: "acme",
          now: T0,
        });
        const afterRetry = refused(recoverStaleFinalize(refused(addressed, T0), T0 + FINALIZE_TIMEOUT_MS), T0 + FINALIZE_TIMEOUT_MS);
        const afterFail = recoverStaleFinalize(afterRetry, T0 + FINALIZE_TIMEOUT_MS * 2);
        return afterFail.entries.find((entry) => entry.kind === "session")?.context === "acme";
      })(),
    );
    check(
      "a session already failed is not asked to fail again on a later pass",
      recoverStaleFinalize(failed, failedAt + FINALIZE_TIMEOUT_MS * 10).entries.length ===
        failed.entries.length,
    );

    /*
      "Retry once" has to survive the process, or a machine that crashes inside
      the retry window grants a fresh retry on every launch and never reaches
      the failure this exists to produce. `retriedAt` rides on the entry, and
      the entry is JSON on disk, so this is the round trip `main/index.ts`
      actually performs on launch — write, read back through `normalizeOutbox`,
      recover.
    */
    check(
      "the one retry survives a restart: it is on the entry, and the entry is on disk",
      (() => {
        const onDisk = normalizeOutbox(JSON.parse(JSON.stringify(answered)));
        if (onDisk.entries[0]?.retriedAt !== T0 + FINALIZE_TIMEOUT_MS) return false;
        const afterRelaunch = recoverStaleFinalize(onDisk, T0 + FINALIZE_TIMEOUT_MS * 2);
        // Failed, not retried a second time — which is what a lost `retriedAt`
        // would have produced, forever, one relaunch at a time.
        return (
          !afterRelaunch.entries.some((entry) => entry.kind === "finalize") &&
          afterRelaunch.entries.some((entry) => entry.kind === "session")
        );
      })(),
    );

    check(
      "a finalize parked on a refusal nobody looked at is recovered too, rather than parked forever",
      (() => {
        const parked = {
          ...queued,
          entries: queued.entries.map((entry) => ({
            ...entry,
            state: "parked",
            parked: { code: ERRORS.invalid, message: "nobody has looked at this", noticedAt: T0 },
          })),
        };
        const once = recoverStaleFinalize(parked, T0 + FINALIZE_TIMEOUT_MS);
        const twice = recoverStaleFinalize(refused(once, T0 + FINALIZE_TIMEOUT_MS), T0 + FINALIZE_TIMEOUT_MS * 2);
        return (
          once.entries[0]?.state === "pending" &&
          !twice.entries.some((entry) => entry.kind === "finalize") &&
          twice.entries.some((entry) => entry.kind === "session")
        );
      })(),
    );

    check(
      "a finalize entry with no endedAt at all is left alone rather than failed for the wrong reason",
      (() => {
        const noEndedAt = queueWrite(emptyOutbox(), {
          sessionId,
          kind: "finalize",
          body: { sessionId },
          now: T0,
        });
        const after = recoverStaleFinalize(refused(noEndedAt, T0), T0 + FINALIZE_TIMEOUT_MS * 10);
        return after.entries.length === 1 && after.entries[0].kind === "finalize";
      })(),
    );

    check(
      "new content on the finalize entry restarts its own timeout clock",
      (() => {
        const stale = queueWrite(emptyOutbox(), {
          sessionId,
          kind: "finalize",
          body: { sessionId, endedAt },
          now: T0,
        });
        const stamped = recoverStaleFinalize(refused(stale, T0), T0 + FINALIZE_TIMEOUT_MS);
        const laterEndedAt = new Date(T0 + 60_000).toISOString();
        const reQueued = queueWrite(stamped, {
          sessionId,
          kind: "finalize",
          body: { sessionId, endedAt: laterEndedAt },
          now: T0 + FINALIZE_TIMEOUT_MS + 2_000,
        });
        return (
          reQueued.entries[0].retriedAt === undefined &&
          recoverStaleFinalize(reQueued, T0 + FINALIZE_TIMEOUT_MS + 3_000).entries[0].retriedAt ===
            undefined
        );
      })(),
    );

    check(
      "a queue with no finalize entry at all is untouched",
      (() => {
        const onlySession = queueWrite(emptyOutbox(), { sessionId, kind: "session", body: { id: sessionId }, now: T0 });
        return recoverStaleFinalize(onlySession, T0 + FINALIZE_TIMEOUT_MS * 10) === onlySession ||
          recoverStaleFinalize(onlySession, T0 + FINALIZE_TIMEOUT_MS * 10).entries.length === 1;
      })(),
    );
  }
}
