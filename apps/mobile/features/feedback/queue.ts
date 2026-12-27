import { homeOf } from "../offline/account";
import { openStore } from "../offline/store";
import { currentEpoch } from "../offline/epoch";
import { base64ToBytes, reportCode, type FeedbackDraft } from "./model";
import { FIRST_SESSION, endQueueSession, endedAt, endingsHere, queueSession } from "./queueSession";
import { feedbackAccount, sendFeedbackReport, type SendResult } from "./transport";

/**
 * Sending a report, and keeping it on this device when it cannot go yet.
 *
 * Three reasons a report waits: the device is offline, the server said it is
 * past the day's limit, or a send failed. All three put it in one queue, which
 * `drainQueue` empties when the app starts, when the device comes back online
 * and every fifteen minutes while it stays open. A queued report leaves
 * the queue only once the server has taken it — or refused it for good, which
 * a report this app built should never be.
 *
 * The limit is the server's (`functions/feedback.ts`): it counts across every
 * device, and this only keeps a report until the time the server named.
 *
 * Signing out deletes what is waiting (`forgetQueue`). Every report is kept
 * with the sign-in it was queued under, and nothing here sends, counts or
 * writes back a report whose sign-in has ended: see `queueSession.ts`.
 *
 * With `feedback.keep-others-on-sign-out` on, signing out deletes only the
 * signed-out account's reports. The rest are marked `kept`, which outlives the
 * sign-in: each waits for its own account, and one naming none is never sent.
 * When the app cannot tell who is signing out, everything is deleted.
 *
 * The browser's tabs take turns at editing the queue (`withTabs`), so one
 * cannot drop what another has just saved. A sign-out takes its turn only with
 * the flag on, where it has others' reports to keep; off, it waits for nobody.
 */

const QUEUE_KEY = "context.feedback.queue.v1";
/** The old per-device count, before the server kept the limit. Removed on sight. */
const LEGACY_SENT_KEY = "context.feedback.sent.v1";

export type SubmitOutcome =
  | { kind: "sent"; code: string }
  | { kind: "offline" }
  | { kind: "limited" }
  | { kind: "failed"; saved: boolean }
  | { kind: "rejected" };

type Listener = (count: number) => void;
const listeners = new Set<Listener>();

/** A waiting report leaving the queue with an answer: the server took it, or refused it. */
export type Settled = Extract<SubmitOutcome, { kind: "sent" | "rejected" }>;
const watchers = new Set<(clientReportId: string, outcome: Settled) => void>();

/** The web app's other tabs share the queue, so any of them may be the one that sends. */
const OTHER_TABS = "context.feedback.settled";

function otherTabs(): BroadcastChannel | null {
  return typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(OTHER_TABS);
}

/** For a screen still calling a report "waiting" when a retry behind it, here or in another tab, has settled it. */
export function onReportSettled(watcher: (clientReportId: string, outcome: Settled) => void): () => void {
  watchers.add(watcher);
  const channel = otherTabs();
  if (channel !== null) {
    channel.onmessage = (event: MessageEvent<{ clientReportId: string; outcome: Settled }>) =>
      watcher(event.data.clientReportId, event.data.outcome);
  }
  return () => {
    watchers.delete(watcher);
    channel?.close();
  };
}

function announce(clientReportId: string, outcome: Settled): void {
  for (const watcher of watchers) watcher(clientReportId, outcome);
  const channel = otherTabs();
  channel?.postMessage({ clientReportId, outcome });
  channel?.close();
}

/** A report as the store holds it, with the sign-in it was queued under. */
type QueuedReport = FeedbackDraft & { session?: string; kept?: true };

const QUEUE_LOCK = "context.feedback.queue";
/** Under the two seconds signing out is given, so a tab that never lets go cannot use them up. */
const LOCK_WAIT_MS = 1000;

type Locks = {
  request<R>(name: string, options: { signal: AbortSignal }, run: () => Promise<R>): Promise<R>;
};

let keepOthers = false;
/** Whose reports the last sign-out deleted, null for everyone's: what `finishing` repeats. */
let deleted: string | null = null;

