// Each store belongs to one workspace object. Only root scans share this queue.
const tails = new WeakMap();

/** `run(waited)` in its turn, or `value: null` where the turn did not come within `waitMs` (2 minutes were seen on 2026-12-24). */
export async function limitWorkspaceGrep(store, enabled, run, { waitMs = WIDE_GREP_WAIT_MS } = {}) {
  if (!enabled) return { value: await run(false), queueWaitMs: 0 };
  const previous = tails.get(store);
  let release;
  const done = new Promise(resolve => { release = resolve; });
  tails.set(store, done);
  const waitingAt = Date.now();
  let inTurn = true;
  try {
    if (previous) inTurn = await inTime(previous, waitMs);
    const queueWaitMs = Date.now() - waitingAt;
    if (!inTurn) return { value: null, queueWaitMs };
    return { value: await run(previous !== undefined), queueWaitMs };
  } finally {
    const leave = () => {
      if (tails.get(store) === done) tails.delete(store);
      release();
    };
    // One that gave up still stands between its neighbours: the next may start only once the one before it is over.
    if (inTurn) leave();
    else previous.then(leave);
  }
}

/** Whether `turn` came within `waitMs`. */
async function inTime(turn, waitMs) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(false), waitMs); });
  try {
    return await Promise.race([turn.then(() => true), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Turns for a search of the whole workspace, taken before its file list is read (SUPA-203, 2026-12-24): each one holds
 * every live row, about 5 MB for 13,000 files, so 25 at once passed the object's 128 MB and it was reset.
 *
 * `WIDE_GREPS` run at once, not one: in a normal hour most searches overlap one or two others, and a strict line would
 * back up. A search that waits holds only its request. The line is bounded both ways, so it can neither grow without
 * end nor go on serving callers that gave up: past `WIDE_GREPS_WAITING`, or after `WIDE_GREP_WAIT_MS`, a search is told
 * to narrow itself or ask again (`GREP_BUSY`).
 */
export const WIDE_GREPS = 4;
export const WIDE_GREPS_WAITING = 40;
export const WIDE_GREP_WAIT_MS = 20_000;
export const GREP_BUSY = "too many large searches are running: pass prefix with a smaller folder, or try again in a few seconds";

const lines = new WeakMap();

/**
 * A turn: `end()`, to be called once it is over (again does nothing), and `waitedMs`, 0 where a place was free. Null where
 * the line is full or too slow.
 */
export async function takeWideGrepTurn(store, { waitMs = WIDE_GREP_WAIT_MS } = {}) {
  const line = lines.get(store) ?? { open: 0, waiting: [] };
  lines.set(store, line);
  const turn = (waitedMs) => {
    let over = false;
    const end = () => {
      if (over) return;
      over = true;
      const next = line.waiting.shift();
      // The place goes straight to the next in line, so a newcomer cannot slip in between.
      if (next) next();
      else line.open -= 1;
    };
    return { end, waitedMs };
  };
  if (line.open < WIDE_GREPS) {
    line.open += 1;
    return turn(0);
  }
  if (line.waiting.length >= WIDE_GREPS_WAITING) return null;
  const waitingAt = Date.now();
  return await new Promise((resolve) => {
    const start = () => {
      clearTimeout(timer);
      resolve(turn(Date.now() - waitingAt));
    };
    const timer = setTimeout(() => {
      line.waiting.splice(line.waiting.indexOf(start), 1);
      resolve(null);
    }, waitMs);
    line.waiting.push(start);
  });
}
