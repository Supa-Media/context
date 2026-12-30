import { currentEpoch } from "../offline/epoch";
import { currentAccount, homeOf } from "../offline/account";
import { filedKey } from "../offline/filed";
import { openDeviceStore, openStore, openStoreAs } from "../offline/store";
import { base64ToBytes, reportCode, type FeedbackDraft } from "./model";
import { FIRST_SESSION, SESSION_KEY, endQueueSession, endingsHere, queueSession } from "./queueSession";
import { sendFeedbackReport, type SendResult } from "./transport";

/**
 * Sending a report, and keeping it on this device when it cannot go yet.
 *
 * Three reasons a report waits: the device is offline, the server said it is
 * past the day's limit, or the person pressed "Send later" after a failure.
 * Each waiting report is filed under the account that wrote it (`filed.ts`), so
 * one account's queue is never counted, sent, cleared or shown to another. A
 * queued report leaves the queue only once the server has taken it — or
 * refused it for good, which a report this app built should never be.
 *
 * The limit is the server's (`functions/feedback.ts`): it counts across every
 * device, and this only keeps a report until the time the server named.
 *
 * Signing out deletes what that account has waiting (`forgetQueue`). Every
 * report is kept with the sign-in it was queued under, and nothing here sends,
 * counts or writes back a report whose sign-in has ended: see `queueSession.ts`.
 *
 * Reports queued before this was filed by account sat on one shared key.
 * `migrateLegacy` moves each to its writer, and deletes those with no writer.
 */

const QUEUE_KEY = "context.feedback.queue.v1";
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

/**
 * A report as the store holds it, with the sign-in it was queued under. One the
 * server refused in the background is `refused`: its words and picture are
 * gone, it is never sent or counted as waiting, and it stays until its writer
 * has seen the notice.
 */
type QueuedReport = FeedbackDraft & { session?: string; refused?: boolean };

/**
 * Refusals the device has not taken yet, by writer: the report ids. Held while
 * the app stays open, so none is sent again and the writer is still told.
 */
const unmarked = new Map<string, Set<string>>();

/** How many of these are still waiting to go under this sign-in. */
function waitingIn(queue: QueuedReport[], account: string, session: string): number {
  const held = unmarked.get(account);
  return queue.filter((item) => belongsTo(item, session) && !item.refused && !held?.has(item.clientReportId)).length;
}

/** The account a report belongs to: the one that had the form open. Null when none did. */
function ownerOf(draft: Pick<FeedbackDraft, "writerId">): string | null {
  return draft.writerId ? homeOf(draft.writerId) : null;
}

/** The account this device is signed in to, or null. */
function signedIn(): string | null {
  return homeOf(currentAccount());
}

async function readQueue(account: string): Promise<QueuedReport[]> {
  const store = openStoreAs(account);
  const raw = await (store.getOrThrow ?? store.get)(QUEUE_KEY);
  const parsed: unknown = raw === null ? [] : JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error("Invalid feedback queue");
  return parsed as QueuedReport[];
}

function belongsTo(item: QueuedReport, session: string): boolean {
  return (item.session ?? FIRST_SESSION) === session;
}

/**
 * What stays in the store: this sign-in's reports, each with its mark. One
 * marked with an ended sign-in was deleted by signing out, so it goes. One
 * with no mark after a sign-out was written by a tab still running an older
 * version; nobody deleted it, so it is left as it is and never sent.
 */
function keepable(queue: QueuedReport[], session: string): QueuedReport[] {
  return queue
    .filter((item) => item.session === undefined || item.session === session)
    .map((item) => (belongsTo(item, session) ? { ...item, session } : item));
}

async function writeQueue(account: string, queue: QueuedReport[], session: string): Promise<void> {
  const store = openStoreAs(account);
  if (queue.length === 0) {
    await store.remove(QUEUE_KEY);
  } else {
    await store.set(QUEUE_KEY, JSON.stringify(queue));
  }
  if (account === signedIn()) tell(waitingIn(queue, account, session));
}

