/**
 * The calls about lifecycle steps a workspace object answers (`lifecycleAsks.js`), and what a sheet's save hands over:
 * a sheet handed over, the sheets whose saves this object has not read, for a check-in's sweep
 * (`projects/lifecycleSweep.js`), and the names with no inbox, for orient's health. Each judged as a read is.
 */

/** A lifecycle sheet's text kept at its save, for the Projects List's index (`projectSheets.js`); never fails the hand-over. */
function sheetHandedOver(app, fields) {
  try {
    app.facts.projectSheetSaved?.({ path: fields.path, text: fields.text, etag: typeof fields.etag === "string" ? fields.etag : null, sealed: fields.sealed === true });
  } catch {
    // The index is derived: a missed save leaves that sheet behind, and the List reads it the old way.
  }
}

const watched = (answer) => ({ app }, fields, sees) => ({ served: true, ...answer(app, fields, sees) });

export const projectOps = Object.freeze({
  // Names only, no note read (`packages/projects/rules/inbox.js`).
  "ws.lifecycle.unreached": watched((app, fields) => ({ unreached: app.lifecycleAsks.unreached(Array.isArray(fields.names) ? fields.names : []) })),
  "ws.lifecycle.stale": watched((app, _fields, sees) => ({ paths: [...new Set([...app.lifecycleAsks.stale(sees), ...(app.facts.projectSheetStale?.(sees) ?? [])])] })),
  "ws.lifecycle.unknown": watched((app, _fields, sees) => ({ unknown: app.lifecycleAsks.unknown(sees) })),
  "ws.lifecycle.saved": watched((app, fields, sees) => {
    const path = typeof fields.path === "string" ? fields.path : "";
    if (path === "" || !sees(path)) return { watched: false };
    sheetHandedOver(app, fields);
    return app.lifecycleAsks.saved({ path, text: fields.text });
  }),
});

/** A sheet's save is also a lifecycle's, whatever the form watch makes of it; never fails it. */
export function projectSheetKept({ app }, fields) {
  sheetHandedOver(app, fields);
  try {
    app.lifecycleAsks.saved({ path: fields.path, text: fields.text });
  } catch {
    console.log(JSON.stringify({ event: "lifecycle_asks_failed" }));
  }
}
