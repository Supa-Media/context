/**
 * Making a just-written note searchable, after the response is sent.
 *
 * A workspace whose object holds its notes indexes each saved note's words there by itself
 * (`workspaceStore/searchIndex.js`). A store with no object keeps an index in its bucket, and a write re-indexes its
 * own note there with a pass that lists nothing (`syncShardedIndex`'s `only`, reached through `recordChange`): the
 * writer knows exactly which note changed.
 *
 * Search by meaning is told too. Everything here is behind the response and none of it may fail the write: the
 * canonical note is already safe, and a later pass repairs a derivative.
 */

import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { indexableText } from "../encryption/format.js";
import { createSearchBudget } from "./maintain.js";
import { syncShardedIndex } from "./shards.js";
import { meaningWritable, moveMeaningNotes, removeMeaningNotes, writeMeaningNote } from "./meaning/store.js";
import { meaningBuildBehind, WRITE_MEANING_BUILD_CALLS } from "./meaning/objectMeaning.js";
import { answersFromObject } from "./objectSearch.js";
import { effectiveVisibility } from "../privacy/engine.js";
import { loadPrivacyState } from "../privacy/state.js";

/** Notes one change may read to embed. The rest wait for the catch-up. */
const FOLLOW_NOTE_CAP = 20;

/** A note path a search holds: Markdown, and no dot-segment anywhere. */
function followsNote(path) {
  return (
    typeof path === "string" &&
    isNotePath(path) &&
    !path.startsWith("/") &&
    !path.split("/").some((segment) => segment === "" || segment.startsWith("."))
  );
}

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
      return "deferred";
    } catch {
      // A host that refuses waitUntil is the same as one without it.
    }
  }
  await work();
  return "inline";
}

/**
 * The notes a change wrote, moved or removed, re-indexed in the R2 index
 * behind the response. Called from `recordChange`, which every note write
 * already goes through.
 */
export async function indexWrittenNotesAfterResponse(store, notes) {
  // A written or removed note starts the object's meaning-index catch-up behind the response (`meaningBuildBehind`),
  // because nothing else builds that index after a save (production benchmark, 2026-11-03).
  if ((notes ?? []).length > 0) meaningBuildBehind(store, { calls: WRITE_MEANING_BUILD_CALLS });
  // A removed path leaves the meaning index here too: what an older write
  // filed under the path goes, and nothing has to be read. A moved note's own
  // passages are filed under its id and are re-pathed by the follow below.
  const removed = meaningWritable(store)
    ? (notes ?? []).filter((note) => note?.removed).map((note) => note.path)
    : [];
  return afterResponse(store, async () => {
    // A workspace whose object answers its searches keeps no index in a bucket.
    if (!answersFromObject(store)) await indexWrittenNotes(store, notes);
    if (removed.length > 0) await removeMeaningNotes(store, removed);
  });
}

/**
 * The derivative that needs the note's text: search by meaning's index, once it takes writes. Called by the writers
 * that have the text in hand; it may not fail the write.
 *
 * `meaning: false` skips the embedding for a writer that saves every few
 * seconds while somebody types (the live editor): re-embedding up to twelve
 * passages per keystroke batch is cost with nothing to show for it, and the
 * catch-up pass picks the note up from its changed version instead.
 */
export async function projectWrittenNoteAfterResponse(
  store,
  { path, content, visibility, meaning: embedNow = true },
) {
  // A save the object's index would embed now starts its catch-up behind the response. The live editor's saves do not
  // (`meaning: false`): embedding them per keystroke batch is the cost that flag exists to avoid, as before.
  if (embedNow !== false) meaningBuildBehind(store, { calls: WRITE_MEANING_BUILD_CALLS });
  if (embedNow === false || !meaningWritable(store)) return "off";
  return afterResponse(store, () => writeMeaningNote(store, { path, content, visibility }));
}

/**
 * A change whose writer did not hand over the note's text (a move, an archive, email into the inbox, `save_context`, a
 * meeting note, links rewritten after a move), followed into search by meaning behind the response.
 *
 * A moved note keeps its passages, which are filed under its note id: they are pointed at the new path from the
 * vectors already held, with no model call (`moveMeaningNotes`), and only a note with no id, or not yet filed under
 * it, is embedded again. A moved folder's notes are re-pathed by the catch-up, which sees each id at a new path. It
 * may not fail the change.
 *
 * @param {{ written?: string[], gone?: string[], moved?: [string, string][] }} change
 */
export async function followChangeAfterResponse(store, change) {
  // A written, moved or gone note starts the object's meaning-index catch-up behind the response, before the early
  // return below: an object-homed store with no other index takes that return, and nothing else would build for it.
  const changed = (change.written?.length ?? 0) + (change.moved?.length ?? 0) + (change.gone?.length ?? 0);
  if (changed > 0) meaningBuildBehind(store, { calls: WRITE_MEANING_BUILD_CALLS });
  if (!meaningWritable(store)) return "off";

  return afterResponse(store, async () => {
    let state;
    try {
      state = await loadPrivacyState(store);
    } catch {
      return;
    }
    if (!state || state.error) return;
    const visibilityOf = (path) => effectiveVisibility(path, state.rules, state.overrides);
    const movedTo = (change.moved ?? [])
      .filter((pair) => Array.isArray(pair) && followsNote(pair[0]) && followsNote(pair[1]))
      .map((pair) => pair[1]);
    const stillToEmbed = await moveMeaningNotes(
      store,
      [...new Set(movedTo)].slice(0, FOLLOW_NOTE_CAP).map((path) => ({ path, visibility: visibilityOf(path) })),
    );
    const notes = [
      ...(change.written ?? []),
      ...stillToEmbed,
      // A destination whose source was not a note (a restore from plumbing).
      ...(change.moved ?? [])
        .filter((pair) => Array.isArray(pair) && !followsNote(pair[0]) && followsNote(pair[1]))
        .map((pair) => pair[1]),
    ].filter(followsNote);
    for (const path of [...new Set(notes)].slice(0, FOLLOW_NOTE_CAP)) {
      let note;
      try {
        const object = await store.get(path);
        if (!object) continue;
        note = { content: indexableText(await object.text()), visibility: visibilityOf(path) };
      } catch {
        continue;
      }
      await writeMeaningNote(store, { path, ...note });
    }
  });
}