function tell(count: number): void {
  for (const listener of listeners) listener(count);
}

/**
 * The only way an account's queue is written: read it, edit it, and write it
 * back if the sign-in it was read under has not ended. The store has no lock,
 * so the sign-in is asked for again after the write, and anything written back
 * over a sign-out is taken out again. Within this tab the edits take turns, so
 * two at once cannot each write back a queue without the other's. Resolves to
 * whether the edit was kept.
 */
function change(
  account: string,
  under: string,
  edit: (queue: QueuedReport[], session: string) => QueuedReport[],
): Promise<boolean> {
  const mine = turn.then(() => changeNow(account, under, edit));
  turn = mine.then(
    () => {},
    () => {},
  );
  return mine;
}

let turn: Promise<void> = Promise.resolve();

async function changeNow(
  account: string,
  under: string,
  edit: (queue: QueuedReport[], session: string) => QueuedReport[],
): Promise<boolean> {
  const before = await readQueue(account);
  if ((await queueSession(account)) !== under) return false;
  await writeQueue(account, edit(keepable(before, under), under), under);
  const after = await queueSession(account);
  if (after === under) return true;
  await writeQueue(account, keepable(await readQueue(account), after), after);
  return false;
}

/**
 * Moves reports queued on the old shared key to their writers' queues, and
 * drops two kinds: a report whose sign-in had ended (it was deleted by signing
 * out), and one with no writer, which nobody can send. Deleting those is what
 * Sayo approved on Dec 25, 2026. A report of `dropping` is dropped too, for a
 * sign-out clearing that account. The old key is removed only after every
 * writer's queue has taken its reports, so a failure leaves them for the next
 * call. Runs before each read and write, so a late write from an older tab is
 * moved on the next one.
 */
async function migrateLegacy(dropping: string | null = null): Promise<void> {
  const device = openDeviceStore();
  const read = device.getOrThrow ?? device.get;
  const raw = await read(QUEUE_KEY);
  if (raw === null) return;
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error("Invalid feedback queue");
  const legacyMark = (await read(SESSION_KEY)) ?? FIRST_SESSION;

  const byAccount = new Map<string, QueuedReport[]>();
  for (const item of parsed as QueuedReport[]) {
    if ((item.session ?? FIRST_SESSION) !== legacyMark) continue;
    const owner = ownerOf(item);
    if (owner === null || owner === dropping) continue;
    const { session: _previous, ...report } = item;
    byAccount.set(owner, [...(byAccount.get(owner) ?? []), report]);
  }

  for (const [owner, reports] of byAccount) {
    const under = await queueSession(owner);
    const kept = await change(owner, under, (queue, session) => [
      ...queue.filter((item) => !reports.some((r) => r.clientReportId === item.clientReportId)),
      ...reports.map((report) => ({ ...report, session })),
    ]);
    if (!kept) return;
  }
  await device.remove(QUEUE_KEY);
  await device.remove(SESSION_KEY);
}

export async function enqueue(draft: FeedbackDraft): Promise<void> {
  await keep(draft);
}

async function keep(draft: FeedbackDraft): Promise<void> {
  const account = ownerOf(draft);
  if (account === null) throw new Error("This report has no account, so it cannot be kept.");
  await migrateLegacy();
  const under = await queueSession(account);
  const kept = await change(account, under, (queue, session) => [
    ...queue.filter((item) => item.clientReportId !== draft.clientReportId),
    { ...draft, session },
  ]);
  if (!kept) throw new Error("The sign-in ended, so this report was not kept.");
}

/**
 * Removes a report from its writer's queue. The writer is the account the
 * report was written under, which may no longer be the signed-in one when the
 * dialog was opened before an account switch. Without a writer it falls back
 * to the signed-in account.
 */
export async function discard(clientReportId: string, writerId?: string): Promise<void> {
  const account = writerId ? ownerOf({ writerId }) : signedIn();
  if (account === null) return;
  const under = await queueSession(account);
  await change(account, under, (queue) => queue.filter((item) => item.clientReportId !== clientReportId));
}

