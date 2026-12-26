// Replay one workspace in sequence. A failed bucket operation leaves the cursor
// at the previous entry, so the same idempotent put/delete is retried.
export function backupReplay(journal, bucket) {
  const running = new Map();

  async function drain(workspaceId) {
    for (;;) {
      const entry = journal.pending(workspaceId)[0];
      if (!entry) return;
      const { operation, key, body, contentType } = entry.payload ?? {};
      if (typeof key !== "string" || key === "") throw new Error("invalid backup key");
      if (operation === "put" && typeof body === "string") {
        await bucket.put(key, body, contentType ? { httpMetadata: { contentType } } : undefined);
      } else if (operation === "delete") {
        await bucket.delete(key);
      } else {
        throw new Error("invalid backup mutation");
      }
      journal.advance(workspaceId, entry.sequence);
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