/** The flag, handed in by the host: this module is also used where no hook runs. */
export function setKeepOtherReports(on: boolean): void {
  keepOthers = on;
}

/**
 * Run `run` while no other tab is editing the queue, where the browser can say
 * so. `alone` is false where it cannot (the apps, an old browser, a tab that
 * never let go), and then the caller does what it did without the lock. The
 * place in line is taken before this returns.
 */
function withTabs<T>(run: (alone: boolean) => Promise<T>): Promise<T> {
  const locks = (globalThis as { navigator?: { locks?: Locks } }).navigator?.locks;
  if (locks === undefined) return run(false);
  let granted = false;
  const waiting = new AbortController();
  const timer = setTimeout(() => waiting.abort(), LOCK_WAIT_MS);
  return locks
    .request(QUEUE_LOCK, { signal: waiting.signal }, () => {
      granted = true;
      clearTimeout(timer);
      return run(true);
    })
    .catch((error: unknown) => {
      clearTimeout(timer);
      if (granted) throw error;
      return run(false);
    });
}

/** A report saved by an earlier build names its writer as `writerId` only: that is its account too. */
function parseQueue(raw: string | null): QueuedReport[] {
  const parsed: unknown = raw === null ? [] : JSON.parse(raw);
  if (!Array.isArray(parsed)) return [];
  return (parsed as QueuedReport[]).map((item) =>
    item.account === undefined && item.writerId !== undefined ? { ...item, account: item.writerId } : item,
  );
}

async function readQueue(): Promise<QueuedReport[]> {
  try {
    return parseQueue(await openStore().get(QUEUE_KEY));
  } catch {
    return [];
  }
}

function belongsTo(item: QueuedReport, session: string): boolean {
  return item.kept === true || (item.session ?? FIRST_SESSION) === session;
}

/**
 * What stays in the store: this sign-in's reports, each with its mark. One
 * marked with an ended sign-in was deleted by signing out, so it goes. One
 * with no mark after a sign-out was written by a tab still running an older
 * version; nobody deleted it, so it is left as it is and never sent.
 */
function keepable(queue: QueuedReport[], session: string): QueuedReport[] {
  return queue
    .filter((item) => item.kept === true || item.session === undefined || item.session === session)
    .map((item) => (belongsTo(item, session) ? { ...item, session } : item));
}

async function writeQueue(queue: QueuedReport[], session: string): Promise<void> {
  const store = openStore();
  if (queue.length === 0) {
    await store.remove(QUEUE_KEY);
  } else {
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
  }
  tell(queue.filter((item) => belongsTo(item, session)).length);
}

function tell(count: number): void {
  for (const listener of listeners) listener(count);
}

/**
 * The only way an edit is written (a sign-out has its own): read the queue,
 * edit it, and write it back if the sign-in it was read under has not ended.
 * The store has no lock, so the sign-in is asked for again after the write,
 * and anything written back over a sign-out is taken out again. With others'
 * reports kept, the tabs taking turns and the sign-out still in line, that is
 * left to it: it knows whose reports to keep. Within this tab the edits take turns, so two at once cannot
 * each write back a queue without the other's.
 */
function change(under: string, edit: (queue: QueuedReport[]) => QueuedReport[]): Promise<void> {
  const mine = turn.then(() => withTabs((alone) => changeNow(under, edit, alone)));
  turn = mine.catch(() => {});
  return mine;
}

let turn: Promise<void> = Promise.resolve();

async function changeNow(
  under: string,
  edit: (queue: QueuedReport[]) => QueuedReport[],
  alone: boolean,
): Promise<void> {
  const before = await readQueue();
  if ((await queueSession()) !== under) return;
  await writeQueue(edit(keepable(before, under)), under);
  const after = await queueSession();
  // Left to the sign-out only while it is surely still in line. A later one may
  // have given up and cleared already, and this write would have undone that.
  const inLine = keepOthers && alone && Date.now() - endedAt(after) < LOCK_WAIT_MS / 2;
  if (after !== under && !inLine) await writeQueue(keepable(await readQueue(), after), after);
}

