/**
 * The gateway's half of the auto-done sync (`lifecycleFinish.js`): every lifecycle sheet a tool call saves (an agent's
 * `write` of the sheet, a `rows` edit of it) is followed by the project's front note set to `status: finished` with
 * the day, once no step is left open. The note is saved as an app save is, through its editing history, on the version
 * it read (`replaceNoteText`, `onlyCurrent`), so somebody typing in it at that moment wins and nothing is merged over.
 * Only a note the caller may see is changed: a sheet someone can edit never reaches a note held back from them.
 */

import { readDocument as readCollaborationDocument } from "@context/collaboration";
import { isEncryptedNote } from "../encryption.js";
import { announceCommittedToPresence } from "../live/presence.js";
import { canSee } from "../privacy/engine.js";
import { loadPrivacyState } from "../privacy/state.js";
import { replaceNoteText } from "../tools/notes/replaceInObject.js";
import { finishedDay, finishedNoteText, lifecycleFinished, LIFECYCLE_FILE, projectNotesFor } from "./lifecycleFinish.js";
import { DEFAULT_PROJECT_ROOTS } from "./projectPaths.js";

/** A structured line: the workspace and the outcome, never a path or a word of a note. */
function said(store, outcome) {
  try {
    console.log(JSON.stringify({ event: "lifecycle_finished", outcome, ...(typeof store?.actor?.workspaceId === "string" ? { workspace: store.actor.workspaceId } : {}) }));
  } catch {
    // Saying it never fails the save.
  }
}

/**
 * After the sheet `sheetPath` was saved as `text`: when no step is left open, the project's front note (the first of
 * its front-note names that exists) gets `status: finished` and the day. `{finished: path}`, `{kept: reason}`, or null
 * for a sheet that is no project's own or still has an open step. Never throws: a sync is never worth a failed save.
 */
export async function finishProjectFor(store, sheetPath, text, { scope = null, roots = DEFAULT_PROJECT_ROOTS, now = () => new Date() } = {}) {
  if (!lifecycleFinished(text)) return null;
  const notes = projectNotesFor(sheetPath, roots);
  if (notes === null || typeof store?.get !== "function") return null;
  try {
    // With the caller's scope, only a note it may see: its privacy as every tool loads it.
    const privacy = scope === null ? null : await loadPrivacyState(store);
    if (privacy?.error) {
      said(store, "privacy_unreadable");
      return { kept: "privacy_unreadable" };
    }
    for (const path of notes) {
      if (privacy !== null && !canSee(path, scope, privacy.rules, privacy.overrides)) continue;
      const found = await store.get(path);
      if (found === null || found === undefined) continue;
      // Asked of the stored text first, so a project already done starts no editing history: nothing is written.
      const stored = await found.text();
      if (typeof stored === "string" && !isEncryptedNote(stored) && finishedNoteText(stored, "2000-01-01") === null) {
        said(store, "kept");
        return { kept: "done_already" };
      }
      const current = await readCollaborationDocument(store, path);
      if (typeof current?.text !== "string" || isEncryptedNote(current.text)) {
        said(store, "unreadable");
        return { kept: "unreadable" };
      }
      const after = finishedNoteText(current.text, finishedDay(now()));
      if (after === null) {
        said(store, "kept");
        return { kept: "done_already" };
      }
      const result = await replaceNoteText(store, path, { expectedEtag: current.etag, onlyCurrent: true, text: after });
      await announceCommittedToPresence(store, path, result);
      said(store, "written");
      return { finished: path };
    }
    said(store, "no_note");
    return { kept: "no_note" };
  } catch (error) {
    said(store, String(error?.code ?? "error").slice(0, 40));
    return { kept: "error" };
  }
}

const WRAPPED = new WeakMap();

/**
 * `store` for one tool call, as `scope`, with each lifecycle sheet it saves followed by `finishProjectFor`. The note's own save
 * goes through the store underneath, so it never runs the sync again.
 */
export function finishingStore(store, { scope, roots = DEFAULT_PROJECT_ROOTS } = {}) {
  if (!store || typeof store.put !== "function") return store;
  const held = WRAPPED.get(store)?.get(scope);
  if (held !== undefined) return held;
  const wrapped = Object.create(store);
  wrapped.put = async (path, body, options) => {
    const put = await store.put(path, body, options);
    if (!put || typeof path !== "string" || !path.endsWith(LIFECYCLE_FILE)) return put;
    const text = typeof body === "string" ? body : body instanceof Uint8Array ? new TextDecoder().decode(body) : null;
    if (text !== null && !isEncryptedNote(text)) await finishProjectFor(store, path.replace(/^\/+/, ""), text, { scope: typeof scope === "string" ? scope : null, roots });
    return put;
  };
  if (!WRAPPED.has(store)) WRAPPED.set(store, new Map());
  WRAPPED.get(store).set(scope, wrapped);
  return wrapped;
}
