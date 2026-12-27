import { moveQueuedReports } from "../feedback/queue";
import { accountJoined, currentAccount } from "./account";
import { moveSpooledAudio } from "../meetings/capture";
import { deviceOf, filedKey, parseFiled } from "./filed";
import { currentEpoch } from "./epoch";
import { movePendingPictures } from "./devicePictures";
import { everyonesAncestors, FILED_SCOPE, filedAncestor, filedRoot, keepAncestor } from "./mirrorFiled";
import { openMirrorStore } from "./mirrorStore";
import { openStore } from "./store";
import type { KeyValueStore } from "./memory";

/**
 * File waiting edits by account, when the server closes one into another. Made
 * before the request, so it moves the work of the account that asked, whoever
 * is signed in when the answer comes.
 */
export function joinedMover(): (into: string | undefined) => Promise<void> {
  const mine = currentAccount();
  return async (into) => {
    if (into !== undefined && mine !== null) await moveFiledWork(mine, into).catch(() => {});
  };
}

/** File waiting edits by account. */
export async function moveFiledWork(from: string, to: string, store: KeyValueStore = openStore()): Promise<void> {
  if (from === to) return;
  accountJoined(from, to);
  moveSpooledAudio(from, to);
  // A feedback queue that cannot be rewritten must not stop the edits moving.
  await moveQueuedReports(from, to).catch(() => {});
  const device = deviceOf(store);
  const keys = await device.keys();
  const here = new Set(keys);
  for (const key of keys) {
    const filed = parseFiled(key);
    if (filed === null || filed.account !== from) continue;
    const next = filedKey(to, filed.key);
    if (here.has(next)) continue;
    const value = await device.get(key);
    if (value === null) continue;
    // Written in its new place before it leaves the old one, unless an open screen has written it there since.
    if ((await device.get(next)) === null) await device.set(next, value);
    await device.remove(key);
  }
  const mirror = await openMirrorStore();
  if (mirror === null) return;
  for (const need of await everyonesAncestors(store)) {
    if (need.account !== to) continue;
    const base = await filedAncestor(mirror, from, need.workspaceId, need.path, need.etag);
    if (base !== null) await keepAncestor(mirror, currentEpoch(), need, base.text);
  }
  const start = filedRoot(from, "");
  for (const { workspaceId: root } of await mirror.roots()) {
    if (!root.startsWith(start)) continue;
    const next = filedRoot(to, root.slice(start.length));
    const moved = await movePendingPictures(mirror, currentEpoch(), { scope: FILED_SCOPE, workspaceId: root }, { scope: FILED_SCOPE, workspaceId: next });
    if (moved !== "failed") await mirror.forgetWorkspace(root);
  }
}
