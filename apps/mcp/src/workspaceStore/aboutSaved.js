/**
 * What a project's `about.md` sets off in the workspace object, when its bytes are saved and when its tree row lands
 * or moves: its lifecycle asks are read again, and its holder is noted (`projectHolders.js`, SUPA-255: a project's
 * `assignee:` handed on, or its status done, is an obligation fulfilled). A bot's own card may change what Agent Mail shows of it (`botStates.js`). A failure is a code in the log, never a
 * path, and never stops the save.
 */

import { propsOf } from "./commentReach.js";

const NOTE_KEY = /^notes\/([A-Za-z0-9-]{1,128})\.md$/;

function holderSaved(store, path, noteId, { written, hand = null }) {
  try {
    const change = store.projectHolders?.saved(path, noteId);
    // The one it was passed to starts now, not at its next hourly look (`projectHandoff.js`, SUPA-473).
    if (change?.to && change.to !== change.from && store.projectHandoff === true) store.workWake?.soon(change.to);
    // A save ends its time with the manager (`projectLimits.js`). A row alone landing after its bytes is no second save.
    const props = written || change ? propsOf(store.facts, path) : null;
    if (written || change) store.projectLimits?.saved(noteId, change, props?.cant);
    // Finished: it waits with whoever asked for it (`projectFinished.js`, SUPA-493).
    store.projectFinished?.saved(noteId, change, props, hand);
  } catch {
    console.log(JSON.stringify({ event: "project_holders_failed", noteId }));
  }
}

/** A note's bytes changed (`texObjects` `onPut`, with `change.changed` true): `key` is `notes/<id>.md`. */
export function aboutSaved(store, key, { saver = null, own = false } = {}) {
  const noteId = NOTE_KEY.exec(key)?.[1];
  const path = noteId && store?.rows.byNoteId(noteId)?.path;
  if (!path?.endsWith("/about.md")) return;
  store.lifecycleAsks.treeChanged({ paths: [path] });
  // Not `own`: from the app, by the person themselves, not through an AI client of theirs (`noteSavers.js`).
  holderSaved(store, path, noteId, { written: true, hand: own === true ? null : saver });
  store.botStates?.cardSaved(path);
}

/** A tree change: a new project's row lands after its bytes, so its first holder is seen here, not on the save. */
export function aboutRowsChanged(store, change) {
  for (const path of Array.isArray(change?.paths) ? change.paths : []) {
    if (typeof path !== "string" || !path.endsWith("/about.md")) continue;
    const noteId = store.rows.byPath?.(path)?.noteId;
    if (noteId) holderSaved(store, path, noteId, { written: false });
  }
}
