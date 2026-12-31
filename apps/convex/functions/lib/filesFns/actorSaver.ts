/**
 * THE SAVER OF A CONSOLE SAVE (SUPA-254). The operation names the account that acted (`actorUserId`) and the handle
 * it acted under (`actorName`), and the store keeps both as its `actor`: a note save records who saved each new mail
 * line, a seat wake uses that account, and the memo and seat checks on a create need the handle (`actor.name`,
 * read by `store/workspaceRouting.js` `writer()`). A store that does not keep the saver still saves. Moved out of
 * `fileOperationBarrier.ts` to keep it at the review line.
 */
export function withActorSaver<S>(store: S, actorUserId: unknown, actorName?: unknown): S {
  const userId = typeof actorUserId === "string" && actorUserId !== "" ? actorUserId : null;
  const name = typeof actorName === "string" && actorName !== "" ? actorName : null;
  if (userId !== null || name !== null) {
    try {
      (store as { actor?: { userId?: string; name?: string } }).actor = {
        ...(userId !== null ? { userId } : {}),
        ...(name !== null ? { name } : {}),
      };
    } catch {
      // A store that does not keep the saver still saves.
    }
  }
  return store;
}
