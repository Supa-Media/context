import { openStore } from "../offline/store";

/**
 * Which sign-in the reports waiting on this device belong to, and what each
 * sign-out deleted.
 *
 * Every report is stored with the mark it was queued under, and signing out
 * changes the mark. A sign-out that deletes everything leaves every report
 * carrying an older mark dead. With `feedback.keep-others-on-sign-out` on it
 * deletes one account's reports instead: its mark ends in `-keep`, and beside
 * it the store notes whose reports went (`gone.<account>`, or `gone.*` for
 * everyone's) and at which mark.
 *
 * Deleting is therefore not a job one tab has to stay alive to finish. Any tab
 * can tell from the store which reports are dead, so whoever writes the queue
 * after a sign-out takes them out, and so does the app as it starts (`prune`).
 *
 * The mark is kept in the store so other tabs see it, and in memory from the
 * instant of the change until the store has taken it, so a slow or broken
 * store cannot leave this tab working from the old one.
 *
 * The keys start with the queue's own, so whatever keeps a second copy of the
 * queue (`offline/nativeCopy.ts`) keeps them with it.
 */
export const QUEUE_KEY = "context.feedback.queue.v1";
export const SESSION_KEY = `${QUEUE_KEY}.session`;
const GONE = `${SESSION_KEY}.gone.`;
const EVERYONE = "*";
const KEEPING = "-keep";

/** The mark before anybody has signed out on this device. A report with no mark has this one. */
export const FIRST_SESSION = "first";

/** What this needs to know of a stored report. */
export interface Held {
  clientReportId?: string;
  session?: string;
  account?: string;
  writerId?: string;
}

/** A report saved by an earlier build names its writer as `writerId` only: that is its account too. */
export function parseQueue<T extends Held>(raw: string | null): T[] {
  const parsed: unknown = raw === null ? [] : JSON.parse(raw);
  if (!Array.isArray(parsed)) return [];
  return (parsed as T[]).map((item) =>
    item.account === undefined && item.writerId !== undefined ? { ...item, account: item.writerId } : item,
  );
}

/** Changed in this tab, and not yet known to be in the store. */
let unsaved: string | null = null;
/** The newest mark this tab made, saved or not. */
let latest = "";
/** How many times this tab has ended a session, for a check that cannot wait for the store. */
let endings = 0;
/** The time in the newest mark seen, so that a later one never reads as earlier. */
let newest = 0;
/** Notes of whose reports went that the store has not taken yet. */
const owed = new Map<string, string>();

export function endingsHere(): number {
  return endings;
}

/** A read that failed must not pass for a sign-in that never ended, where the store can tell. */
function read(key: string): Promise<string | null> {
  const store = openStore();
  return store.getOrThrow ? store.getOrThrow(key) : store.get(key);
}

/** The mark now. Rejects when the store cannot say. */
export async function queueSession(): Promise<string> {
  if (unsaved !== null) {
    const mine = unsaved;
    await save(mine).catch(() => {});
    // Not `mine`: saving it may have had to replace it, and so may a later sign-out.
    return latest;
  }
  const kept = await read(SESSION_KEY);
  if (kept !== null) newest = Math.max(newest, timeOf(kept));
  // Ended while the store was answering: what it said is already out of date.
  return unsaved ?? kept ?? FIRST_SESSION;
}

/**
 * End it, deleting `account`'s reports and keeping the others', or everyone's
 * when null. The change counts in this tab before this returns; the promise is
 * the store taking it.
 */
