import type { PageCopyStore } from "./pageCopyStore";
import { idbKeyValue, idbSetWhile, mirrorSupported, openMirrorDatabase } from "./mirrorStore.web";

/**
 * The browser's store for opened folder pages (`pageCopies.ts`): an IndexedDB database of its own.
 *
 * Not `localStorage`, whose five megabytes the queue of unsent edits depends on, and not the mirror's database, which
 * a plain tab deletes on sight (`discardBrowserMirror`). The desktop app keeps a mirror, so it keeps none of these.
 */
const DB_NAME = "context-page-copies";

let opened: Promise<PageCopyStore | null> | null = null;

export function openPageCopyStore(): Promise<PageCopyStore | null> {
  opened ??= (async () => {
    if (mirrorSupported()) return null;
    let factory: IDBFactory | undefined;
    try {
      // Reading the property is itself refused where site data is blocked.
      factory = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
    } catch {
      factory = undefined;
    }
    const db = await openMirrorDatabase(factory, undefined, DB_NAME);
    return db === null ? null : { ...idbKeyValue(db), setWhile: idbSetWhile(db) };
  })();
  return opened;
}
