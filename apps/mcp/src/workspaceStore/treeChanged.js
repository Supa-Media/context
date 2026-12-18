/** Tell a tree watcher what changed (`paths: null` is everything); a watcher's failure is never the call's. */
export function changed(store, change) {
  if (typeof store.onTreeChange !== "function") return;
  try {
    store.onTreeChange(change);
  } catch {
    // The watcher catches up on its next change; the write has landed.
  }
}
