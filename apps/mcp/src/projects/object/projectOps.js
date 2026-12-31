/**
 * The calls about lifecycle steps a workspace object answers (`lifecycleAsks.js`), and what a sheet's save hands over:
 * a sheet handed over, the sheets whose saves this object has not read, for a check-in's sweep
 * (`orient/lifecycleSweep.js`), and the names with no inbox, for orient's health. Each judged as a read is.
 */

/** A lifecycle sheet's text kept at its save, for the Projects List's index (`projectSheets.js`); never fails the hand-over. */
function sheetHandedOver(store, fields) {
  try {
    store.facts?.projectSheetSaved?.({ path: fields.path, text: fields.text, etag: typeof fields.etag === "string" ? fields.etag : null, sealed: fields.sealed === true });
  } catch {
    // The index is derived: a missed save leaves that sheet behind, and the List reads it the old way.
  }
}

const watched = (answer) => (store, fields, sees) => (store.lifecycleAsks === undefined ? { served: false } : { served: true, ...answer(store, fields, sees) });

export const projectOps = Object.freeze({
  // Names only, no note read (`packages/projects/rules/inbox.js`).
  "ws.lifecycle.unreached": watched((store, fields) => ({ unreached: store.lifecycleAsks.unreached(Array.isArray(fields.names) ? fields.names : []) })),
  "ws.lifecycle.stale": watched((store, _fields, sees) => ({ paths: [...new Set([...store.lifecycleAsks.stale(sees), ...(store.facts?.projectSheetStale?.(sees) ?? [])])] })),
  "ws.lifecycle.unknown": watched((store, _fields, sees) => ({ unknown: store.lifecycleAsks.unknown(sees) })),
  "ws.lifecycle.saved": watched((store, fields, sees) => {
    const path = typeof fields.path === "string" ? fields.path : "";
    if (path === "" || !sees(path)) return { watched: false };
    sheetHandedOver(store, fields);
    return store.lifecycleAsks.saved({ path, text: fields.text });
  }),
});

/** A sheet's save is also a lifecycle's, whatever the form watch makes of it; never fails it. */
export function projectSheetKept(store, fields) {
  sheetHandedOver(store, fields);
  if (store.lifecycleAsks === undefined) return;
  try {
    store.lifecycleAsks.saved({ path: fields.path, text: fields.text });
  } catch {
    console.log(JSON.stringify({ event: "lifecycle_asks_failed" }));
  }
}
