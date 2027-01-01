/**
 * The calls about lifecycle steps a workspace object answers (`lifecycleAsks.js`), and what a sheet's save hands over:
 * a sheet handed over, the sheets whose saves this object has not read, for a check-in's sweep
 * (the gateway's `apps/unreadSheets.js`), and the names with no inbox, for orient's health. Each judged as a read is.
 */

/** A sheet's text handed to the row index (`sheetIndex.js`), which Projects answers from. Never fails the hand-over: a missed save leaves that sheet behind, and the next sweep names it. */
function sheetHandedOver(app, { path, text, etag = null, sealed }) {
  try {
    if (typeof text === "string") app.sheetRead({ path, text, etag, sealed: sealed === true });
  } catch (error) {
    console.log(JSON.stringify({ event: "lifecycle_rows_failed", error: String(error?.name ?? "Error") }));
  }
}

const watched = (answer) => ({ app }, fields, sees) => ({ served: true, ...answer(app, fields, sees) });

export const projectOps = Object.freeze({
  // Names only, no note read (`packages/projects/rules/inbox.js`).
  "ws.lifecycle.unreached": watched((app, fields) => ({ unreached: app.lifecycleAsks.unreached(Array.isArray(fields.names) ? fields.names : []) })),
  "ws.lifecycle.stale": watched((app, _fields, sees) => {
    app.oldTables.again();
    const late = app.lifecycleAsks.stale(sees);
    app.lifecycleAsks.checkSome();
    return { paths: [...new Set([...late, ...app.sheetsBehind(sees)])] };
  }),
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
