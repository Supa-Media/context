import { openStore } from "../offline/store";

/**
 * The mark beside one account's waiting reports.
 *
 * Signing out deletes that account's reports (`forgetQueue`), and the mark is
 * what keeps them deleted. Every report is stored with the mark it was queued
 * under, signing out changes the mark, and a report carrying another mark is
 * not counted, not sent, and is removed at the next chance.
 *
 * Each account has its own, so nothing one account does moves another's. It is
 * kept in the store so other tabs see it, and in memory from the instant of
 * the change until the store has taken it, so a slow or broken store cannot
 * leave this tab working from the old one.
 */

export const MARK_PREFIX = "context.feedback.reports.mark.v2\u001f";

/** The mark before the account has signed out on this device. */
export const FIRST_SESSION = "first";

interface Mark {
  /** Changed in this tab, and not yet known to be in the store. */
  unsaved: string | null;
  /** The newest mark this tab made, saved or not. */
  latest: string;
  /** How many times this tab has ended it, for a check that cannot wait for the store. */
  endings: number;
}

const marks = new Map<string, Mark>();

function markOf(account: string): Mark {
  let mark = marks.get(account);
  if (mark === undefined) marks.set(account, (mark = { unsaved: null, latest: "", endings: 0 }));
  return mark;
}

export function endingsHere(account: string): number {
  return markOf(account).endings;
}

/** The account's mark now. Rejects when the store cannot say. */
export async function queueSession(account: string): Promise<string> {
  const mark = markOf(account);
  if (mark.unsaved !== null) {
    const mine = mark.unsaved;
    await save(account, mine).catch(() => {});
    return mark.unsaved ?? mine;
  }
  const store = openStore();
  const kept = await (store.getOrThrow ?? store.get)(MARK_PREFIX + account);
  // Ended while the store was answering: what it said is already out of date.
  return mark.unsaved ?? kept ?? FIRST_SESSION;
}

/** End it. The change counts in this tab before this returns; the promise is the store taking it. */
export function endQueueSession(account: string): Promise<void> {
  const mark = markOf(account);
  mark.endings += 1;
  mark.latest = newMark();
  mark.unsaved = mark.latest;
  return save(account, mark.latest);
}

async function save(account: string, value: string): Promise<void> {
  const mark = markOf(account);
  await openStore().set(MARK_PREFIX + account, value);
  if (mark.latest !== value) {
    // A slow write that landed after a newer one put the old mark back.
    await openStore().set(MARK_PREFIX + account, mark.latest);
  }
  if (mark.unsaved === mark.latest) mark.unsaved = null;
}

export function newMark(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
