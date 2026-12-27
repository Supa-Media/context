/**
 * THE SAVER OF A CONSOLE SAVE (SUPA-254). The operation names the account that acted (`actorUserId`), and the store
 * keeps it as its `actor`, so a note save can record who saved each new mail line and a seat wake uses that account.
 * A store that does not keep the saver still saves. Moved out of `fileOperationBarrier.ts` to keep it at the review line.
 */
export function withActorSaver<S>(store: S, actorUserId: unknown): S {
  if (typeof actorUserId === "string" && actorUserId !== "") {
    try {
      (store as { actor?: { userId: string } }).actor = { userId: actorUserId };
    } catch {
      // A store that does not keep the saver still saves.
    }
  }
  return store;
}
