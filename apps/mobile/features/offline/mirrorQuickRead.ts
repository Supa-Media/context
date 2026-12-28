import type { CacheScope } from "./keys";
import { parseEntry, type MirrorEntry } from "./mirrorIndex";
import type { MirrorStore } from "./mirrorStoreCore";

/**
 * One note through the store's own index, without the whole list.
 *
 * `null` is "not on this device". `undefined` is "ask the slow way": the store
 * has no such index, the app behind the page is older than the page, or it
 * answered something that is not this note.
 */
export async function quickRead(
  store: MirrorStore,
  scope: CacheScope,
  workspaceId: string,
  path: string,
): Promise<{ entry: MirrorEntry; text: string } | null | undefined> {
  try {
    const found = await store.readNote?.(scope, workspaceId, path);
    if (found === undefined || found === null) return found;
    const entry = parseEntry(found.entry);
    return entry?.path === path && entry.body ? { entry, text: found.text } : undefined;
  } catch {
    return undefined;
  }
}
