/**
 * A whole-note save's editing history: in the workspace object in one call where the store offers it
 * (`store/idLayout.js` `replaceInObject`, `workspaceStore/collabReplace.js`), else the engine through the store.
 *
 * The object runs the same engine on its own storage, so the answer and every refusal are the same: a conflict is a
 * `CONFLICT` either way. A call that fails on the way (the object unreachable) runs the engine here instead. That is
 * safe because the engine only ever commits on the version it read: had the object committed, the version has moved
 * and the save here is refused as a conflict, never applied twice.
 */
import { CollaborationError, readDocument, replaceText } from "@context/collaboration";
import { phaseTook } from "../../mcp/phase.js";

export async function replaceNoteText(store, path, input) {
  if (input?.onlyCurrent === true && typeof store?.replaceInObject === "function") {
    let answer = null;
    let threw = false;
    try {
      answer = await store.replaceInObject(path, { expectedEtag: input.expectedEtag, text: input.text });
    } catch {
      answer = null;
      threw = true;
    }
    // Every save that leaves the object runs the editing engine here, holding the note's whole history in the
    // gateway isolate: said by why, never the path (`projects/context-mcp-memory`, 2026-12-05).
    if (answer === null || answer === undefined || answer.served === false) {
      const why = threw ? "object_threw" : answer?.served === false ? `declined_${typeof answer.reason === "string" ? answer.reason : "unknown"}` : "no_object_door";
      console.log(JSON.stringify({ event: "collab_engine_in_gateway", workspace: store.workspaceId ?? null, why }));
    }
    if (answer?.served === false) {
      // Declined by the object: why, and what it spent first, beside the engine's run from here (`inside:collab_declined_*`).
      if (typeof answer.reason === "string") phaseTook(store, `collab_declined_${answer.reason}`, Number.isFinite(answer.took) ? answer.took : 0);
    } else if (answer !== null && answer !== undefined) {
      // How long the object spent on it by its own clock, beside the call's whole trip (`obj:ws.collab.replace`).
      phaseTook(store, "collab_replace", answer.took);
      recordSaveShape(store, answer);
      if (answer.error) throw new CollaborationError(String(answer.error.code ?? "STORAGE_WRITE_FAILED"), String(answer.error.message ?? "collaboration save failed"));
      if (answer.result && typeof answer.result === "object") return answer.result;
    }
  }
  return await replaceText(store, path, input);
}

/**
 * The note's current editing text and etag after a save was refused as a conflict: read in its workspace object where
 * the store offers that (`readInObject`), so the gateway does not load the whole history to say what changed; else
 * the engine through the store, as before. `null` when neither answers.
 */
export async function currentAfterConflict(store, path) {
  return (await currentInObject(store, path)) ?? (await readDocument(store, path).catch(() => null));
}

/** The note's editing text, etag and document id as its workspace object serves them, or `null` where it does not. */
export async function currentInObject(store, path) {
  const view = typeof store?.oneRead === "function" ? store.oneRead(store) : store;
  if (typeof view?.readInObject !== "function") return null;
  const answer = await view.readInObject(path).catch(() => null);
  const doc = answer?.collaboration;
  return doc && typeof doc.etag === "string" && typeof doc.text === "string" ? doc : null;
}

/**
 * What a save refused as a conflict is told. A mail send (`mailOwn`) only tries again and never shows the text, and a
 * busy mail note conflicts often: loading its whole editing history in the gateway for it filled the isolate
 * (`projects/context-mcp-memory`, 2026-12-05), so it is told the conflict alone. Any other write gets the current text.
 */
export async function conflictRefusal(store, path, { mailOwn = false } = {}) {
  const bare = "conflict: note changed since you read it; re-read and try again";
  if (mailOwn) return bare;
  const current = await currentAfterConflict(store, path);
  if (current === null) return bare;
  return (
    `conflict: note changed since you read it (current etag ${current.etag}). ` +
    `Re-read, merge your change into the current content below, and write again.\n\n${current.text}`
  );
}

/** The engine's codes that say the storage failed, not that the note moved. */
const STORAGE_FAILURES = new Set(["STORAGE_WRITE_FAILED", "CORRUPT_STATE", "UNSUPPORTED_STORAGE"]);

/**
 * What a whole-note save is told when it failed for some other reason than a version that moved, and the log line that
 * says why. Every such failure used to be answered as a concurrent change and logged nowhere, so a storage object
 * reset mid-save read as somebody else's edit and could not be counted (SUPA-489). Never the path or the text.
 */
export function failedSaveRefusal(store, error) {
  const code = typeof error?.code === "string" ? error.code : null;
  // Every other refusal of the engine's is about the version written from (`BASE_MISSING`, `GENERATION_MISMATCH`,
  // `CONCURRENT_WRITE`): a conflict, as before. An error that is not the engine's is the storage failing under it.
  const failed = error?.name !== "CollaborationError" || STORAGE_FAILURES.has(code) || code === "NOTE_TOO_LARGE";
  if (!failed) return "conflict: note changed while it was being merged; re-read and try again";
  console.log(JSON.stringify({ event: "collab_save_failed", workspace: store?.workspaceId ?? null, code, error: String(error?.message ?? "").slice(0, 160) }));
  if (code === "NOTE_TOO_LARGE") return "nothing was saved: this note is over the 4 MB a note can be. Split it into smaller notes.";
  return "the save did not finish because storage failed, not because the note changed. It may or may not have been saved: read the note before writing it again.";
}

/** The size bucket of a document state of `bytes`: the history's snapshot is most of it. */
export function stateBucket(bytes) {
  if (bytes < 16 * 1024) return "small";
  if (bytes < 256 * 1024) return "medium";
  if (bytes < 2 * 1024 * 1024) return "large";
  return "huge";
}

/**
 * A save's shape beside its timings, so a slow save can be told apart (2026-11-06): its whole trip by the size of its
 * document state (`inside:collab_trip_<bucket>`), how long it waited before the object ran it (`collab_waited`),
 * its state and everything it wrote in KB (`collab_state_kb`, `collab_written_kb`), and its writes
 * (`collab_writes`, three on a first try). Sizes only, never content. These are not times though they sit in the
 * timing columns: the timings workflow prints them as they are.
 */
function recordSaveShape(store, answer) {
  const sizes = answer?.sizes;
  if (Number.isFinite(answer?.trip) && Number.isFinite(sizes?.state)) phaseTook(store, `collab_trip_${stateBucket(sizes.state)}`, answer.trip);
  if (Number.isFinite(answer?.waited)) phaseTook(store, "collab_waited", answer.waited);
  if (Number.isFinite(sizes?.state)) phaseTook(store, "collab_state_kb", Math.round(sizes.state / 1024));
  if (Number.isFinite(sizes?.written)) phaseTook(store, "collab_written_kb", Math.round(sizes.written / 1024));
  if (Number.isFinite(sizes?.writes)) phaseTook(store, "collab_writes", sizes.writes);
}
