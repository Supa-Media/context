/**
 * THE SAVER OF A CONSOLE SAVE (SUPA-254). The operation names the account that acted (`actorUserId`), and the store
 * keeps it as its `actor`, so a note save can record who saved each new mail line and a seat wake uses that account.
 * `actorName` is the `@handle` `authorizeFileAccess` resolved from live membership: the workspace object reads it
 * as the writer handle for its memo and delegate-seat checks, so the card's own person may change their seat through
 * the control plane too. A store that does not keep the saver still saves. Moved out of `fileOperationBarrier.ts` to
 * keep it at the review line.
 */
export function withActorSaver<S>(store: S, actorUserId: unknown, actorName?: unknown): S {
  const userId = typeof actorUserId === "string" && actorUserId !== "" ? actorUserId : null;
  const name = typeof actorName === "string" && actorName.trim() !== "" ? actorName : null;
  if (userId !== null || name !== null) {
    try {
      (store as { actor?: { userId?: string; name?: string } }).actor = {
        ...(userId === null ? {} : { userId }),
        ...(name === null ? {} : { name }),
      };
    } catch {
      // A store that does not keep the saver still saves.
    }
  }
  return store;
}
