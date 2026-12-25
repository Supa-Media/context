import { openStore } from "../offline/store";
import { base64ToBytes, reportCode, type FeedbackDraft } from "./model";
import { feedbackAccount, sendFeedbackReport, type SendResult } from "./transport";

/**
 * Sending a report, and keeping it on this device when it cannot go yet.
 *
 * Three reasons a report waits: the device is offline, the server said it is
 * past the day's limit, or the send failed. All three put it in one queue at
 * once, before the person is asked anything, so closing the dialog loses
 * nothing. `drainQueue` empties it when the app starts, whenever the device
 * comes back online, and every so often while the app stays open
 * (`FeedbackHost`). A queued report leaves the queue once the server has taken
 * it, once the person deletes it, or once the server refuses it for good,
 * which a report this app built should never be.
 *
 * A retry carries the report's own id, and the server files one id once, so a
 * send whose answer was lost and then retried is still one report.
 *
 * A report keeps the account it was written in and goes only while that account
 * is signed in, looked at just before each send. Until then it waits here.
 *
 * The limit is the server's (`functions/feedback.ts`): it counts across every
 * device, and this only keeps a report until the time the server named.
 */

const QUEUE_KEY = "context.feedback.queue.v1";
/** The old per-device count, before the server kept the limit. Removed on sight. */
const LEGACY_SENT_KEY = "context.feedback.sent.v1";

export type SubmitOutcome =
  | { kind: "sent"; code: string }
  | { kind: "offline" }
  | { kind: "limited" }
  /** `saved`: whether this device kept it. False only when its storage took nothing. */
  | { kind: "failed"; saved: boolean }
  | { kind: "rejected" };

type Listener = (count: number) => void;
const listeners = new Set<Listener>();

async function readQueue(): Promise<FeedbackDraft[]> {
  try {
    const raw = await openStore().get(QUEUE_KEY);
    const parsed: unknown = raw === null ? [] : JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FeedbackDraft[]) : [];
  } catch {
    return [];
  }
}

async function writeQueue(queue: FeedbackDraft[]): Promise<void> {
  const store = openStore();
  try {
    await store.set(QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // Usually the storage quota, and the screenshot is what fills it. Keep
    // every message; drop the pictures rather than the reports.
    await store.set(
      QUEUE_KEY,
      JSON.stringify(queue.map(({ screenshot: _dropped, ...rest }) => rest)),
    );
  }
  for (const listener of listeners) listener(queue.length);
}

let lastChange: Promise<unknown> = Promise.resolve();

/** One change at a time: a report saved while another is being removed must not be written over. */
function change(edit: (queue: FeedbackDraft[]) => FeedbackDraft[]): Promise<void> {
  const next = lastChange.then(async () => writeQueue(edit(await readQueue())));
  lastChange = next.catch(() => {});
  return next;
}

export function enqueue(draft: FeedbackDraft): Promise<void> {
  return change((queue) => [...queue.filter((item) => item.clientReportId !== draft.clientReportId), draft]);
}

export function discard(clientReportId: string): Promise<void> {
  return change((queue) => queue.filter((item) => item.clientReportId !== clientReportId));
}

export async function queuedCount(): Promise<number> {
  return (await readQueue()).length;
}

export function onQueueChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function deliver(draft: FeedbackDraft): Promise<SendResult> {
  return sendFeedbackReport({
    clientReportId: draft.clientReportId,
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

/** Hold a waiting report until then. One the person deleted meanwhile stays deleted. */
function holdUntil(clientReportId: string, notBefore: number): Promise<void> {
  return change((queue) => queue.map((item) => (item.clientReportId === clientReportId ? { ...item, notBefore } : item)));
}

/** Whether this report may go now. One saved before accounts were kept has none, and goes as it always did. */
function canGoNow(draft: FeedbackDraft): boolean {
  return draft.account === undefined || draft.account === feedbackAccount();
}

/** Save a report from the screen. One whose account is not known is not saved, and the screen says so. */
async function keep(draft: FeedbackDraft): Promise<void> {
  if (draft.account === undefined) throw new Error("a report needs its account to be saved");
  await enqueue(draft);
}

/** Send now if it can go now; otherwise keep it on this device and say why. */
export async function submit(
  draft: FeedbackDraft,
  { online, now = Date.now() }: { online: boolean; now?: number },
): Promise<SubmitOutcome> {
  if (!online) {
    await keep(draft);
    return { kind: "offline" };
  }
  const result: SendResult =
    draft.account !== undefined && canGoNow(draft) ? await deliver(draft) : { kind: "failed" };
  switch (result.kind) {
    case "sent":
      // It went. A copy that could not be removed is retried under the same id, which files nothing new.
      await discard(draft.clientReportId).catch(() => {});
      return { kind: "sent", code: reportCode(result.eventId) };
    case "limited":
      await keep({ ...draft, notBefore: now + result.retryAfterMs });
      return { kind: "limited" };
    case "rejected":
      await discard(draft.clientReportId).catch(() => {});
      return { kind: "rejected" };
    case "failed":
      return { kind: "failed", saved: await keep(draft).then(() => true, () => false) };
  }
}

let draining: Promise<void> | null = null;

/**
 * Send what is waiting and due, oldest first. One that fails waits for the next
 * chance and does not hold up the rest; the day's limit holds the report that
 * hit it until the time the server named, and stops the run. Each is looked up
 * again just before it goes, so one deleted during the run is not sent, and
 * neither is one whose account is no longer signed in.
 */
export function drainQueue(now = Date.now()): Promise<void> {
  if (draining !== null) return draining;
  draining = (async () => {
    await openStore().remove(LEGACY_SENT_KEY).catch(() => {});
    for (const { clientReportId } of await readQueue()) {
      const draft = (await readQueue()).find((item) => item.clientReportId === clientReportId);
      if (draft === undefined || !canGoNow(draft)) continue;
      if (draft.notBefore !== undefined && draft.notBefore > now) continue;
      const result = await deliver(draft);
      if (result.kind === "failed") continue;
      if (result.kind === "limited") {
        await holdUntil(clientReportId, now + result.retryAfterMs);
        return;
      }
      await discard(clientReportId);
    }
  })().finally(() => {
    draining = null;
  });
  return draining;
}
