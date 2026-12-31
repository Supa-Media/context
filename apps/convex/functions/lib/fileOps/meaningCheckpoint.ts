import { MEANING_STATE_KEY } from "../../../../mcp/src/search/meaning/catchup.js";
import type { FileStore } from "./store";

// One listing can power several passes. Only its rebuildable version map
// travels between them. Neither note bodies nor privacy decisions do.
const PASSES_PER_SAVE = 4;

export function meaningCheckpoint(store: FileStore) {
  let pending: string | undefined;
  let writes = 0;
  let etag: string | null | undefined;
  let failed = false;

  async function flush() {
    if (failed) throw new Error("meaning_checkpoint_failed");
    if (pending === undefined) return;
    // If the write fails or loses a race, never replay this map over
    // the winner. The next action starts with a fresh census and map.
    failed = true;
    const onlyIf = etag ? { etagMatches: etag } : { absent: true as const };
    const saved = await store.put(MEANING_STATE_KEY, pending, { onlyIf });
    if (!saved) {
      await invalidateConflicts(store, pending);
      throw new Error("meaning_checkpoint_conflict");
    }
    pending = undefined;
    writes = 0;
    failed = false;
  }

  const view = {
    async get(key: string) {
      if (key !== MEANING_STATE_KEY) return store.get(key);
      if (pending !== undefined) {
        const text = pending;
        return { text: async () => text };
      }
      etag = undefined;
      const current = await store.get(key);
      etag = current === null ? null : current.etag;
      return current;
    },
    async put(key: string, value: string) {
      if (key !== MEANING_STATE_KEY) throw new Error("unexpected_meaning_write");
      if (etag === undefined) throw new Error("meaning_checkpoint_unread");
      if (!store.capabilities?.conditionalWrite || (etag === null && !store.capabilities.conditionalCreate)) {
        // No safe way to defer an unconditional save on a legacy bucket.
        if (!await store.put(key, value)) throw new Error("meaning_checkpoint_failed");
        return;
      }
      pending = value;
      if (++writes >= PASSES_PER_SAVE) await flush();
    },
  };
  return { view, flush };
}

// Vectorize upserts precede the map write. If another action saved a
// newer map in the meantime, our late vectors might still have won.
// Retain the winner's generation and paths, but invalidate conflicting
// versions so a fresh listing re-embeds them or removes vanished notes.
async function invalidateConflicts(store: FileStore, pending: string) {
  const ours = JSON.parse(pending);
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await store.get(MEANING_STATE_KEY);
    if (!current?.etag) return;
    const latest = JSON.parse(await current.text());
    if (latest?.generation !== ours.generation || latest.v !== ours.v ||
        !latest.notes || typeof latest.notes !== "object" || Array.isArray(latest.notes)) return;
    const notes = new Map(Object.entries(latest.notes));
    let changed = false;
    for (const key of new Set([...Object.keys(ours.notes), ...notes.keys()])) {
      if (notes.get(key) === ours.notes[key] && latest.paths?.[key] === ours.paths?.[key]) continue;
      // An impossible listing version keeps the key visible to the
      // removal pass even if the winning map had already dropped it.
      notes.set(key, "\u0000");
      changed = true;
    }
    if (!changed) return;
    const value = JSON.stringify({ ...latest, notes: Object.fromEntries(notes) });
    if (await store.put(MEANING_STATE_KEY, value, { onlyIf: { etagMatches: current.etag } })) return;
  }
}
