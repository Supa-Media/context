import { getOutbox } from "../../offline/cache";
import type { KeyValueStore } from "../../offline/memory";
import { find, serverPathOf } from "../../offline/outbox";
import type { Recovery } from "./offlineDraft";

/**
 * Spot a queued legacy save that is the same draft as this recovery.
 *
 * An older app could leave the same words in both the queue and the shared
 * record. Only a queued copy whose base matches and whose whole text is still
 * present in the recovery draft is adopted: a divergent queued copy may hold
 * independent edits, so it is left for its own path rather than discarded.
 */
export async function queuedRecovery(
  store: KeyValueStore,
  workspaceId: string,
  path: string,
  recovery: Recovery,
): Promise<Recovery["adopt"]> {
  if (recovery.adopt !== undefined || recovery.baseEtag == null) return undefined;
  const outbox = await getOutbox(store, workspaceId);
  const queued = find(outbox, serverPathOf(outbox, path));
  if (queued === undefined || queued.baseEtag !== recovery.baseEtag) return undefined;
  if (queued.state !== "pending" || queued.text.length === 0) return undefined;
  if (queued.text !== recovery.desired && !recovery.desired.includes(queued.text)) return undefined;
  return { text: queued.text, baseEtag: queued.baseEtag };
}

export interface QueuedRecoveryMatch {
  recovery: Recovery;
  adopt: NonNullable<Recovery["adopt"]>;
}

/**
 * Look up a queued copy for the recovery that is current now, re-reading it
 * once if typing changed the draft while the queue was being read.
 */
export async function captureQueuedRecovery(
  store: KeyValueStore,
  workspaceId: string,
  path: string,
  current: () => Recovery | undefined,
): Promise<QueuedRecoveryMatch | undefined> {
  let recovery = current();
  for (let attempt = 0; attempt < 2 && recovery !== undefined; attempt += 1) {
    const adopt = await queuedRecovery(store, workspaceId, path, recovery);
    const now = current();
    if (now === undefined) return undefined;
    if (now !== recovery) {
      recovery = now;
      continue;
    }
    return adopt === undefined ? undefined : { recovery, adopt };
  }
  return undefined;
}
