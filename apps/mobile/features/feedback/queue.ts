import { currentAccount } from "../offline/account";
import { currentEpoch } from "../offline/epoch";
import { openStore } from "../offline/store";
import { base64ToBytes, reportCode, type FeedbackDraft } from "./model";
import { endQueueSession, endingsHere, queueSession } from "./queueSession";
import {
  changeReports,
  dropTurns,
  fileOf,
  fileOfCurrent,
  forgetOldReports,
  noteRefused,
  oldReportsOf,
  readReports,
  reportsKey,
  settleOldReports,
  type QueuedReport,
} from "./reportFiles";
import { sendFeedbackReport, type SendResult } from "./transport";

/**
 * Sending a report, and keeping it on this device when it cannot go yet.
 *
 * Three reasons a report waits: the device is offline, the server said it is
 * past the day's limit, or the person pressed "Send later" after a failure.
 * All three put it in the writer's own list (`reportFiles.ts`), which
 * `drainQueue` empties while that account is signed in: when the app starts
 * and whenever the device comes back online. A queued report leaves the list
 * only once the server has taken it, or refused it for good.
 *
 * The limit is the server's (`functions/feedback.ts`): it counts across every
 * device, and this only keeps a report until the time the server named.
 *
 * Signing out deletes what that account has waiting (`forgetQueue`), and
 * nothing here sends, counts or writes back a report deleted that way: see
 * `queueSession.ts`.
 */

/** The old per-device count, before the server kept the limit. Removed on sight. */
const LEGACY_SENT_KEY = "context.feedback.sent.v1";

export type SubmitOutcome =
  | { kind: "sent"; code: string }
  | { kind: "offline" }
  | { kind: "limited" }
  | { kind: "failed" }
  | { kind: "rejected" };

type Listener = (count: number) => void;
const listeners = new Set<Listener>();

/** Told the count for the signed-in account only. */
function tell(account: string, count: number): void {
  if (fileOfCurrent() !== account) return;
  for (const listener of listeners) listener(count);
}

async function change(account: string, under: string, edit: (queue: QueuedReport[]) => QueuedReport[]): Promise<void> {
  const written = await changeReports(account, under, edit);
  if (written !== null) tell(account, written.length);
}

/** Rejects for a report with no writer on record: it is never stored, because it could never be sent. */
export async function enqueue(draft: FeedbackDraft): Promise<void> {
  const account = fileOf(draft.writerId);
  if (account === null) throw new Error("No account to file this report under");
  await keep(account, draft, await queueSession(account));
}

function keep(account: string, draft: FeedbackDraft, session: string): Promise<void> {
  return change(account, session, (queue) => [
    ...queue.filter((item) => item.clientReportId !== draft.clientReportId),
    { ...draft, session },
  ]);
}

export async function discard(clientReportId: string, writerId = currentAccount()): Promise<void> {
  const account = fileOf(writerId);
  if (account === null) return;
  await discardUnder(account, clientReportId, await queueSession(account));
}

function discardUnder(account: string, clientReportId: string, session: string): Promise<void> {
  return change(account, session, (queue) => queue.filter((item) => item.clientReportId !== clientReportId));
}

/** How many of the signed-in account's reports are waiting to go. */
export async function queuedCount(): Promise<number> {
  const account = fileOfCurrent();
  if (account === null) return 0;
  // One that cannot be moved yet is still counted, from where it is.
  await settleOldReports().catch(() => {});
  const session = await queueSession(account);
  const mine = (await readReports(account)).filter((item) => item.session === session);
  const old = await oldReportsOf(account);
  return new Set([...mine, ...old].map((item) => item.clientReportId)).size;
}

export function onQueueChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Delete one account's waiting reports, for signing out and for deleting it.
 * Everybody else's stay. Say whose when the session may already be over.
 *
 * The mark moves first, in this tab before this function yields, so a send
 * already under way stops at its next report and its answer writes nothing
 * back. Moving it and removing the list are separate writes and either one is
 * enough, so one that fails does not undo the other. Answers how many places
 * still hold any; rejects when the store cannot say.
 */
export async function forgetQueue(writerId = currentAccount()): Promise<{ left: number }> {
  const account = fileOf(writerId);
  if (account === null) return { left: 0 };
  const ended = endQueueSession(account);
  dropTurns(account);
  tell(account, 0);
  await ended.catch(() => {});
  // The old name first: whatever was being moved from it lands before the list goes.
  const old = await forgetOldReports(account).catch(() => null);
  await openStore().remove(reportsKey(account)).catch(() => {});
  // A move from the old name can have read it in between, under the new mark.
  // Moving the mark once more makes whatever it wrote count for nothing.
  if (old?.had) await endQueueSession(account).catch(() => {});
  const keys = await openStore().keys();
  const left = keys.filter((key) => key === reportsKey(account)).length;
  if (old === null) throw new Error("Could not check the old feedback queue");
  return { left: left + (old.left ? 1 : 0) };
}

