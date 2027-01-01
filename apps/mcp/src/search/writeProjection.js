/**
 * Making a just-written note searchable, after the response is sent.
 *
 * A workspace whose object holds its notes indexes each saved note's words there by itself
 * (`workspaceStore/searchIndex.js`). A store with no object keeps an index in its bucket, and a write re-indexes its
 * own note there with a pass that lists nothing (`syncShardedIndex`'s `only`, reached through `recordChange`): the
 * writer knows exactly which note changed.
 *
 * Search by meaning is the object's own, and is asked to catch up here. Everything here is behind the response and none
 * of it may fail the write: the canonical note is already safe, and a later pass repairs a derivative.
 */

import { createSearchBudget } from "./maintain.js";
import { syncShardedIndex } from "./shards.js";
import { meaningBuildBehind, WRITE_MEANING_BUILD_CALLS } from "./meaning/objectMeaning.js";
import { answersFromObject } from "./objectSearch.js";

/**
 * Store ops one write's R2 pass may spend: the manifest and its docmap, the
 * shard and the note, the shard's write, the docmap's and the manifest's — and
 * room to spare for a move, which names two paths in two shards.
 */
export const WRITE_INDEX_OPS = 24;

/**
 * Re-index the notes a write changed, in the R2 index.
 *
 * @param {Array<{ path: string, version?: string|null, size?: number, removed?: boolean }>} notes
 *   what the writer stored, or `removed: true` for a path it took away (a
 *   move's source, an archive).
 * @returns {Promise<void>} never rejects.
 */
export async function indexWrittenNotes(store, notes) {
  const only = new Map();
  for (const note of notes) {
    if (!note || typeof note.path !== "string" || !note.path) continue;
    only.set(
      note.path,
      note.removed
        ? null
        : {
            version: typeof note.version === "string" ? note.version : "",
            uploaded: new Date().toISOString(),
            ...(Number.isFinite(note.size) ? { size: note.size } : {}),
          },
    );
  }
  if (only.size === 0) return;
  try {
    await syncShardedIndex(store, { budget: createSearchBudget(WRITE_INDEX_OPS), only });
  } catch {
    // A storage failure here is one note late, not lost: the next full pass
    // lists the bucket and finds it.
  }
}

/** Run `work` behind the response where the host can, in front of it where it cannot. */
async function afterResponse(store, work) {
  if (typeof store.defer === "function") {
    try {
      store.defer(work());
      return;
    } catch {
      // A host that refuses waitUntil is the same as one without it.
    }
  }
  await work();
}

/**
 * What `recordChange`, which every note write already goes through, does for the searches behind the response: the
 * workspace's object is asked to catch its meaning index up, and a store with no object re-indexes `notes` in its
 * bucket. `notes` is empty for a folder move, whose notes a later pass finds by listing.
 */
export async function indexWrittenNotesAfterResponse(store, notes) {
  // Nothing else builds the object's meaning index after a save (production benchmark, 2026-11-03).
  meaningBuildBehind(store, { calls: WRITE_MEANING_BUILD_CALLS });
  // A workspace whose object answers its searches keeps no index in a bucket.
  if (notes.length === 0 || answersFromObject(store)) return;
  await afterResponse(store, () => indexWrittenNotes(store, notes));
}
