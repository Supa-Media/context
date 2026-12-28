/** Tell a tree watcher what changed (`paths: null` is everything); a watcher's failure is never the call's. */
export function changed(store, change) {
  if (typeof store.onTreeChange !== "function") return;
  try {
    store.onTreeChange(change);
  } catch {
    // The watcher catches up on its next change; the write has landed.
  }
}

/** The paths a row change touches, before and after, for a tree watcher (`store.onTreeChange`). */
export function pathsTouched(rows, ids, incoming = []) {
  const before = rows.get(ids).map((row) => row.path);
  return [...new Set([...before, ...incoming.map((row) => row?.path).filter((path) => typeof path === "string")])];
}

/** The rows a push gives another path, read before it lands, as `{from, to}`: a move may take a note out of reach (`treeHead.js`). */
export function renamedBy(rows, incoming) {
  if (!Array.isArray(incoming)) return [];
  const to = new Map(incoming.map((row) => [row?.id, row?.path]));
  return rows.get([...to.keys()]).filter((row) => to.get(row.id) !== row.path).map((row) => ({ from: row.path, to: to.get(row.id) }));
}