export async function enqueue(draft: FeedbackDraft): Promise<void> {
  await keep(draft, await queueSession());
}

function keep(draft: FeedbackDraft, session: string): Promise<void> {
  return change(session, (queue) => [
    ...queue.filter((item) => item.clientReportId !== draft.clientReportId),
    // A send that failed across a join is saved under the account that remains.
    { ...draft, account: homeOf(draft.account ?? draft.writerId ?? null) ?? undefined, session },
  ]);
}

export async function discard(clientReportId: string): Promise<void> {
  await change(await queueSession(), (queue) =>
    queue.filter((item) => item.clientReportId !== clientReportId),
  );
}

/** Two accounts were joined into one: what was waiting for the first now waits for the second. */
export async function moveQueuedReports(from: string, to: string): Promise<void> {
  await change(await queueSession(), (queue) =>
    queue.map((item) => (item.account === from ? { ...item, account: to } : item)),
  );
}

/** How many reports are waiting to go under this sign-in: the ones signing out would delete. */
export async function queuedCount(): Promise<number> {
  const session = await queueSession();
  const only = keepOthers ? feedbackAccount() : null;
  return (await readQueue()).filter(
    (item) => belongsTo(item, session) && (only === null || item.account === only),
  ).length;
}

export function onQueueChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Delete every waiting report, for signing out and for deleting the account.
 *
 * The sign-in ends first, in this tab before this function yields, so a send
 * already under way stops at its next report and its answer writes nothing
 * back. Ending it and removing the queue are separate writes and either one is
 * enough, so one that fails does not undo the other. Answers how many keys are
 * still there; rejects when the store cannot say.
 */
export async function forgetQueue({ finishing = false }: { finishing?: boolean } = {}): Promise<{ left: number }> {
  // Read before anything yields: whose reports this sign-out deletes. By the
  // time it is finishing nobody is named, so it repeats what it decided.
  const only = finishing ? deleted : keepOthers ? feedbackAccount() : null;
  deleted = only;
  const ended = endQueueSession();
  const underWay = turn;
  // An edit the store never answered must not hold up later ones.
  turn = Promise.resolve();
  tell(0);
  const clear = (alone: boolean) =>
    only === null ? openStore().remove(QUEUE_KEY) : deleteOnly(only, alone ? null : underWay);
  // With nothing of anyone's to keep there is nothing to wait for: another
  // tab's write that lands after this is taken out again by that tab.
  await Promise.allSettled([ended, keepOthers || only !== null ? withTabs(clear) : clear(false)]);
  if (only !== null) {
    // Not `readQueue`: a store that cannot say must reject, never read as cleared.
    const raw = await openStore().get(QUEUE_KEY);
    const stayed = parseQueue(raw);
    return { left: stayed.some((item) => item.account === only) ? 1 : 0 };
  }
  const keys = await openStore().keys();
  return { left: keys.filter((key) => key === QUEUE_KEY).length };
}

/**
 * Delete `account`'s reports and mark the rest `kept`. With the tabs taking
 * turns, no edit is under way (`underWay` null). Without that, the queue is
 * read at once, because an edit still under way drops every report of the
 * sign-in that just ended when it finishes; what is written after it puts the
 * others back. If they cannot be written even without pictures, everything goes: deleting
 * is what was asked for.
 */
async function deleteOnly(account: string, underWay: Promise<void> | null): Promise<void> {
  const store = openStore();
  const reading = readQueue();
  await underWay;
  const others = (await reading)
    .filter((item) => item.account !== account)
    .map((item): QueuedReport => ({ ...item, kept: true }));
  if (others.length === 0) return store.remove(QUEUE_KEY);
  try {
    await store.set(QUEUE_KEY, JSON.stringify(others));
  } catch {
    // Usually the storage quota, as in `writeQueue`.
    await store
      .set(QUEUE_KEY, JSON.stringify(others.map(({ screenshot: _dropped, ...rest }) => rest)))
      .catch(() => store.remove(QUEUE_KEY));
  }
}

