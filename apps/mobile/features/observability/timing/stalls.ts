/** Only these labels may reach the timing queue. */
export const STALL_PARTS = ["list-read", "list-write", "titles-read", "titles-write", "tree", "addresses", "links", "home", "adopt", "search", "note-write"] as const;
type Part = (typeof STALL_PARTS)[number];
export const STALL_MS = 250;
const MIN_WORK_MS = 50;

interface Window {
  now: () => number;
  longest: number;
  part: Part | "other";
}

let active: Window | undefined;

/** Measure only uninterrupted work. Waiting for I/O leaves the thread free to answer taps. */
export function during<T>(part: Part, work: () => T extends PromiseLike<unknown> ? never : T): T {
  const tick = active;
  if (!tick) return work();
  const start = tick.now();
  try {
    return work();
  } finally {
    const ms = tick.now() - start;
    if (ms >= MIN_WORK_MS && ms > tick.longest) {
      tick.longest = ms;
      tick.part = STALL_PARTS.includes(part) ? part : "other";
    }
  }
}

export function watchStalls(): () => void {
  // Mirror code also runs without a native app or a timing queue.
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- see above.
  const { now, noteTiming } = require("./queue") as typeof import("./queue");
  const tick: Window = { now, longest: 0, part: "other" };
  active = tick;
  let due = now() + STALL_MS;
  const timer = setInterval(() => {
    const end = now();
    if (end - due >= STALL_MS) {
      noteTiming({ kind: "wait", name: `held-${tick.part}`, end: "ok" }, due, end);
    }
    due = end + STALL_MS;
    tick.longest = 0;
    tick.part = "other";
  }, STALL_MS);
  return () => {
    clearInterval(timer);
    if (active === tick) active = undefined;
  };
}
