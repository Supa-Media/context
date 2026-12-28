/**
 * A cap on how many heavy requests one gateway isolate runs at once (`projects/context-mcp-memory`, 2026-12-05).
 *
 * Every request in an isolate shares its 128 MB. A heavy one (an orient, a search, a folder fetch, a batch of note
 * reads) holds a tree listing or megabytes of words for as long as it runs, and in production those run 6 to 50
 * seconds while the workspace object is busy. A few at once went past the limit, and Cloudflare then killed every
 * request in the isolate, light ones too. Past the cap a request waits its turn here, holding almost nothing; one that
 * waits longer than `waitMs` is turned away (`InFlightBusy`), so the caller can try again rather than take the
 * isolate down with it.
 *
 * Per isolate and best effort: another isolate keeps its own count.
 */

export class InFlightBusy extends Error {
  constructor() {
    super("in-flight cap: waited too long");
    this.name = "InFlightBusy";
  }
}

function abortError() {
  const error = new Error("aborted");
  error.name = "AbortError";
  return error;
}

/**
 * @param {number} limit requests running at once
 * @param {number} waitMs longest a request waits for a turn
 */
export function inFlightGate(limit, waitMs) {
  let running = 0;
  const waiting = [];
  const settle = (entry) => {
    if (entry.timer) clearTimeout(entry.timer);
    if (entry.onAbort) entry.signal?.removeEventListener("abort", entry.onAbort);
    entry.onAbort = null;
  };
  const release = () => {
    running -= 1;
    while (waiting.length > 0 && running < limit) {
      const next = waiting.shift();
      if (next.settled) continue;
      next.settled = true;
      settle(next);
      running += 1;
      next.resolve();
    }
  };
  const turn = (signal) => {
    if (signal?.aborted) return Promise.reject(abortError());
    if (running < limit) {
      running += 1;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const entry = { resolve, reject, settled: false, timer: null, onAbort: null, signal };
      entry.timer = setTimeout(() => {
        if (entry.settled) return;
        entry.settled = true;
        settle(entry);
        reject(new InFlightBusy());
      }, waitMs);
      if (signal) {
        entry.onAbort = () => {
          if (entry.settled) return;
          entry.settled = true;
          settle(entry);
          const at = waiting.indexOf(entry);
          if (at >= 0) waiting.splice(at, 1);
          reject(abortError());
        };
        signal.addEventListener("abort", entry.onAbort, { once: true });
      }
      waiting.push(entry);
    });
  };
  return {
    /** Runs `work` in its turn; throws `InFlightBusy` when no turn came within `waitMs`. */
    async run(work, signal = null) {
      await turn(signal);
      if (signal?.aborted) {
        release();
        throw abortError();
      }
      try {
        return await work();
      } finally {
        release();
      }
    },
    /** Running and waiting now, for tests and logs. */
    counts: () => ({ running, waiting: waiting.filter((entry) => !entry.settled).length }),
  };
}
