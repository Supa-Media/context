import type { CacheScope } from "./keys";
import { parseIndex, type MirrorEntry, type MirrorIndex } from "./mirrorIndex";
import type { MirroredTree } from "./mirror";
import type { MirrorStore } from "./mirrorStoreCore";
import { treeOfFolders } from "./mirrorTree";
import { foldersAbove, type HeldNames } from "./deviceNames";
import type { Visibility } from "../console/files/types";

/**
 * What a screen shows, asked of the device's copy as a question about that and
 * nothing else.
 *
 * The phone's copy is a database, and it was read as one long list: every
 * screen took the whole of it, 30,000 rows for a folder of twenty, and worked
 * the folder out from that. A workspace kept on a Mac has always asked for one
 * folder at a time, and is quick for it. These do the same here.
 *
 * `undefined` is a copy that cannot be asked this way (the files an older app
 * kept, the desktop app's store until it learns to): the caller reads the list.
 */

/** These folders' listings; a folder that is not there is left out. */
export async function mirroredFolders(
  store: MirrorStore,
  scope: CacheScope,
  workspaceId: string,
  folders: readonly string[],
): Promise<MirroredTree | undefined> {
  if (store.readFolders === undefined) return undefined;
  // Not in the database is not "not on this device": the files, or the team's copy, may still hold it.
  const raw = await store.readFolders(scope, workspaceId, folders).catch(() => null);
  const index = parseIndex(raw);
  if (raw === null || index === null) return undefined;
  const asked = new Set(folders);
  const cachedAt = index.lastSyncedAt ?? newest(index);
  return {
    value: treeOfFolders(withOthers(index, raw, asked), asked),
    cachedAt,
    complete: index.listedComplete ?? index.complete ?? false,
    listedAt: index.listedAt ?? cachedAt,
  };
}

/** Every note and folder by name, at the clearance this person reads, for links, addresses and places to move to. */
export async function mirroredNames(store: MirrorStore, scope: CacheScope, workspaceId: string): Promise<HeldNames | undefined> {
  if (store.readNames === undefined) return undefined;
  const read = () => store.readNames!(scope, workspaceId).catch(() => undefined);
  let raw = await read();
  // A list still in an older app's files: reading it whole moves it, once, and then it can be asked.
  if (raw === null && (await store.readIndex(scope, workspaceId).catch(() => null)) !== null) raw = await read();
  if (raw == null) return undefined;
  const { paths, folders, listedAt } = JSON.parse(raw) as { paths: string[]; folders: [string, Visibility][] | null; listedAt: number | null };
  return { paths, folders: foldersAbove(paths, (folders ?? []).map(([folder]) => folder)), listedAt: listedAt ?? 0 };
}

/** The first note of each folder not asked about: enough to know the folder is there and what its row says, and never drawn. */
function withOthers(index: MirrorIndex, raw: string, asked: ReadonlySet<string>): MirrorIndex {
  const beneath = (JSON.parse(raw) as { beneath?: [string, Visibility][] }).beneath ?? [];
  const entries = new Map(index.entries);
  for (const [path, inherited] of beneath) {
    if (asked.has(path.slice(0, Math.max(0, path.lastIndexOf("/"))))) continue;
    const entry: MirrorEntry = { path, etag: "", visibility: inherited, inherited, exception: false, readOnly: false, body: false, syncedAt: 0 };
    entries.set(path, entry);
  }
  return { ...index, entries: new Map([...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) };
}

function newest(index: MirrorIndex): number {
  let at = 0;
  for (const entry of index.entries.values()) at = Math.max(at, entry.syncedAt);
  return at;
}