function discardUnder(clientReportId: string, account: string, session: string): Promise<boolean> {
  return change(account, session, (queue) => queue.filter((item) => item.clientReportId !== clientReportId));
}

/** How many reports are waiting to go under the signed-in account. */
export async function queuedCount(): Promise<number> {
  const account = signedIn();
  if (account === null) return 0;
  await migrateLegacy();
  const session = await queueSession(account);
  return waitingIn(await readQueue(account), account, session);
}

export function onQueueChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Delete every waiting report of the signed-in account, for signing out and for
 * deleting the account. Other accounts' reports on this device are left alone.
 *
 * The sign-in ends first, in this tab before this function yields, so a send
 * already under way stops at its next report and its answer writes nothing
 * back. Ending it and removing the queue are separate writes and either one is
 * enough, so one that fails does not undo the other. Answers how many reports
 * are still there; rejects when the store cannot say.
 */
export async function forgetQueue(): Promise<{ left: number }> {
  const account = signedIn();
  if (account === null) {
    await migrateLegacy();
    return { left: 0 };
  }
  const ended = endQueueSession(account);
  unmarked.delete(account);
  // An edit the store never answered must not hold up later ones.
  turn = Promise.resolve();
  tell(0);
  const removed = openStoreAs(account).remove(QUEUE_KEY);
  await Promise.allSettled([ended, removed]);
  await migrateLegacy(account);
  const keys = await openDeviceStore().keys();
  const own = filedKey(account, QUEUE_KEY);
  return { left: keys.filter((key) => key === own || key === QUEUE_KEY).length };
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

function holdUntil(draft: FeedbackDraft, account: string, notBefore: number, session: string): Promise<boolean> {
  return change(account, session, (queue) =>
    queue.some((item) => item.clientReportId === draft.clientReportId)
      ? queue.map((item) => (item.clientReportId === draft.clientReportId ? { ...item, notBefore } : item))
      : [...queue, { ...draft, notBefore, session }],
  );
}

/** Send now if it can go now; otherwise say why, and keep it if it can go later. */
export async function submit(
  draft: FeedbackDraft,
  { online, now = Date.now() }: { online: boolean; now?: number },
): Promise<SubmitOutcome> {
  if (!online) {
    await keep(draft);
    return { kind: "offline" };
  }
  const account = ownerOf(draft);
  // The transport refuses a report with no writer, so there is nothing to send.
  if (account === null) return { kind: "failed" };
  // Asked before the send, so an answer that comes back after a sign-out is
  // known to be late. Not waited for: a report can go with no store at all.
  const session = queueSession(account);
  session.catch(() => {});
  const result = await deliver(draft);
  switch (result.kind) {
    case "sent":
      await discardUnder(draft.clientReportId, account, await session);
      return { kind: "sent", code: reportCode(result.eventId) };
    case "limited":
      await holdUntil(draft, account, now + result.retryAfterMs, await session);
      return { kind: "limited" };
    case "rejected":
      await discardUnder(draft.clientReportId, account, await session);
      return { kind: "rejected" };
    case "failed":
      return { kind: "failed" };
  }
}

interface Drain {
  /** `endingsHere()` when it started. */
  endings: number;
  /** Asked for again while it ran, with the latest `now`. */
  again: number | null;
  done: Promise<void>;
}

let draining: Drain | null = null;

/**
 * Send what is waiting and due, oldest first. A failure stops the run — the
 * rest wait for the next chance; the day's limit holds the report that hit it
 * until the time the server named, and stops the run too. So does the sign-in
 * ending, here or in another tab, or the signed-in account changing.
 *
 * One run at a time, except that a run left over from before a sign-out never
 * holds up a later one.
 */
export function drainQueue(now = Date.now()): Promise<void> {
  if (draining !== null && draining.endings === endingsHere()) {
    draining.again = now;
    return draining.done;
  }
  const drain: Drain = { endings: endingsHere(), again: null, done: Promise.resolve() };
  draining = drain;
  drain.done = (async () => {
    let at: number | null = now;
    while (at !== null) {
      drain.again = null;
      // The store could not say whose reports these are: send none of them.
      const stopped: Stopped = await sendWaiting(at).catch(() => "done" as const);
      // Only a run its sign-in cut short has left work for whoever asked meanwhile.
      at = stopped === "ended" && drain.endings === endingsHere() ? drain.again : null;
    }
  })().finally(() => {
    if (draining === drain) draining = null;
  });
  return drain.done;
}

type Stopped = "done" | "ended";

async function sendWaiting(now: number): Promise<Stopped> {
  const epoch = currentEpoch();
  const endings = endingsHere();
  await openStore().remove(LEGACY_SENT_KEY).catch(() => {});
  const account = signedIn();
  if (account === null) return "done";
  await migrateLegacy();
  const session = await queueSession(account);
  const over = async () => {
    const current = signedIn();
    // The two counters last: they change at once, and the store took a moment.
    const mark = await queueSession(account);
    return current !== account || mark !== session || epoch !== currentEpoch() || endings !== endingsHere();
  };
  const waiting = await readQueue(account);
  if (waiting.some((item) => item.session !== undefined && item.session !== session)) {
    await change(account, session, (queue) => queue);
  }
  for (const item of waiting) {
    if (!belongsTo(item, session) || item.refused) continue;
    if (unmarked.get(account)?.has(item.clientReportId)) {
      await markRefused(item.clientReportId, account, session);
      continue;
    }
    if (item.notBefore !== undefined && item.notBefore > now) continue;
    if (await over()) return "ended";
    const result = await deliver(item);
    if (result.kind === "failed") return (await over()) ? "ended" : "done";
    if (result.kind === "limited") {
      await holdUntil(item, account, now + result.retryAfterMs, session);
      return (await over()) ? "ended" : "done";
    }
    if (result.kind === "rejected") await markRefused(item.clientReportId, account, session);
    else await discardUnder(item.clientReportId, account, session);
  }
  return "done";
}

/**
 * Records a background refusal in one write that also drops the words and the
 * picture, so the report can never be gone with its writer not told: if the
 * write fails, the report is still on the device. Never rejects.
 */
async function markRefused(clientReportId: string, account: string, session: string): Promise<void> {
  const held = unmarked.get(account) ?? new Set<string>();
  unmarked.set(account, held.add(clientReportId));
  try {
    await change(account, session, (queue) =>
      queue.map((item) =>
        item.clientReportId === clientReportId
          ? {
              clientReportId,
              writerId: item.writerId,
              source: item.source,
              message: "",
              screen: "",
              session: item.session,
              refused: true,
            }
          : item,
      ),
    );
    // Written, or the sign-in ended and the report went with it.
    held.delete(clientReportId);
  } catch {
    // It stays in `unmarked`, and the next run tries the write again. Nothing
    // was written to announce it, so announce it here.
    const waiting = await readQueue(account).catch(() => []);
    if (account === signedIn()) tell(waitingIn(waiting, account, session));
  }
}

/** How many background refusals the signed-in account has not yet seen. */
export async function refusedNotice(): Promise<number> {
  const account = signedIn();
  if (account === null) return 0;
  const ids = new Set(unmarked.get(account));
  // A queue that cannot be read must not hide the ones held here.
  try {
    const session = await queueSession(account);
    for (const item of await readQueue(account)) {
      if (item.refused && belongsTo(item, session)) ids.add(item.clientReportId);
    }
  } catch {
    // Only what this tab holds can be counted.
  }
  return ids.size;
}

/** The signed-in account has seen its refusals; they go. */
export async function clearRefusedNotice(): Promise<void> {
  const account = signedIn();
  if (account === null) return;
  const held = new Set(unmarked.get(account));
  unmarked.delete(account);
  const session = await queueSession(account);
  await change(account, session, (queue) => queue.filter((item) => !item.refused && !held.has(item.clientReportId)));
}
