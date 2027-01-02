/**
 * A cap on how many pieces of heavy work one isolate does at once, for work whose caller may hang up.
 *
 * `inFlight.js` hands a turn from the request that ends to the next one waiting. A cancelled request runs no `finally`
 * and wakes for nothing in a Worker, so there its turn, or the one handed to it, is never given back. Here a turn is a
 * lease that anybody may take once it has run out, and each request waits on its own timer.
 */

const LOOK_AGAIN_MS = 40;

/**
 * @param {{limit: number, waitMs: number, leaseMs: number, now?: () => number}} cap `leaseMs` is longer than any caller waits
 * @returns {{run: <T>(work: () => Promise<T>) => Promise<T | null>}} `null` when no turn came within `waitMs`
 */
export function leasedTurns({ limit, waitMs, leaseMs, now = Date.now }) {
  const held = new Map();
  const take = () => {
    for (const [turn, until] of held) if (until <= now()) held.delete(turn);
    if (held.size >= limit) return null;
    const turn = Symbol("turn");
    held.set(turn, now() + leaseMs);
    return turn;
  };
  return {
    async run(work) {
      const until = now() + waitMs;
      let turn = take();
      while (turn === null) {
        if (now() >= until) return null;
        await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS));
        turn = take();
      }
      try {
        return await work();
      } finally {
        held.delete(turn);
      }
    },
  };
}
