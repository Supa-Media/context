/**
 * An opened page as `savedPage.ts` keeps it: taken out of the page cache, and laid back in. Loaded with the folder page
 * (`../workspaceViews.ts`), never in the first load.
 */

import type { FolderListSource, ListNote } from "../listBlock/model";
import type { FileEntry } from "../types";
import { ABOUT_NOTE } from "../paths";
import { LIFECYCLE_SHEET, cachedFolder, folderIsSaved } from "./pageCache";
import { cacheOf, changed, keep, peek, savedMark, withoutText, type FolderRead } from "./pageCacheStore";
import type { PanelBody } from "./panel/usePanelBody";
import { restoreIndexed } from "./projects/indexedLifecycles";

/** What one opened page is drawn from, as `savedPage.ts` keeps it. */
export interface PageParts {
  readonly read: FolderRead;
  readonly front?: readonly ListNote[];
  readonly bodies: readonly (readonly [string, PanelBody])[];
  readonly outside?: readonly ListNote[];
  readonly rows?: readonly FileEntry[];
}

/** An opened page's parts, or null while any of it is still a saved copy: only what the server said is ever kept. */
export function pageParts(source: FolderListSource, folder: string): PageParts | null {
  const cache = peek(source);
  const read = cache?.folders.get(folder);
  if (cache === undefined || read === undefined || cache.saved.has(savedMark("folder", folder))) return null;
  const about = `${folder}/${ABOUT_NOTE}`;
  const bodies = [...cache.bodies].filter(
    ([path]) => path === about || (path.startsWith(`${folder}/`) && path.endsWith(LIFECYCLE_SHEET)),
  );
  const rows = cache.rows.get(folder);
  if (bodies.some(([path]) => cache.saved.has(savedMark("body", path)))) return null;
  const front = cache.saved.has(savedMark("front", folder)) ? undefined : cache.front.get(folder);
  return {
    read: { ...read, notes: withoutText(read.notes) },
    ...(front === undefined ? {} : { front: withoutText(front) }),
    bodies,
    ...(cache.outside === undefined ? {} : { outside: withoutText(cache.outside) }),
    ...(rows === undefined ? {} : { rows }),
  };
}

/** Lay a saved page's parts in, marked saved, wherever nothing has been read yet. True if the page is drawn from it. */
export function restoreParts(source: FolderListSource, folder: string, parts: PageParts): boolean {
  const cache = cacheOf(source);
  const lay = <V>(kind: "front" | "folder" | "body", map: Map<string, V>, at: string, value: V): boolean => {
    if (map.has(at)) return false;
    keep(map, at, value);
    cache.saved.add(savedMark(kind, at));
    return true;
  };
  const drawn = cachedFolder(source, folder) === undefined && lay("folder", cache.folders, folder, parts.read);
  // Beside a page the server already answered, the copy's other parts are older than what is on its way.
  if (!drawn && !folderIsSaved(source, folder)) return false;
  if (parts.front !== undefined) lay("front", cache.front, folder, parts.front);
  for (const path of cache.unread) cache.bodies.delete(path);
  cache.unread.clear();
  for (const [path, body] of parts.bodies) lay("body", cache.bodies, path, body);
  if (parts.rows !== undefined && !cache.rows.has(folder)) keep(cache.rows, folder, parts.rows);
  if (cache.outside === undefined && parts.outside !== undefined) {
    cache.outside = parts.outside;
    restoreIndexed(source, parts.outside);
  }
  changed();
  return drawn;
}
