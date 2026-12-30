/**
 * What takes a page out of `pageCache.ts` again, here and in the browser's copies: a refusal, and an answer that a
 * folder now holds nothing. Called from the reads themselves, so it holds whoever asked and whether or not they still
 * wait for the answer.
 */

import type { FolderListSource, ListNote } from "../listBlock/model";
import { isServerRefusal } from "../browser/errors";
import { forgetFolderCopies, forgetPageCopies } from "../../../offline/pageCopies";
import { forgetTabKey } from "./pageCacheTab";
import { ancestorsOf, bumpSourceReadVersion, cacheOf, changed, forgetBeside, keepForTab, savedMark } from "./pageCacheStore";

/** The workspace in a source's `tabKey` (`<clearance>:<workspaceId>`); null where it keeps nothing. */
function workspaceOf(source: FolderListSource): string | null {
  const at = source.tabKey?.indexOf(":") ?? -1;
  return source.tabKey === undefined || at < 1 ? null : source.tabKey.slice(at + 1);
}

/**
 * The server refused this reader: nothing read before the refusal is drawn from here again. The whole source rather
 * than the one folder, since a read of a folder above it holds the same notes.
 */
export function forgetSourcePages(source: FolderListSource): void {
  bumpSourceReadVersion(source);
  const cache = cacheOf(source);
  cache.front.clear();
  cache.folders.clear();
  cache.bodies.clear();
  cache.bodyAt.clear();
  cache.saved.clear();
  cache.rows.clear();
  cache.unread.clear();
  delete cache.outside;
  forgetBeside(source);
  if (source.tabKey !== undefined) forgetTabKey(source.tabKey);
  changed();
}

/** The browser's copies of every page of `source`'s workspace (`<clearance>:<workspaceId>`) go, at every clearance. */
export function forgetCopiesOf(source: FolderListSource): void {
  const workspaceId = workspaceOf(source);
  if (workspaceId === null) return;
  void forgetPageCopies((each) => each === workspaceId).catch(() => {
    // `pageCopies.ts` reports a failed clear and keeps it owed; this only stops an unexpected rejection going unhandled.
    console.warn("[offline] refusal clear: page copies could not be cleared");
  });
}

/**
 * `run`, and where the server refuses the reader, every page kept for the workspace goes, here and in the browser.
 * Here in the read itself, so it holds whoever asked and whether or not they still wait: a page left before its
 * refusal landed kept its copy, and the next open drew the refused words (check of #1463, 2026-12-24).
 */
export async function orForget<T>(source: FolderListSource, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (isServerRefusal(error)) {
      forgetSourcePages(source);
      forgetCopiesOf(source);
    }
    throw error;
  }
}

/**
 * The server answered that `folder` holds no notes at all. That is what a member is told of a folder made owners-only,
 * not a refusal (recheck of #1463, 2026-12-24), and it can't be told from a folder somebody emptied. So nothing kept
 * under it stays: the folder's own parts and those below it go, and a page above it loses the notes it held there. The
 * browser's copies that name any of them go too. A page still open is kept again from what the server says now.
 */
export function forgetEmptied(source: FolderListSource, folder: string): void {
  if (folder === "") return;
  bumpSourceReadVersion(source);
  const workspaceId = workspaceOf(source);
  if (workspaceId !== null) {
    void forgetFolderCopies(workspaceId, folder).catch(() => {
      // `pageCopies.ts` reports a failed clear and keeps it owed; this only stops an unexpected rejection going unhandled.
      console.warn("[offline] emptied-folder clear: page copies could not be cleared");
    });
  }
  const cache = cacheOf(source);
  const prefix = `${folder}/`;
  const inside = (path: string) => path === folder || path.startsWith(prefix);
  const without = (notes: readonly ListNote[]) => (notes.some((note) => inside(note.path)) ? notes.filter((note) => !inside(note.path)) : notes);
  for (const [kind, map] of [["front", cache.front], ["folder", cache.folders], ["body", cache.bodies]] as const) {
    for (const at of [...map.keys()]) {
      if (!inside(at)) continue;
      map.delete(at);
      cache.saved.delete(savedMark(kind, at));
    }
  }
  for (const map of [cache.bodyAt, cache.rows]) for (const at of [...map.keys()]) if (inside(at)) map.delete(at);
  for (const path of [...cache.unread]) if (inside(path)) cache.unread.delete(path);
  for (const above of ancestorsOf(folder)) {
    const read = cache.folders.get(above);
    if (read === undefined) continue;
    const notes = without(read.notes);
    // In place, so it stays as old, and as saved, as it was.
    if (notes !== read.notes) cache.folders.set(above, { ...read, notes });
  }
  if (cache.outside !== undefined) cache.outside = without(cache.outside);
  keepForTab(source, cache);
  changed();
}
