import { isServerRefusal, refusesOpen } from "../browser";
import { NotReadAhead } from "./notePrefetch";

/**
 * How long an open waits before each new try of a read the server could not finish. Four tries over about fifteen
 * seconds: the busy spells of a workspace object seen on 2026-12-24 lasted two to five seconds.
 */
export const READ_RETRY_DELAYS_MS: readonly number[] = [1_000, 2_000, 4_000, 8_000];

/** The server answered that it could not finish the read, or the folder's list, just now (`STORAGE_UNSAFE`): nothing was refused. */
export const couldNotFinish = (error: unknown): boolean => isServerRefusal(error) && !refusesOpen(error);

/**
 * A note's read, asked again while the server says it could not finish it.
 *
 * An open asked once. When the workspace's object was too busy to answer, the note stayed blank under "it will catch
 * up", and nothing ever asked again (Dev, 2026-12-24). A refusal, a missing note and a network failure are answers
 * the open already has a rule for, and are passed on at once.
 *
 * `current` is asked before each new try, so a note the person has left is not read again.
 */
export async function retryUnfinishedRead<T>(options: {
  first: Promise<T>;
  again: () => Promise<T>;
  current: () => boolean;
  delays?: readonly number[];
  wait?: (ms: number) => Promise<void>;
}): Promise<T> {
  const { first, again, current, delays = READ_RETRY_DELAYS_MS, wait = (ms) => new Promise<void>((done) => setTimeout(done, ms)) } = options;
  // A list's read that was still out when the note was opened, and had nothing for it.
  let reading = first.catch((error) => {
    if (!(error instanceof NotReadAhead) || !current()) throw error;
    return again();
  });
  for (const delay of delays) {
    try {
      return await reading;
    } catch (error) {
      if (!couldNotFinish(error) || !current()) throw error;
      await wait(delay);
      if (!current()) throw error;
      reading = again();
    }
  }
  return await reading;
}