function deliver(draft: FeedbackDraft): Promise<SendResult> {
  return sendFeedbackReport({
    clientReportId: draft.clientReportId,
    writerId: draft.writerId,
    message: draft.message,
    source: draft.source,
    screen: draft.screen,
    errorEventId: draft.errorEventId,
    activity: draft.activity,
    screenshot:
      draft.screenshot === undefined
        ? undefined
        : { data: base64ToBytes(draft.screenshot.base64), contentType: draft.screenshot.contentType },
  });
}

async function holdUntil(account: string, draft: FeedbackDraft, notBefore: number, session: string): Promise<void> {
  await change(account, session, (queue) =>
    queue.some((item) => item.clientReportId === draft.clientReportId)
      ? queue.map((item) => (item.clientReportId === draft.clientReportId ? { ...item, notBefore } : item))
      : [...queue, { ...draft, notBefore, session }],
  );
}

/** Send now if it can go now; otherwise say why, and keep it for its writer if it can go later. */
export async function submit(
  draft: FeedbackDraft,
  { online, now = Date.now() }: { online: boolean; now?: number },
): Promise<SubmitOutcome> {
  if (!online) {
    await enqueue(draft);
    return { kind: "offline" };
  }
  const account = fileOf(draft.writerId);
  // Asked before the send, so an answer that comes back after a sign-out is
  // known to be late. Not waited for: a report can go with no store at all.
  const session = account === null ? null : queueSession(account);
  session?.catch(() => {});
  const result = await deliver(draft);
  switch (result.kind) {
    case "sent":
      if (account !== null) await discardUnder(account, draft.clientReportId, await session!);
      return { kind: "sent", code: reportCode(result.eventId) };
    case "limited":
      if (account !== null) await holdUntil(account, draft, now + result.retryAfterMs, await session!);
      return { kind: "limited" };
    case "rejected":
      if (account !== null) await discardUnder(account, draft.clientReportId, await session!);
      return { kind: "rejected" };
    case "failed":
      return { kind: "failed" };
  }
}

interface Drain {
  /** `endingsHere(account)` when it started. */
  endings: number;
  /** Asked for again while it ran, with the latest `now`. */
  again: number | null;
  done: Promise<void>;
}

const draining = new Map<string, Drain>();

/**
 * Send what the signed-in account has waiting and due, oldest first. A failure
 * stops the run — the rest wait for the next chance; the day's limit holds the
 * report that hit it until the time the server named, and stops the run too.
 * So does that account signing out or being replaced, here or in another tab.
 *
 * One run at a time for an account, except that a run left over from before a
 * sign-out never holds up a later one.
 */
export function drainQueue(now = Date.now()): Promise<void> {
  const account = fileOfCurrent();
  if (account === null) return settleOldReports().catch(() => {});
  const running = draining.get(account);
  if (running !== undefined && running.endings === endingsHere(account)) {
    running.again = now;
    return running.done;
  }
  const drain: Drain = { endings: endingsHere(account), again: null, done: Promise.resolve() };
  draining.set(account, drain);
  drain.done = (async () => {
    let at: number | null = now;
    while (at !== null) {
      drain.again = null;
      // The store could not say what is waiting: send none of it.
      const stopped: Stopped = await sendWaiting(account, at).catch(() => "done" as const);
      // Only a run cut short has left work for whoever asked meanwhile.
      const cut: boolean = stopped === "ended" && drain.endings === endingsHere(account) && fileOfCurrent() === account;
      at = cut ? drain.again : null;
    }
  })().finally(() => {
    if (draining.get(account) === drain) draining.delete(account);
  });
  return drain.done;
}

type Stopped = "done" | "ended";

async function sendWaiting(account: string, now: number): Promise<Stopped> {
  const epoch = currentEpoch();
  const endings = endingsHere(account);
  await openStore().remove(LEGACY_SENT_KEY).catch(() => {});
  await settleOldReports().catch(() => {});
  const session = await queueSession(account);
  const over = async () => {
    const current = await queueSession(account);
    // The rest last: they change at once, and the store took a moment.
    return current !== session || epoch !== currentEpoch() || endings !== endingsHere(account) || fileOfCurrent() !== account;
  };
  const waiting = await readReports(account);
  if (waiting.some((item) => item.session !== session)) await change(account, session, (queue) => queue);
  for (const item of waiting) {
    if (item.session !== session) continue;
    if (item.notBefore !== undefined && item.notBefore > now) continue;
    if (await over()) return "ended";
    const result = await deliver(item);
    if (result.kind === "failed") return (await over()) ? "ended" : "done";
    if (result.kind === "limited") {
      await holdUntil(account, item, now + result.retryAfterMs, session);
      return (await over()) ? "ended" : "done";
    }
    await discardUnder(account, item.clientReportId, session);
    // Nobody was looking: keep a count, so its writer can be told.
    if (result.kind === "rejected" && !(await over())) await noteRefused(account).catch(() => {});
  }
  return "done";
}