function deliver(draft: FeedbackDraft): Promise<SendResult> {
  return sendFeedbackReport({
    clientReportId: draft.clientReportId,
    // The server refuses it under any other account, which covers a send the client held over a switch.
    authorAccountId: draft.account,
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

async function holdUntil(draft: FeedbackDraft, notBefore: number, session: string, alreadyQueued = false): Promise<void> {
  await change(session, (queue) =>
    queue.some((item) => item.clientReportId === draft.clientReportId)
      ? queue.map((item) => (item.clientReportId === draft.clientReportId ? { ...item, notBefore } : item))
      : alreadyQueued ? queue : [...queue, { ...draft, notBefore, session }],
  );
}

/**
 * A report naming no account (from before this was kept, or written while the
 * app could not tell whose it was) goes as before accounts were kept, until a
 * sign-out keeps it.
 */
function canGoNow(draft: QueuedReport): boolean {
  if (draft.account === undefined) return draft.kept !== true;
  return draft.account === feedbackAccount();
}

/** `keep`, rejecting if signing out took the report away again. */
async function keepNow(draft: FeedbackDraft, session: string): Promise<void> {
  await keep(draft, session);
  if (await queueSession() !== session) throw new Error("the sign-in ended");
}

/** Send now if it can go now; otherwise keep it on this device and say why. */
export async function submit(
  draft: FeedbackDraft,
  { online, now = Date.now() }: { online: boolean; now?: number },
): Promise<SubmitOutcome> {
  // Asked before the send, so an answer that comes back after a sign-out is
  // known to be late. Not waited for: a report can go with no store at all.
  const session = queueSession();
  session.catch(() => {});
  if (!online) {
    await keepNow(draft, await session);
    return { kind: "offline" };
  }
  const result: SendResult = canGoNow(draft) ? await deliver(draft) : { kind: "failed" };
  switch (result.kind) {
    case "sent":
      await session.then((current) => change(current, (queue) => queue.filter((item) => item.clientReportId !== draft.clientReportId))).catch(() => {});
      return { kind: "sent", code: reportCode(result.eventId) };
    case "limited":
      await keepNow({ ...draft, notBefore: now + result.retryAfterMs }, await session);
      return { kind: "limited" };
    case "rejected":
      await session.then((current) => change(current, (queue) => queue.filter((item) => item.clientReportId !== draft.clientReportId))).catch(() => {});
      return { kind: "rejected" };
    case "failed":
      return { kind: "failed", saved: await session.then((current) => keepNow(draft, current)).then(() => true, () => false) };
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
 * Send what is waiting and due, oldest first. One that fails waits for the
 * next chance and the run goes on; the day's limit holds the report that hit it
 * until the time the server named, and stops the run. So does the sign-in
 * ending, here or in another tab.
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
  const session = await queueSession();
  const over = async () => {
    const current = await queueSession();
    // The two counters last: they change at once, and the store took a moment.
    return current !== session || epoch !== currentEpoch() || endings !== endingsHere();
  };
  const waiting = await readQueue();
  if (waiting.some((item) => item.session !== undefined && item.session !== session)) {
    await change(session, (queue) => queue);
  }
  for (const item of waiting) {
    if (!belongsTo(item, session)) continue;
    if (item.notBefore !== undefined && item.notBefore > now) continue;
    if (await over()) return "ended";
    // Finish any deletion already requested before reading the next report.
    await turn;
    const latest = (await readQueue()).find((candidate) => candidate.clientReportId === item.clientReportId && belongsTo(candidate, session));
    if (!latest) continue;
    if (await over()) return "ended";
    // Looked at with nothing to wait for before the send: a switch during the check above counts.
    if (!canGoNow(latest)) continue;
    const result = await deliver(latest);
    if (result.kind === "failed") { if (await over()) return "ended"; continue; }
    if (result.kind === "limited") {
      await holdUntil(item, now + result.retryAfterMs, session, true);
      return (await over()) ? "ended" : "done";
    }
    const settled: Settled =
      result.kind === "sent" ? { kind: "sent", code: reportCode(result.eventId) } : { kind: "rejected" };
    announce(item.clientReportId, settled);
    await change(session, (queue) => queue.filter((entry) => entry.clientReportId !== item.clientReportId));
  }
  return "done";
}
