// Each store belongs to one workspace object. Only greps over many notes share this queue.
const queues = new WeakMap();

/** How many greps may wait behind the one running. The next is told to try again: a queue with no end is held in memory. */
export const GREP_WAITING_MAX = 8;
/** What an agent is told when a grep was not run. */
export const GREP_BUSY = "this workspace is busy, so grep did not run: try again in a few seconds, or narrow it with prefix";

/** Runs one grep at a time for each store: `{ value, queueWaitMs }`, or `{ full: true }` when too many wait already. */
export async function limitWorkspaceGrep(store, enabled, run) {
  if (!enabled) return { value: await run(), queueWaitMs: 0 };
  const queue = queues.get(store) ?? { tail: null, held: 0 };
  queues.set(store, queue);
  // The one running is held too.
  if (queue.held > GREP_WAITING_MAX) return { full: true };
  const previous = queue.tail;
  let release;
  const done = new Promise(resolve => { release = resolve; });
  queue.tail = done;
  queue.held += 1;
  const waitingAt = Date.now();
  try {
    if (previous) await previous;
    const queueWaitMs = Date.now() - waitingAt;
    return { value: await run(), queueWaitMs };
  } finally {
    queue.held -= 1;
    if (queue.held === 0) queues.delete(store);
    release();
  }
}
