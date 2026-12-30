/**
 * Prime only identities that the version probe says need a read. Bodies
 * still go through the normal budget and visibility checks. The read view
 * and its answers expire with this window, including on retry.
 */
export async function projectionReader(store, window, census, stored, cap) {
  const single = path => store.get(path);
  if (typeof store.oneRead !== "function" || cap < 2) return single;
  // A timestamp:size fallback has no strong version to compare.
  const changed = window.filter(path => stored.get(path) !== census.get(path) && !census.get(path)?.includes(":"))
    .slice(0, Math.min(100, cap));
  if (changed.length < 2) return single;
  const view = store.oneRead(store);
  if (typeof view.prime !== "function" || typeof view.noteAt !== "function") return single;
  try {
    await view.prime(changed);
  } catch {
    // Do not keep a rejected batch. Ask individually on the same reader.
    return single;
  }
  const primed = new Set(changed);
  return async path => {
    if (!primed.has(path)) return single(path);
    // A move followed by an edit can put private bytes under a key remembered
    // for a team path. A mismatch must defer indexing, never signal deletion.
    const row = await view.noteAt(path);
    if (!row?.etag || row.etag !== census.get(path)) throw new Error("projection row changed");
    const object = await view.get(path);
    if (!object || object.etag !== row.etag) throw new Error("projection body changed");
    return object;
  };
}
