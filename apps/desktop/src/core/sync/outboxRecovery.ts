/**
 * The queue's second chances: a finalize the gateway keeps refusing, and a
 * meeting an older build parked for the wrong reason. Pure, like `outbox.ts`.
 */

import { checkFinalizeTimeout } from "../contract.ts";
import { pendingFor, queueWrite } from "./outbox.ts";
import type { Outbox, OutboxEntry } from "./outbox.ts";

/**
 * Try again what an earlier build parked without knowing who refused it.
 *
 * Until 2026-12-24 a hotel sign-in page's 403 parked a meeting for good. Those
 * entries kept only "gateway answered 403", with no sentence after it, and so
 * did every refusal of the builds that dropped the gateway's sentence. One more
 * try tells them apart: a real refusal parks again and says why, so this never
 * picks the same entry twice.
 */
export function retryUnexplained(outbox: Outbox, now: number): Outbox {
  const unexplained = (entry: OutboxEntry) =>
    entry.state === "parked" && /^gateway answered \d{3}$/.test(entry.parked?.message ?? "");
  if (!outbox.entries.some(unexplained)) return outbox;
  return {
    ...outbox,
    entries: outbox.entries.map((entry) =>
      unexplained(entry)
        ? { ...entry, state: "pending" as const, parked: undefined, attempts: 0, nextAttemptAt: now }
        : entry,
    ),
  };
}

/**
 * Act on every `finalize` the gateway has gone on refusing, per
 * `checkFinalizeTimeout` — the pure rule this function is glue around.
 *
 * Called on a drain tick and once on launch, both with the same function.
 *
 * The rule is asked about `refusedAt`, not the meeting's own `endedAt`.
 * `endedAt` counted a night with no network as a finalize that was stuck: the
 * meeting was marked failed before it had been sent once, its `session` entry
 * was replaced by the bare `fail`, and the gateway was left with an untitled
 * meeting and no note.
 *
 * **`retry`** forces the entry back to `pending` with its backoff cleared, so
 * the very next drain sends it again.
 *
 * **`fail`** needs two more things. The retry was answered, so time offline
 * after it does not count either. And nothing else of the meeting is waiting,
 * so the `session` write that carries the `fail` cannot take the place of one
 * that was never sent. The finalize is then dropped: a person pressing Retry
 * queues a fresh one through `end()`.
 */
export function recoverStaleFinalize(
  outbox: Outbox,
  now: number,
  options: { timeoutMs?: number } = {},
): Outbox {
  let next = outbox;
  for (const entry of outbox.entries) {
    if (entry.kind !== "finalize") continue;
    // The console's finalize names no end: the page that queued it watches it.
    if (typeof entry.body["endedAt"] !== "string") continue;
    // An entry parked by a build that did not keep `refusedAt` says when in `parked`.
    const refusedAt = entry.refusedAt ?? entry.parked?.noticedAt;
    if (typeof refusedAt !== "number" || !Number.isFinite(refusedAt)) continue;
    const outcome = checkFinalizeTimeout(
      { state: "finalizing", endedAt: new Date(refusedAt).toISOString() },
      now,
      { timeoutMs: options.timeoutMs, retriedAt: entry.retriedAt ?? null },
    );

    if (outcome.action === "none") continue;

    if (outcome.action === "retry") {
      next = {
        ...next,
        entries: next.entries.map((candidate) =>
          candidate.id === entry.id
            ? {
                ...candidate,
                retriedAt: now,
                answeredAt: undefined,
                state: "pending" as const,
                parked: undefined,
                nextAttemptAt: now,
                attempts: 0,
              }
            : candidate,
        ),
      };
      continue;
    }

    if (typeof entry.answeredAt !== "number" || pendingFor(next, entry.sessionId).length > 1) continue;
    next = queueWrite(next, {
      sessionId: entry.sessionId,
      kind: "session",
      context: entry.context,
      body: {
        id: entry.sessionId,
        events: [{ type: "fail", at: new Date(now).toISOString(), reason: outcome.reason }],
      },
      now,
    });
    next = { ...next, entries: next.entries.filter((candidate) => candidate.id !== entry.id) };
  }
  return next;
}
