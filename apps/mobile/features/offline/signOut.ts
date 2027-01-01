import { changesWaiting } from "./changes/changeStore";
import { forgetQueue, queuedCount } from "../feedback/queue";
import { spooledAudioCounts } from "../recordings";
import { meetings } from "../meetings/controller";
import { unsavedMeetings } from "../meetings/unsaved";
import { forgetLocalCopies, unsentOnDevice, withDeadline, type ForgetResult } from "./forget";
import type { OutboxCounts } from "./outbox";
import type { SignOutLosses } from "./signOutCopy";
import { openStore } from "./store";

/**
 * What the console's own Sign out counts and clears, and deleting the account
 * clears with it.
 *
 * Beside `forget.ts` and not in it, because the other ways out of an account
 * (`auth/useSwitchAccount.ts`, `admin/StaffOnly.web.tsx`) never show a
 * question, so what this adds is not theirs.
 */

/**
 * Everything signing out would delete. `changesHere` is the open workspace's
 * own live count, or null when it has none yet and the store's is used.
 *
 * Every count is bounded like the clear is, so a store that never answers
 * cannot hold the button. A failed listing contributes nothing, but once
 * a property queue is known, an unreadable one still warrants a warning.
 */
export async function signOutLosses(open: {
  contextId: string | null;
  changesHere: OutboxCounts;
}): Promise<SignOutLosses> {
  // If reads time out after listing, preserve a warning for known queues.
  const unmeasured = { pending: 0, conflicted: 0 };
  const [elsewhere, unsaved, reports, fields] = await Promise.all([
    unsentOnDevice(open.contextId),
    quietly(async () => unsavedMeetings(openStore(), meetings.getSnapshot().records), new Set<string>(), "the count of meetings"),
    quietly(queuedCount, 0, "the count of feedback reports"),
    quietly(() => changesWaiting(openStore(), (count) => { unmeasured.pending = count; }), unmeasured, "the count of waiting properties"),
  ]);
  const { changesHere } = open;
  return {
    changes: {
      pending: changesHere.pending + elsewhere.pending + fields.pending,
      conflicted: changesHere.conflicted + elsewhere.conflicted + fields.conflicted,
      rejected: changesHere.rejected + elsewhere.rejected,
    },
    meetings: unsaved.size,
    meetingAudio: audioOutside(unsaved),
    reports,
  };
}

/**
 * Meetings with audio on this phone, less the ones already counted as unsaved.
 * Every kept chunk counts, one the drain has set aside included: it is the
 * person's audio and it goes with the rest. A spool that cannot be read
 * answers zero, as the other counts do.
 */
function audioOutside(unsaved: ReadonlySet<string>): number {
  try {
    return Object.entries(spooledAudioCounts()).filter(([id, counts]) => counts.kept > 0 && !unsaved.has(id)).length;
  } catch {
    return 0;
  }
}

async function quietly<T>(count: () => Promise<T>, nothing: T, what: string): Promise<T> {
  try {
    return await withDeadline(count(), what, () => nothing);
  } catch {
    return nothing;
  }
}

/** Clear this device for a sign-out: the local copies and the waiting reports, and say how both went. */
export async function forgetForSignOut(): Promise<ForgetResult> {
  // Started together: each ends its own session before it yields, so nothing
  // is sent or written back while the other is still clearing.
  const [copies, reports] = await Promise.all([forgetLocalCopies(), forgetReports()]);
  return worse(copies, reports);
}

/**
 * The waiting reports alone. Called again once the session has really ended:
 * offline that can be long after the press, with the app still open.
 */
export async function forgetReports(): Promise<ForgetResult> {
  return withDeadline(clearReports(), "feedback reports", () => ({ verdict: "unmeasured" }));
}

async function clearReports(): Promise<ForgetResult> {
  try {
    const { left } = await forgetQueue();
    if (left === 0) return { verdict: "cleared" };
    console.warn("[offline] sign-out: the waiting feedback reports could not be removed from this device");
    return { verdict: "left-behind" };
  } catch {
    console.warn("[offline] sign-out: the waiting feedback reports could not be checked on this device");
    return { verdict: "unmeasured" };
  }
}

const RANK = { cleared: 0, unmeasured: 1, "left-behind": 2 } as const;

function worse(a: ForgetResult, b: ForgetResult): ForgetResult {
  return RANK[b.verdict] > RANK[a.verdict] ? b : a;
}
