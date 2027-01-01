/**
 * The calls about lifecycle steps a workspace object answers (`lifecycleAsks.js`), and what a sheet's save hands over:
 * a sheet handed over, the sheets whose saves this object has not read, for a check-in's sweep
 * (the gateway's `apps/unreadSheets.js`), and the names with no inbox, for orient's health. Each judged as a read is.
 */

import { isLifecyclePath } from "./projectSheets.js";
import { logRowsCheck } from "./lifecycleRowsCheck.js";

/** A lifecycle sheet's text kept at its save, for the Projects List's index (`projectSheets.js`); never fails the hand-over. */
function sheetHandedOver(app, fields) {
  try {
    app.facts.projectSheetSaved?.({ path: fields.path, text: fields.text, etag: typeof fields.etag === "string" ? fields.etag : null, sealed: fields.sealed === true });
  } catch {
    // The index is derived: a missed save leaves that sheet behind, and the List reads it the old way.
  }
}

/** Beside today's own reading of the sheet, the row index's, counted where the two differ (`lifecycleRowsCheck.js`). */
function besideRows(app, { path, text, etag = null, sealed }) {
  try {
    // Kept at this very version, or there is nothing to hold it against: an older save arriving late, the app off.
    if (typeof text !== "string" || app.sheetRead({ path, text, etag, sealed: sealed === true }).kept !== true) return;
    const { noteId, size } = app.rows.byPath(path) ?? {};
    if (typeof noteId !== "string") return;
    const answer = app.sheetRows("lifecycle", { files: [noteId] }, () => true);
    logRowsCheck(noteId, text, answer.rows, app.sheetColumns("lifecycle"), app.sheetFlags("lifecycle", (each) => each === path)[0], typeof size === "number");
  } catch (error) {
    console.log(JSON.stringify({ event: "lifecycle_rows_check_failed", error: String(error?.name ?? "Error") }));
  }
}

const watched = (answer) => ({ app }, fields, sees) => ({ served: true, ...answer(app, fields, sees) });

export const projectOps = Object.freeze({
  // Names only, no note read (`packages/projects/rules/inbox.js`).
  "ws.lifecycle.unreached": watched((app, fields) => ({ unreached: app.lifecycleAsks.unreached(Array.isArray(fields.names) ? fields.names : []) })),
  "ws.lifecycle.stale": watched((app, _fields, sees) => {
    const late = app.lifecycleAsks.stale(sees);
    app.lifecycleAsks.checkSome();
    return { paths: [...new Set([...late, ...(app.facts.projectSheetStale?.(sees) ?? []), ...app.sheetsBehind(sees)])] };
  }),
  "ws.lifecycle.unknown": watched((app, _fields, sees) => ({ unknown: app.lifecycleAsks.unknown(sees) })),
  "ws.lifecycle.saved": watched((app, fields, sees) => {
    const path = typeof fields.path === "string" ? fields.path : "";
    if (path === "" || !sees(path)) return { watched: false };
    sheetHandedOver(app, fields);
    if (isLifecyclePath(path)) besideRows(app, fields);
    else app.sheetRead({ path, text: fields.text, etag: fields.etag ?? null, sealed: fields.sealed === true });
    return app.lifecycleAsks.saved({ path, text: fields.text });
  }),
});

/** A sheet's save is also a lifecycle's, whatever the form watch makes of it; never fails it. */
export function projectSheetKept({ app }, fields) {
  sheetHandedOver(app, fields);
  if (isLifecyclePath(fields.path)) besideRows(app, fields);
  try {
    app.lifecycleAsks.saved({ path: fields.path, text: fields.text });
  } catch {
    console.log(JSON.stringify({ event: "lifecycle_asks_failed" }));
  }
}
