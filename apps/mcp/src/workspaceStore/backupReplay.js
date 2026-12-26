// Replay one workspace in sequence. A failed bucket operation leaves the cursor
// at the previous entry, so the same idempotent put/delete is retried.
//
// Fencing: each drain takes a generation from the journal before its first
// bucket call. Every put is a compare-and-swap on the object's etag (R2
// `onlyIf`) and stamps the generation into the object's custom metadata. A
// drain whose generation is no longer current, or whose object already carries
// a newer generation, is refused before it writes, and it cannot advance the
// cursor. An in-flight call from before a restart therefore cannot overwrite
// what a later drain wrote.
//
// Known gap: `delete` has no precondition in R2 and leaves no fence behind, so
// a stale put can recreate a key a newer drain deleted. Closing that needs a
// tombstone or a per-workspace fence record; see the design note on SUPA-280.

const MAX_CAS_ATTEMPTS = 3;

export function fencedError() {
  return new Error("fenced: stale replay generation");
}

function fenceOf(object) {
  const value = Number(object?.customMetadata?.fence ?? 0);
  return Number.isSafeInteger(value) ? value : Infinity;
}

export function backupReplay(journal, bucket) {
  const running = new Map();

  async function putFenced(workspaceId, generation, key, body, contentType) {
    for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt += 1) {
      const existing = await bucket.head(key);
      // Checked after the await and before the write is issued, so a takeover
      // during head() is seen. No await sits between this check and the put.
      if (journal.current(workspaceId) !== generation) throw fencedError();
      if (fenceOf(existing) > generation) throw fencedError();
      const written = await bucket.put(key, body, {
        ...(contentType ? { httpMetadata: { contentType } } : {}),
        customMetadata: { fence: String(generation) },
        onlyIf: existing ? { etagMatches: existing.etag } : { absent: true },
      });
      // R2 answers null when the precondition fails: someone wrote the key
      // since our head. Look again; the fence check decides.
      if (written !== null && written !== undefined) return;
    }
    throw new Error("backup write lost a compare-and-swap race; retry");
  }

  async function deleteFenced(workspaceId, generation, key) {
    const existing = await bucket.head(key);
    if (journal.current(workspaceId) !== generation) throw fencedError();
    if (fenceOf(existing) > generation) throw fencedError();
    await bucket.delete(key);
  }

  async function drain(workspaceId) {
    const generation = journal.acquire(workspaceId);
    for (;;) {
      const entry = journal.pending(workspaceId)[0];
      if (!entry) return;
      const { operation, key, body, contentType } = entry.payload ?? {};
      if (typeof key !== "string" || key === "") throw new Error("invalid backup key");
      if (operation === "put" && typeof body === "string") {
        await putFenced(workspaceId, generation, key, body, contentType);
      } else if (operation === "delete") {
        await deleteFenced(workspaceId, generation, key);
      } else {
        throw new Error("invalid backup mutation");
      }
      journal.advance(workspaceId, entry.sequence, generation);
    }
  }

  return {
    replay(workspaceId) {
      if (!running.has(workspaceId)) {
        const task = drain(workspaceId).finally(() => running.delete(workspaceId));
        running.set(workspaceId, task);
      }
      return running.get(workspaceId);
    },
  };
}