export function endQueueSession(account: string | null = null): Promise<void> {
  endings += 1;
  newest = Math.max(Date.now(), newest + 1);
  latest = `${newest.toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  if (account !== null) latest += KEEPING;
  unsaved = latest;
  owed.set(GONE + (account ?? EVERYONE), latest);
  return save(latest);
}

async function save(mark: string): Promise<void> {
  const store = openStore();
  let keeping = mark.endsWith(KEEPING);
  // A mark that keeps reports is never written without saying whose went.
  if (keeping) {
    try {
      await note().catch(async () => {
        // A full device. Pictures are what fill it: make room without them.
        await dropPictures();
        await note();
      });
    } catch {
      // Still no room to say whose went, so everyone's go. That mark is shorter
      // than the one it replaces, so a full device takes it.
      if (latest === mark) {
        latest = unsaved = mark.slice(0, -KEEPING.length);
        owed.set(GONE + EVERYONE, latest);
      }
      mark = latest;
      keeping = mark.endsWith(KEEPING);
    }
  }
  await store.set(SESSION_KEY, mark);
  if (latest !== mark) {
    // A slow write that landed after a newer one put the old mark back.
    await store.set(SESSION_KEY, latest);
  }
  if (unsaved === latest) unsaved = null;
  // The mark alone kills everything older, so this one can fail.
  if (!keeping) await note().catch(() => {});
}

async function dropPictures(): Promise<void> {
  const raw = await read(QUEUE_KEY);
  if (raw === null) return;
  await openStore().set(QUEUE_KEY, JSON.stringify(withoutPictures(parseQueue(raw))));
}

function withoutPictures(queue: object[]): object[] {
  return queue.map((report) => ({ ...report, screenshot: undefined }));
}

async function note(): Promise<void> {
  for (const [key, mark] of [...owed]) {
    await openStore().set(key, mark);
    if (owed.get(key) === mark) owed.delete(key);
  }
}

function timeOf(mark: string | undefined): number {
  return parseInt(mark?.split("-")[0] ?? "", 36) || 0;
}

/** When `account`'s reports were last deleted by a sign-out, 0 for never. */
async function goneAt(account: string): Promise<number> {
  const key = GONE + account;
  const mark = owed.get(key) ?? (await read(key));
  return mark === null ? 0 : timeOf(mark);
}

/** The reports no sign-out has deleted, as of `mark`. */
export async function stillHeld<T extends Held>(reports: T[], mark: string): Promise<T[]> {
  const keeping = mark.endsWith(KEEPING);
  const everyone = await goneAt(EVERYONE);
  const held: T[] = [];
  for (const report of reports) {
    const owner = report.account;
    const own = owner === undefined ? 0 : await goneAt(owner);
    // One with no mark was written by a tab running an older version.
    const keep =
      report.session === undefined
        ? !(keeping && own > 0)
        : report.session === mark ||
          (keeping && timeOf(report.session) >= everyone && timeOf(report.session) >= own);
    if (keep) held.push(report);
  }
  return held;
}

/** Whether a held report counts and can go in this sign-in: one with no mark does only before any sign-out. */
export function inSignIn(report: Held, mark: string): boolean {
  return report.session !== undefined || mark === FIRST_SESSION;
}

export async function readQueue<T extends Held>(): Promise<T[]> {
  try {
    return parseQueue<T>(await openStore().get(QUEUE_KEY));
  } catch {
    return [];
  }
}

export async function writeReports(queue: object[]): Promise<void> {
  const store = openStore();
  if (queue.length === 0) return store.remove(QUEUE_KEY);
  try {
    await store.set(QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // Usually the storage quota, and the screenshot is what fills it. Keep
    // every message; drop the pictures rather than the reports.
    await store.set(QUEUE_KEY, JSON.stringify(withoutPictures(queue)));
  }
}

/**
 * Take off the device what a sign-out deleted. A sign-out during the write would
 * be undone by it, so the mark is asked for again afterwards.
 *
 * If what stays cannot be written back: finishing a sign-out, everything goes,
 * because deleting is what was asked for. As the app starts (`atStart`) nobody
 * asked, so the queue is left as it is: the dead reports are never sent, and the
 * next cleanup tries again.
 */
export async function prune({ atStart = false }: { atStart?: boolean } = {}): Promise<void> {
  for (;;) {
    const mark = await queueSession();
    const queue = await readQueue();
    const held = await stillHeld(queue, mark);
    if (held.length === queue.length) return;
    // Read again, with nothing left to work out: a report saved while the marks
    // were being read is not written over.
    const dead = new Set(queue.filter((item) => !held.includes(item)).map((item) => item.clientReportId));
    const raw = await read(QUEUE_KEY);
    // Nothing there, or a store that could not say: writing now could only delete.
    if (raw === null) return;
    await writeReports(parseQueue(raw).filter((item) => !dead.has(item.clientReportId))).catch(() =>
      atStart ? undefined : openStore().remove(QUEUE_KEY),
    );
    if ((await queueSession()) === mark) return;
  }
}
