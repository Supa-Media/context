import type { MirrorEntry, MirrorIndex } from "./mirrorIndex";
import type { ManifestEntry } from "./mirrorSync";

/** What a listing says of a note, and what the index keeps of it. */

/**
 * A folder name is only kept while something on the device is under it: the
 * name of a folder this person lost is not theirs to keep either. For a
 * server that does not list folders; one that does replaces the set outright.
 */
export function pruneUnoccupiedFolders(index: MirrorIndex): void {
  for (const folder of [...index.folders.keys()]) {
    if (folder === "") continue;
    const under = `${folder}/`;
    let occupied = false;
    for (const path of index.entries.keys()) {
      if (path.startsWith(under)) {
        occupied = true;
        break;
      }
    }
    if (!occupied) index.folders.delete(folder);
  }
}

/** Whether a row already says what a listing does. A walk names every note, and nearly none has changed. */
export function says(local: MirrorEntry, entry: ManifestEntry): boolean {
  return (
    local.visibility === entry.visibility &&
    local.inherited === entry.inherited &&
    local.exception === entry.exception &&
    local.readOnly === entry.readOnly &&
    (entry.updatedAt === undefined || local.updatedAt === entry.updatedAt)
  );
}

export function fieldsOf(
  entry: ManifestEntry,
): Pick<MirrorEntry, "path" | "visibility" | "inherited" | "exception" | "readOnly" | "updatedAt"> {
  return {
    path: entry.path,
    visibility: entry.visibility,
    inherited: entry.inherited,
    exception: entry.exception,
    readOnly: entry.readOnly,
    ...(entry.updatedAt !== undefined ? { updatedAt: entry.updatedAt } : {}),
  };
}
