/** File waiting edits by account. */
import { readableAt, type CacheScope } from "./keys";
import { currentEpoch } from "./epoch";
import { everyonesRecords, deviceOf } from "./filed";
import type { KeyValueStore } from "./memory";
import type { MirrorStore } from "./mirrorStoreCore";
import { mirroredAncestor } from "./mirror";
import { parseOutbox } from "./outbox";
import { movePendingPictures, pendingPictureCount } from "./devicePictures";

export const FILED_PREFIX = "own-";
/** Filed work is the account's own, so there is no second audience to split it by. */
export const FILED_SCOPE: CacheScope = "private";
const NOBODY = "_";

export function filedRoot(account: string | null, workspaceId: string): string {
  return `${FILED_PREFIX}${account ?? NOBODY}-${workspaceId}`;
}

const isFiledRoot = (root: string) => root.startsWith(FILED_PREFIX);
const isRootOf = (root: string, account: string) => root.startsWith(`${FILED_PREFIX}${account}-`);
const ancestorPath = (path: string, etag: string) => `${encodeURIComponent(etag)}/${path}`;

/** The older version one of this account's edits was made against, kept through a clear. */
export async function filedAncestor(
  mirror: MirrorStore,
  account: string | null,
  workspaceId: string,
  path: string,
  etag: string,
): Promise<{ text: string; etag: string } | null> {
  if (account === null) return null;
  const raw = await mirror.readBody(FILED_SCOPE, filedRoot(account, workspaceId), "base", ancestorPath(path, etag));
  if (raw === null) return null;
  try {
    const row = JSON.parse(raw) as { path?: unknown; etag?: unknown; text?: unknown };
    return row.path === path && row.etag === etag && typeof row.text === "string" ? { text: row.text, etag } : null;
  } catch {
    return null;
  }
}

interface Need {
  account: string | null;
  workspaceId: string;
  path: string;
  etag: string;
}

/** Keep the version a waiting edit was made against, filed as the edit is. */
export function keepAncestor(mirror: MirrorStore, epoch: number, need: Need, text: string): Promise<boolean> {
  const body = JSON.stringify({ path: need.path, etag: need.etag, text });
  return mirror.writeBody(epoch, FILED_SCOPE, filedRoot(need.account, need.workspaceId), "base", ancestorPath(need.path, need.etag), body);
}

/** Every version any waiting edit on this device was made against, whoever made it. */
export async function everyonesAncestors(store: KeyValueStore): Promise<Need[]> {
  const device = deviceOf(store);
  const needs: Need[] = [];
  for (const { deviceKey, account, parsed } of await everyonesRecords(store)) {
    if (parsed?.kind !== "outbox" && parsed?.kind !== "draft") continue;
    const { workspaceId, path } = parsed;
    const raw = await device.get(deviceKey);
    if (parsed.kind === "outbox") {
      for (const write of parseOutbox(raw, workspaceId).writes) {
        if (write.baseEtag !== null) needs.push({ account, workspaceId, path: write.path, etag: write.baseEtag });
      }
      continue;
    }
    try {
      const etag = (JSON.parse(raw ?? "null") as { baseEtag?: unknown } | null)?.baseEtag;
      if (typeof etag === "string") needs.push({ account, workspaceId, path, etag });
    } catch {
      // Kept as it is; there is no version to find for it.
    }
  }
  return needs;
}

/** File waiting edits by account. */
export async function clearCopies(
  mirror: MirrorStore,
  store: KeyValueStore,
  goes: (workspaceId: string) => boolean,
  discard: (root: string) => boolean = () => false,
): Promise<number> {
  const epoch = currentEpoch();
  const roots = await mirror.roots();
  const shared = [...new Set(roots.map((root) => root.workspaceId))].filter((id) => !isFiledRoot(id) && goes(id));
  const kept = new Set<string>();
  const stuck = new Set<string>();

  const wanted = new Set<string>();
  for (const need of await everyonesAncestors(store)) {
    wanted.add(filedRoot(need.account, need.workspaceId));
    if (!shared.includes(need.workspaceId)) continue;
    const found = await mirroredAncestor(mirror, "private", need.workspaceId, need.path, need.etag);
    if (found === null || found.etag !== need.etag) continue;
    const root = filedRoot(need.account, need.workspaceId);
    if (await keepAncestor(mirror, epoch, need, found.text)) kept.add(root);
    else stuck.add(need.workspaceId);
  }
  for (const workspaceId of shared) {
    for (const scope of readableAt("private")) {
      const root = filedRoot(null, workspaceId);
      const moved = await movePendingPictures(mirror, epoch, { scope, workspaceId }, { scope: FILED_SCOPE, workspaceId: root });
      if (moved === "failed") stuck.add(workspaceId);
      else if (moved > 0) kept.add(root);
    }
  }

  const filed = [...new Set(roots.map((root) => root.workspaceId))].filter(isFiledRoot);
  const over = new Set<string>();
  for (const root of filed) {
    if (discard(root)) over.add(root);
    else if (!wanted.has(root) && (await pendingPictureCount(mirror, FILED_SCOPE, root)) === 0) over.add(root);
  }
  const staying = kept.size > 0 || filed.some((root) => !over.has(root));
  if (!staying && stuck.size === 0 && roots.every((root) => isFiledRoot(root.workspaceId) || goes(root.workspaceId))) {
    await mirror.clearAll();
  } else {
    for (const workspaceId of shared) if (!stuck.has(workspaceId)) await mirror.forgetWorkspace(workspaceId);
    for (const root of filed) if (over.has(root)) await mirror.forgetWorkspace(root);
  }
  return (await mirror.roots()).filter((root) =>
    isFiledRoot(root.workspaceId) ? discard(root.workspaceId) : goes(root.workspaceId),
  ).length;
}

/** A person's own filed roots, in every workspace or in one. */
export function rootsOf(account: string | null, workspaceId?: string): (root: string) => boolean {
  if (account === null) return () => false;
  return (root) => (workspaceId === undefined ? isRootOf(root, account) : root === filedRoot(account, workspaceId));
}
