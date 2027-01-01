import { useEffect, useMemo, useRef } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { announceBucketWrite } from "../../console/files/bucketWrites";
import type { FolderListSource } from "../../console/files/listBlock/model";
import type { ReadNote } from "../../console/files/useReadNote";
import type { WriteNote } from "../../console/files/useWriteNote";
import type { Reachability } from "../copy";
import { currentAccount } from "../account";
import { maySend } from "../filed";
import { onMirrorListed } from "../mirrorEvents";
import { deviceFirst } from "../deviceFirst";
import { currentEpoch } from "../epoch";
import type { ListWriteBack } from "../folderListSource";
import { readableAt, type CacheScope } from "../keys";
import type { KeyValueStore } from "../memory";
import { readIndex } from "../mirror";
import { openSavedCopies } from "../savedCopies";
import { openStore } from "../store";
import { changeIO } from "./changeIO";
import { changeStore, workspacesWaiting } from "./changeStore";
import { sendWaiting, waitingLists } from "./waitingLists";

// openStore creates a fresh wrapper each time. Lists in one session must share the same queue.
let opened: { epoch: number; account: string | null; kv: KeyValueStore } | undefined;
function storeForSession(epoch: number, account: string | null) {
  if (opened?.epoch !== epoch || opened.account !== account) opened = { epoch, account, kv: openStore() };
  return opened.kv;
}

async function locate(workspace: string, scope: CacheScope, noteId: string) {
  const mirror = await openSavedCopies();
  if (!mirror) return null;
  for (const tier of readableAt(scope)) {
    const index = await readIndex(mirror, tier, workspace);
    if (!index) continue;
    for (const entry of index.entries.values()) if (entry.noteId === noteId) return entry.path;
  }
  return null;
}

let sequence = 0;
export function useWaitingLists(
  lists: (FolderListSource & ListWriteBack) | undefined,
  workspaceId: string | null | undefined,
  scope: CacheScope | "unknown",
  reachability: Reachability,
  readNote: ReadNote,
  writeNote: WriteNote,
) {
  const epoch = useRef(currentEpoch()).current;
  const account = currentAccount();
  const kv = epoch === currentEpoch() && deviceFirst() ? storeForSession(epoch, account) : undefined;
  const online = reachability !== "offline";
  const request = useRef<() => void>(() => {});
  useEffect(() => {
    if (!kv || !online) return;
    let active = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let delay = 0;
    let generation = 0;
    const retrying = new Set<string>();
    const mine = () => active && epoch === currentEpoch() && account === currentAccount() && maySend(kv);
    const send = async (workspace: string, retryRefused: boolean) => {
      const id = workspace as Id<"workspaces">;
      // A background index supplies a path hint only. The server checks access and note identity.
      const tier = workspace === workspaceId && scope !== "unknown" ? scope : "private";
      const io = changeIO({
        maySend: () => epoch === currentEpoch() && account === currentAccount() && maySend(kv),
        whereIs: (noteId) => locate(workspace, tier, noteId).catch(() => null),
        readNote: (path) => readNote({ workspaceId: id, path }),
        async writeNote(path, text, expectedEtag, expectedNoteId) {
          const written = await writeNote({ workspaceId: id, path, text, expectedEtag, onlyCurrent: true, expectedNoteId });
          if (mine()) announceBucketWrite({ workspaceId: workspace, path: written.path });
        },
      });
      const result = await sendWaiting(workspace, changeStore(kv, workspace), io, undefined, retryRefused);
      const pending = result.stopped || result.left.some(({ why }) => why === "busy" || why === "gone");
      if (pending) retrying.add(workspace);
      else retrying.delete(workspace);
      return pending;
    };
    async function all(retryRefused: boolean, pass: number) {
      if (!mine()) return;
      let again = false;
      const workspaces = new Set<string>();
      if (workspaceId) workspaces.add(workspaceId);
      try {
        for (const id of await workspacesWaiting(kv!)) workspaces.add(id);
      } catch {
        again = true;
      }
      for (const workspace of workspaces) {
        // A mirror refresh can supersede a timer, but must not cancel the
        // only pass that retries refusals on mount or reconnection.
        if (!mine() || (!retryRefused && pass !== generation)) return;
        // A failed store or network call in one workspace must not starve the rest.
        if (await send(workspace, retryRefused).catch(() => true)) again = true;
      }
      if (!again || !mine() || pass !== generation) return;
      const minutes = [1, 5, 15][delay++] ?? 30;
      retry = setTimeout(() => { void all(false, pass); }, minutes * 60_000);
    }
    const restart = (retryRefused: boolean) => {
      clearTimeout(retry);
      delay = 0;
      void all(retryRefused, ++generation);
    };
    request.current = () => restart(false);
    // A fresh index may locate a moved note. Leave the timed retry schedule alone.
    const stop = onMirrorListed((id) => {
      if (!mine() || !retrying.delete(id)) return;
      void send(id, false).catch(() => retrying.add(id));
    });
    restart(true);
    return () => {
      active = false;
      request.current = () => {};
      stop();
      clearTimeout(retry);
    };
  }, [kv, account, online, epoch, workspaceId, scope, readNote, writeNote]);

  return useMemo(() => {
    if (!kv || !lists || !workspaceId) return lists;
    return waitingLists(lists, {
      workspaceId,
      store: changeStore(kv, workspaceId),
      online: () => !lists.isOffline?.(),
      mine: () => epoch === currentEpoch() && account === currentAccount() && maySend(kv),
      send: () => request.current(),
      newId: () => `${Date.now()}-${++sequence}`,
    });
  }, [kv, account, lists, workspaceId, epoch]);
}
