// Native and web hosts supply the side effects. Re-check authorization after
// every asynchronous boundary, including persisting a change of engine.
export async function localFirst({ local, allowed, beforeUpload, cloud }) {
  try {
    return await local();
  } catch (error) {
    if (!cloud || !allowed()) throw error;
    await beforeUpload?.();
    if (!allowed()) throw error;
    return cloud();
  }
}

// Confirmation releases the only retryable copy. No confirmation on stale
// ownership, an absent listener, or a failed durable commit.
export async function deliverChunk({ current, recognize, commit, confirm }) {
  if (!current()) return false;
  const result = await recognize();
  if (!current() || !(await commit(result)) || !current()) return false;
  await confirm();
  return true;
}

export function createChunkClaims() {
  const keys = new Set();
  return {
    claim(key) {
      if (keys.has(key)) return false;
      keys.add(key);
      return true;
    },
    has: key => keys.has(key),
    release: key => { keys.delete(key); },
    clear: () => keys.clear(),
  };
}
