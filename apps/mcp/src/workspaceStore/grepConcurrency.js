// Each store belongs to one workspace object. Only root scans share this queue.
const tails = new WeakMap();

export async function limitWorkspaceGrep(store, fields, enabled, run) {
  if (!enabled || (typeof fields.folder === 'string' && fields.folder.replace(/^\/+|\/+$/g, '') !== '')) return run();
  const previous = tails.get(store);
  let release;
  const done = new Promise(resolve => { release = resolve; });
  tails.set(store, done);
  try {
    if (previous) await previous;
    return await run();
  } finally {
    if (tails.get(store) === done) tails.delete(store);
    release();
  }
}
