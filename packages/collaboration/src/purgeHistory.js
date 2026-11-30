/**
 * Purging a live note's earlier versions, on an owner's ask (`docs/decisions/collaboration.md`, "An owner may purge a note's earlier versions").
 *
 * A document keeps `gc: false`, so its current snapshot still holds every character ever typed and deleted, and its
 * kept versions (revision files) and recovery journals hold whole earlier texts. Words taken out of a note are
 * therefore still in its editing history. This removes that history and leaves the note's Markdown as it is:
 *
 *  1. Accepted edits are rendered into the Markdown first (`ready`), so nothing a person saved is lost.
 *  2. Every kept version, the document's own records and any recovery journal naming it are deleted.
 *  3. The head is deleted on the version read, then the state; a state that moved meanwhile (a save landed) puts the
 *     head back and the purge is refused as a conflict, so the caller tries again.
 *  4. The versions are swept again, for one an idle save kept while this ran.
 *
 * The note is then as a note nobody has edited together: the next edit starts a new document from its Markdown, with
 * a new document id, so the history stays mergeable from there. A device still holding the old document is refused
 * as a generation mismatch and reopens the note: its old items are never merged back in.
 *
 * Reads no Markdown and writes none. Deletes of the purged records are unconditional: each is the old document's and
 * nothing writes them again once its head is gone, and a backup copy's version is not the object's.
 */

import { REVISION_PREFIX, ROOT, STRUCTURAL_PREFIX, documentKey, fail, headKey, parseJson, put, readObject, requireSupported } from "./storage.js";
import { readHead } from "./records.js";
import { headKeyAt } from "./address.js";
import { ready } from "./load.js";

async function listAll(store, prefix) {
  let cursor;
  const found = [];
  for (;;) {
    const result = await store.list({ prefix, cursor, limit: 100 });
    for (const object of result.objects || []) found.push(object.key);
    if (!result.truncated) return found;
    if (!result.cursor || result.cursor === cursor) throw fail("STORAGE_READ_FAILED", "could not enumerate collaboration history for purge");
    cursor = result.cursor;
  }
}

async function remove(store, key) {
  try {
    await store.delete(key);
  } catch (error) {
    throw fail("STORAGE_WRITE_FAILED", "collaboration history could not be removed", error);
  }
}

/** Every kept version, the document's own records but its state, and any journal naming it. Answers how many went. */
async function sweep(store, documentId) {
  const state = documentKey(documentId);
  const keys = [...(await listAll(store, `${REVISION_PREFIX}${documentId}/`)), ...(await listAll(store, `${ROOT}/documents/${documentId}/`))];
  let removed = 0;
  for (const key of new Set(keys)) {
    if (key === state) continue;
    await remove(store, key);
    removed += 1;
  }
  for (const key of await listAll(store, STRUCTURAL_PREFIX)) {
    const current = await readObject(store, key);
    if (!current) continue;
    let operation = null;
    try {
      operation = parseJson(current.text, "structural operation");
    } catch {
      continue;
    }
    if (operation.documentId !== documentId) continue;
    await remove(store, key);
    removed += 1;
  }
  return removed;
}

/**
 * Purge the editing history of the note at `path`. `{purged: false}` when nothing has edited it together;
 * `{purged: true, documentId, removed}` with the old document's id and how many records went beside its state and head.
 */
export async function purgeHistory(store, path) {
  requireSupported(store);
  if (typeof store.list !== "function" || typeof store.delete !== "function") throw fail("UNSUPPORTED_STORAGE", "purging collaboration history requires list and delete");
  const first = await readHead(store, path);
  if (!first) return { purged: false };
  if (first.status !== "active") throw fail("CONFLICT", "the note is moving or being deleted; try again when it is done");
  const loaded = await ready(store, path);
  const documentId = loaded.state.documentId;
  const stateKey = loaded.head.stateKey;
  let removed = await sweep(store, documentId);

  const key = await headKeyAt(store, path);
  const head = await readObject(store, key);
  if (!head || parseJson(head.text, "path head").documentId !== documentId) throw fail("PURGE_CONFLICT", "the note's editing history changed during the purge");
  const gone = await store.delete(key, { onlyIf: { etagMatches: head.etag } });
  if (gone === null && (await readObject(store, key))) throw fail("PURGE_CONFLICT", "the note's editing history changed during the purge");
  const state = await readObject(store, stateKey);
  if (state && state.etag !== loaded.stateEtag) {
    // A save landed after the history was read: put the head back so that save stays whole, and refuse.
    await put(store, key, head.text, { absent: true });
    throw fail("PURGE_CONFLICT", "the note was saved during the purge");
  }
  if (state) await remove(store, stateKey);

  // A head the note's path held before heads were filed by note id keeps identity only, never a seed of its text.
  const pathKey = await headKey(path);
  if (pathKey !== key) {
    const legacy = await readObject(store, pathKey);
    if (legacy) {
      let parsed = null;
      try {
        parsed = JSON.parse(legacy.text);
      } catch {
        parsed = null;
      }
      if (parsed?.documentId === documentId) await remove(store, pathKey);
    }
  }
  removed += await sweep(store, documentId);
  return { purged: true, documentId, removed };
}

