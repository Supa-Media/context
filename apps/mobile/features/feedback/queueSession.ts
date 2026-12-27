import { openStore } from "../offline/store";

/**
 * Which sign-in the reports waiting on this device belong to.
 *
 * Signing out empties the queue (`forgetQueue`), and the queue has a mark
 * beside it so that it stays empty. Every report is stored with the mark it
 * was queued under, signing out changes the mark, and a report carrying
 * another mark is not counted, not sent, and is removed at the next chance.
 *
 * The mark is kept in the store so other tabs see it, and in memory from the
 * instant of the change until the store has taken it, so a slow or broken
 * store cannot leave this tab working from the old one.
 *
 * The key starts with the queue's own, so whatever keeps a second copy of the
 * queue (`offline/nativeCopy.ts`) keeps the mark with it.
 */
export const SESSION_KEY = "context.feedback.queue.v1.session";

/** The mark before anybody has signed out on this device. A report with no mark has this one. */
export const FIRST_SESSION = "first";

/** Changed in this tab, and not yet known to be in the store. */
let unsaved: string | null = null;
/** The newest mark this tab made, saved or not. */
let latest = "";
/** How many times this tab has ended a session, for a check that cannot wait for the store. */
let endings = 0;

export function endingsHere(): number {
  return endings;
}

/** The mark now. Rejects when the store cannot say. */
export async function queueSession(): Promise<string> {
  if (unsaved !== null) {
    const mine = unsaved;
    await save(mine).catch(() => {});
    return unsaved ?? mine;
  }
  const kept = await openStore().get(SESSION_KEY);
  // Ended while the store was answering: what it said is already out of date.
  return unsaved ?? kept ?? FIRST_SESSION;
}

/** End it. The change counts in this tab before this returns; the promise is the store taking it. */
export function endQueueSession(): Promise<void> {
  endings += 1;
  latest = newMark();
  unsaved = latest;
  return save(latest);
}

async function save(mark: string): Promise<void> {
  await openStore().set(SESSION_KEY, mark);
  if (latest !== mark) {
    // A slow write that landed after a newer one put the old mark back.
    await openStore().set(SESSION_KEY, latest);
  }
  if (unsaved === latest) unsaved = null;
}

/** When a mark was made, by this device's clock. NaN for the first one. */
export function endedAt(mark: string): number {
  return parseInt(mark.split("-")[0] ?? "", 36);
}

function newMark(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
