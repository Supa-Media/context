/**
 * A cap on how many pieces of heavy work one gateway isolate does at once (`projects/context-mcp-memory`, 2026-12-05).
 *
 * Every request in an isolate shares its 128 MB. A heavy one (an orient, a search, a folder fetch, a batch of note
 * reads, a picture) holds megabytes for as long as it runs, and a few at once went past the limit; Cloudflare then
 * killed every request in the isolate, light ones too. Past the cap a request waits its turn here, first come first
 * served and holding almost nothing, and one that waits longer than `waitMs` is told so, never run late.
 *
 * **A caller may hang up** (2027-01-02). A Worker stops a cancelled request where it stands: no `finally` runs, no
 * timer fires, nothing it awaits comes back. A plain count gave such a turn to nobody ever again, so two hang-ups
 * closed the batch reads of an isolate until it was replaced. So a turn is a lease its own request keeps renewing
 * while it lives, and so is a place in the line: what a dead request held is free soon after.
 *
 * Per isolate and best effort: another isolate keeps its own count.
 */

const LOOK_AGAIN_MS = 40;
/** Long enough that a request kept from its timers by another's work is not taken for a dead one. */
const LEASE_MS = 10_000;
/** A place in the line is renewed at every look, and losing one costs a living request only its place. */
const PLACE_MS = 1_000;

/**
 * @param {{limit: number, waitMs: number, leaseMs?: number, now?: () => number, timers?: {setTimeout: Function, setInterval: Function, clearInterval: Function}}} cap
 *   `now` and `timers` are for tests: a dead request is one whose timers no longer fire.
 * @returns {{run: <T>(work: () => Promise<T>) => Promise<T | null>, counts: () => {running: number, waiting: number}}}
 *   `run` answers `null` when no turn came within `waitMs`; the work never ran then.
 */
export function leasedTurns({ limit, waitMs, leaseMs = LEASE_MS, now = () => Date.now(), timers = globalThis }) {
  /** Turn to when its lease ends; the same for a place in the line, first come first. */
  const held = new Map();
  const line = new Map();
  const forgetDead = () => {
    for (const leases of [held, line]) for (const [who, until] of leases) if (until <= now()) leases.delete(who);
  };
  /** Whether `who` may start: a turn is free, and not owed to somebody who came before. */
  const mayStart = (who) => {
    forgetDead();
    let free = limit - held.size;
    for (const ahead of line.keys()) {
      if (ahead === who) break;
      free -= 1;
    }
    return free > 0;
  };
  const renew = (leases, who, ms) => leases.set(who, now() + ms);
  return {
    async run(work) {
      const who = Symbol("turn");
      const until = now() + waitMs;
      while (!mayStart(who)) {
        if (now() >= until) {
          line.delete(who);
          return null;
        }
        renew(line, who, PLACE_MS);
        await new Promise((resolve) => timers.setTimeout(resolve, LOOK_AGAIN_MS));
      }
      line.delete(who);
      renew(held, who, leaseMs);
      const alive = timers.setInterval(() => renew(held, who, leaseMs), leaseMs / 5);
      try {
        return await work();
      } finally {
        timers.clearInterval(alive);
        held.delete(who);
      }
    },
    /** Running and waiting now, for tests and logs. */
    counts: () => {
      forgetDead();
      return { running: held.size, waiting: line.size };
    },
  };
}
