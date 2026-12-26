// Replay one workspace in sequence. A failed bucket operation leaves the cursor
// at the previous entry, so the same idempotent put/delete is retried.
//
// Fencing, three layers:
// 1. Generation. Each drain takes a generation from the journal before its
//    first bucket call. A drain that is no longer current stops before it writes
//    and cannot advance the cursor.
// 2. Workspace fence record. Each drain raises a per-workspace object at
//    FENCE_KEY to its generation (compare-and-swap, R2 `onlyIf`) before its first
//    write. The record is never deleted, so it outlives deletes. Every write
//    refuses when the record shows a newer generation.
// 3. Object fence. Each put is a compare-and-swap on the object's etag and
//    stamps the generation into the object's custom metadata. A newer fence on
//    the object refuses the write.
//
// Known residual: between the record check and the R2 request leaving, a newer
// drain can still raise the record, so the stale request can land. The check
// and the request are issued with no await between them, so the window is the
// time the request spends in flight, not a window the code can see.

const MAX_CAS_ATTEMPTS = 3;
const FENCE_PREFIX = "_backup-fence/";

export function fencedError() {
  return new Error("fenced: stale replay generation");
}

function generationOf(object) {
  if (!object) return 0;
  const value = Number(object.customMetadata?.generation ?? object.customMetadata?.fence ?? 0);
  return Number.isSafeInteger(value) ? value : Infinity;
}

export function backupReplay(journal, bucket) {
  const running = new Map();

  function fenceKey(workspaceId) {
    return `${FENCE_PREFIX}${workspaceId}`;
  }

  // Raise the workspace record to `generation`. Refuses when a newer one is already there.
  async function raiseFence(workspaceId, generation) {
    const key = fenceKey(workspaceId);
    for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt += 1) {
      const record = await bucket.head(key);
      if (generationOf(record) > generation) throw fencedError();
      const written = await bucket.put(key, "", {
        customMetadata: { generation: String(generation) },
        onlyIf: record ? { etagMatches: record.etag } : { absent: true },
      });
      if (written !== null && written !== undefined) return;
    }
    throw new Error("backup fence record lost a compare-and-swap race; retry");
  }

  // The checks a write must pass, read after its awaits and right before the request is issued.
  async function assertCurrent(workspaceId, generation, objectMeta) {
    const record = await bucket.head(fenceKey(workspaceId));
    if (journal.current(workspaceId) !== generation) throw fencedError();
    if (generationOf(record) > generation) throw fencedError();
    if (generationOf(objectMeta) > generation) throw fencedError();
  }

  async function putFenced(workspaceId, generation, key, body, contentType) {
    for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt += 1) {
      const existing = await bucket.head(key);
      await assertCurrent(workspaceId, generation, existing);
      const written = await bucket.put(key, body, {
        ...(contentType ? { httpMetadata: { contentType } } : {}),
        customMetadata: { fence: String(generation) },
        onlyIf: existing ? { etagMatches: existing.etag } : { absent: true },
      });
      // R2 answers null when the precondition fails: someone wrote the key since
      // our head. Look again; the checks decide.
      if (written !== null && written !== undefined) return;
    }
    throw new Error("backup write lost a compare-and-swap race; retry");
  }

  async function deleteFenced(workspaceId, generation, key) {
    const existing = await bucket.head(key);
    await assertCurrent(workspaceId, generation, existing);
    await bucket.delete(key);
  }

  async function drain(workspaceId) {
    const record = await bucket.head(fenceKey(workspaceId));
    const floor = generationOf(record);
    // An unreadable record fails closed: a generation cannot be chosen above it.
    if (floor === Infinity) throw new Error("backup fence record is unreadable; inspect before replay");
    const generation = journal.acquire(workspaceId, floor);
    await raiseFence(workspaceId, generation);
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
