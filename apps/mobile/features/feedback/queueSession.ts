import { openStoreAs } from "../offline/store";

/**
 * Which sign-in the reports waiting for one account belong to.
 *
 * Signing out empties that account's queue (`forgetQueue`), and the queue has
 * a mark beside it so that it stays empty. Every report is stored with the mark
 * it was queued under, signing out changes the mark, and a report carrying
 * another mark is not counted, not sent, and is removed at the next chance.
 *
 * The mark lives in the account's own filed store (`offline/filed.ts`), so it
 * is kept per account: one account signing out never ends another's sign-in.
 * It is also held in memory from the instant of the change until the store has
 * taken it, so a slow or broken store cannot leave this tab working from the old one.
 */
export const SESSION_KEY = "context.feedback.queue.v1.session";

/** The mark before anybody has signed out of an account. A report with no mark has this one. */
export const FIRST_SESSION = "first";

interface Marks {
  /** Changed in this tab, and not yet known to be in the store. */
  unsaved: string | null;
  /** The newest mark this tab made for the account, saved or not. */
  latest: string;
}

const marks = new Map<string, Marks>();

/** How many times this tab has ended a session, for a check that cannot wait for the store. */
let endings = 0;

function marksOf(account: string): Marks {
  let held = marks.get(account);
  if (held === undefined) {
    held = { unsaved: null, latest: "" };
    marks.set(account, held);
  }
  return held;
}

export function endingsHere(): number {
  return endings;
}

/** The account's mark now. Rejects when the store cannot say. */
export async function queueSession(account: string): Promise<string> {
  const held = marksOf(account);
  if (held.unsaved !== null) {
    const mine = held.unsaved;
    await save(account, mine).catch(() => {});
    return marksOf(account).unsaved ?? mine;
  }
  const store = openStoreAs(account);
  const kept = await (store.getOrThrow ?? store.get)(SESSION_KEY);
  // Ended while the store was answering: what it said is already out of date.
  return marksOf(account).unsaved ?? kept ?? FIRST_SESSION;
}

/** End the account's sign-in. The change counts in this tab before this returns; the promise is the store taking it. */
export function endQueueSession(account: string): Promise<void> {
  endings += 1;
  const held = marksOf(account);
  held.latest = newMark();
  held.unsaved = held.latest;
  return save(account, held.latest);
}

async function save(account: string, mark: string): Promise<void> {
  const held = marksOf(account);
  await openStoreAs(account).set(SESSION_KEY, mark);
  if (held.latest !== mark) {
    // A slow write that landed after a newer one put the old mark back.
    await openStoreAs(account).set(SESSION_KEY, held.latest);
  }
  if (held.unsaved === held.latest) held.unsaved = null;
}

function newMark(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
