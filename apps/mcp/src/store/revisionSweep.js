/**
 * The sweep for documents nobody saves again (`projects/context-mcp-memory`, SUPA-174). A document's older saved
 * versions leave its workspace object only behind a save of that same document (`workspaceRouting.js`
 * `pruneRevisions`), and a version whose bucket copy died with its isolate is copied back only then. A note saved
 * once and never again keeps both for good. So every save also takes one other document, in key order and round
 * the workspace, and prunes it the same way: the same caps, the same bucket check, behind the response.
 *
 * Bounded so it can never be what fills an isolate: one listing of one document's folder name, and that document's
 * state read only when it is small. A large state is logged and left, as a large version is (`REMIRROR_MAX_BYTES`).
 */

import { REVISIONS } from "../workspaceStore/api.js";

export const DOCUMENTS = ".context/collaboration/v1/documents/";
/** A state larger than this is not read inside a request to sweep its document. */
export const SWEEP_STATE_MAX_BYTES = 2 * 1024 * 1024;
/** Workspaces whose place in the walk one isolate remembers; past it the oldest is forgotten and starts over. */
const CURSORS_KEPT = 500;

/** Where each workspace's walk stands in this isolate. Lost with the isolate, which only restarts the walk. */
const cursors = new Map();

function remember(workspaceId, cursor) {
  cursors.delete(workspaceId);
  if (cursor === null) return;
  cursors.set(workspaceId, cursor);
  if (cursors.size > CURSORS_KEPT) cursors.delete(cursors.keys().next().value);
}

/** For tests: forget every walk. */
export function forgetSweepCursors() {
  cursors.clear();
}

/**
 * Sweeps one document other than `savedId` (just pruned by its own save). Never deletes anything itself: the prune
 * it calls deletes only a version past the grace, named by no state, that the bucket holds.
 *
 * @param {{workspaceId: string, object: {list: Function, head: Function, get: Function}, savedId: string|null, prune: (documentId: string, bytes: string|Uint8Array) => Promise<void>, log: (event: string, fields: object) => void}} options
 * @returns {Promise<string|null>} the document swept, or null when none was
 */
export async function sweepOneDocument({ workspaceId, object, savedId, prune, log }) {
  const page = await object.list({ prefix: REVISIONS, delimiter: "/", limit: 1, ...(cursors.has(workspaceId) ? { cursor: cursors.get(workspaceId) } : {}) });
  const folder = page?.delimitedPrefixes?.[0] ?? null;
  // The end of the walk starts it again from the first document on the next save.
  remember(workspaceId, page?.truncated && typeof page.cursor === "string" ? page.cursor : null);
  if (folder === null) return null;
  const documentId = folder.slice(REVISIONS.length, -1);
  if (documentId === "" || documentId === savedId) return null;
  const stateKey = `${DOCUMENTS}${documentId}.json`;
  const head = await object.head(stateKey);
  // No state names anything: its versions are kept, never guessed at.
  if (head === null || head === undefined) return null;
  if (Number.isFinite(head.size) && head.size > SWEEP_STATE_MAX_BYTES) {
    log("workspace_revision_sweep_skipped", { workspaceId, document: documentId, bytes: head.size });
    return null;
  }
  const state = await object.get(stateKey);
  if (state === null || state === undefined) return null;
  await prune(documentId, await state.text());
  log("workspace_revision_swept", { workspaceId, document: documentId });
  return documentId;
}
