/**
 * Making a just-written note searchable, after the response is sent.
 *
 * Two derivatives. The R2 index in the customer's bucket is every context's,
 * free or paid, and a write re-indexes its own note there with a pass that
 * lists nothing (`syncShardedIndex`'s `only`, reached through `recordChange`).
 * The D1 projection is every workspace's (since 2026-10-08), and only once it is `ready`.
 *
 * Before the R2 half existed, a written note reached search only when a later
 * search found the index's last listing a minute old — and a search that had
 * other hits never waited for that, so a note written a moment ago was absent
 * from any answer that matched anything else. The writer knows exactly which
 * note changed; asking a listing to rediscover it was the whole delay.
 *
 * Both halves are behind the response and neither may fail the write: the
 * canonical note is already safe in the customer's bucket, and a later
 * reconciliation pass repairs either derivative.
 */

import { countProjected } from "./d1/backfill.js";
import { createD1Client } from "./d1/client.js";
import { projectNote, upsertStatements } from "./d1/project.js";
import { RETIRED_TREE_STATEMENTS } from "../tree/retired.js";
import { indexableText } from "../encryption/format.js";
import { createSearchBudget } from "./maintain.js";
import { syncShardedIndex } from "./shards.js";
import { meaningWritable, moveMeaningNotes, removeMeaningNotes, writeMeaningNote } from "./meaning/store.js";
import { meaningBuildBehind, WRITE_MEANING_BUILD_CALLS } from "./meaning/objectMeaning.js";
import { FOLLOW_NOTE_CAP, followChange, followsNote } from "./d1/follow.js";
import { effectiveVisibility } from "../privacy/engine.js";
import { loadPrivacyState } from "../privacy/state.js";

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
 * already goes through; the D1 projection is `projectWrittenNoteAfterResponse`
 * below, called by the writers that have the note's text in hand.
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
    // A context with a search database keeps no index in its bucket: the
    // database follows the change itself (`followChangeAfterResponse`), and
    // the bucket's index was six calls per write for nothing (2026-10-17).
    if (!store.searchIndex) await indexWrittenNotes(store, notes);
    if (removed.length > 0) await removeMeaningNotes(store, removed);
  });
}

/**
 * The derivatives that need the note's text: fast search's D1 projection once
 * it is `ready`, and search by meaning's index once it takes writes. Called by
 * the writers that have the text in hand; neither may fail the write.
 *
 * `meaning: false` skips the embedding for a writer that saves every few
 * seconds while somebody types (the live editor): re-embedding up to twelve
 * passages per keystroke batch is cost with nothing to show for it, and the
 * catch-up pass picks the note up from its changed version instead.
 */
export async function projectWrittenNoteAfterResponse(
  store,
  { path, content, version, visibility, meaning: embedNow = true },
) {
  // A save the object's index would embed now starts its catch-up behind the response. The live editor's saves do not
  // (`meaning: false`): embedding them per keystroke batch is the cost that flag exists to avoid, as before.
  if (embedNow !== false) meaningBuildBehind(store, { calls: WRITE_MEANING_BUILD_CALLS });
  const fast = Boolean(store.searchIndex && store.searchIndex.state === "ready");
  const meaning = embedNow !== false && meaningWritable(store);
  if (!fast && !meaning) return "off";

  const project = async () => {
    if (!fast) return;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const client = createD1Client(store.searchIndex);
        const projected = projectNote(path, {
          version,
          uploaded: null,
          visibility,
          content,
        });
        // The retired tree tables are dropped in the same call
        // (`tree/retired.js`), on the first attempt only: should retiring
        // them ever fail, the retry writes the note without them, so a
        // derivative nobody reads can never cost the search write.
        const retire = attempt === 0 ? RETIRED_TREE_STATEMENTS.map((sql) => ({ sql, params: [] })) : [];
        await client.runAll([...upsertStatements(path, projected), ...retire]);
        if (typeof store.reportSearchIndexProgress === "function") {
          const notesIndexed = await countProjected(client);
          await store.reportSearchIndexProgress({
            notesIndexed,
            notesPending: 0,
            state: "ready",
          });
        }
        return;
      } catch {
        // The canonical note is already safe in the customer's bucket. A
        // later reconciliation pass repairs the disposable projection.
      }
    }
    try {
      console.error(
        JSON.stringify({
          event: "search-projection-write-behind-failed",
          workspace: store.actor?.workspaceId,
        }),
      );
    } catch {
      // Reporting a derivative failure cannot fail the note write either.
    }
  };

  return afterResponse(store, async () => {
    await project();
    if (meaning) await writeMeaningNote(store, { path, content, visibility });
  });
}

/**
 * A change whose writer did not project it — a move, an archive, email into
 * the inbox, `save_context`, a meeting note, links rewritten after a move —
 * followed into both searches behind the response (`d1/follow.js`).
 *
 * Fast search reads what it projects once, and search by meaning embeds that
 * same text, so a written note is findable by its words and by its meaning as
 * soon as this lands rather than at the next sweep (fast search) or the next
 * daily catch-up (meaning). A moved note keeps its passages, which are filed
 * under its note id: they are pointed at the new path from the vectors
 * already held, with no model call (`moveMeaningNotes`), and only a note with
 * no id, or not yet filed under it, is embedded again. A moved folder is
 * renamed in fast search without reads; its notes' passages are re-pathed by
 * the catch-up, which sees each id at a new path. Neither may fail the change.
 *
 * @param {{ written?: string[], gone?: string[], moved?: [string, string][] }} change
 */
export async function followChangeAfterResponse(store, change) {
  // A written, moved or gone note starts the object's meaning-index catch-up behind the response, before the early
  // return below: an object-homed store with no other index takes that return, and nothing else would build for it.
  const changed = (change.written?.length ?? 0) + (change.moved?.length ?? 0) + (change.gone?.length ?? 0);
  if (changed > 0) meaningBuildBehind(store, { calls: WRITE_MEANING_BUILD_CALLS });
  const fast = Boolean(store.searchIndex && store.searchIndex.state === "ready");
  const meaning = meaningWritable(store);
  if (!fast && !meaning) return "off";

  return afterResponse(store, async () => {
    let state;
    try {
      state = await loadPrivacyState(store);
    } catch {
      return;
    }
    if (!state || state.error) return;
    const visibilityOf = (path) => effectiveVisibility(path, state.rules, state.overrides);
    const read = new Map();

    if (fast) {
      try {
        await followChange(store, createD1Client(store.searchIndex), {
          ...change,
          visibilityOf,
          onRead: (path, content, visibility) => read.set(path, { content, visibility }),
        });
      } catch {
        try {
          console.error(
            JSON.stringify({ event: "search-projection-follow-failed", workspace: store.actor?.workspaceId }),
          );
        } catch {
          // Reporting a derivative failure cannot fail the change either.
        }
      }
    }

    if (!meaning) return;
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
      let note = read.get(path);
      if (!note) {
        try {
          const object = await store.get(path);
          if (!object) continue;
          note = { content: indexableText(await object.text()), visibility: visibilityOf(path) };
        } catch {
          continue;
        }
      }
      await writeMeaningNote(store, { path, ...note });
    }
  });
}
