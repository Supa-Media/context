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
    if (!saved) throw new Error("meaning_checkpoint_conflict");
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
