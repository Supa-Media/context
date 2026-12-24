// Each store belongs to one workspace object. Only root scans share this queue.
const tails = new WeakMap();

export async function limitWorkspaceGrep(store, enabled, run) {
  if (!enabled) return { value: await run(), queueWaitMs: 0 };
  const previous = tails.get(store);
  let release;
  const done = new Promise(resolve => { release = resolve; });
  tails.set(store, done);
  const waitingAt = Date.now();
  try {
    if (previous) await previous;
    const queueWaitMs = Date.now() - waitingAt;
    return { value: await run(), queueWaitMs };
  } finally {
    if (tails.get(store) === done) tails.delete(store);
    release();
  }
}
