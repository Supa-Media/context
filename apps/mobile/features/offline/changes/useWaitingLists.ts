import { useEffect, useMemo, useRef } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { announceBucketWrite } from "../../console/files/bucketWrites";
import type { FolderListSource } from "../../console/files/listBlock/model";
import type { ReadNote } from "../../console/files/useReadNote";
import type { WriteNote } from "../../console/files/useWriteNote";
import type { Reachability } from "../copy";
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
let opened: { epoch: number; kv: KeyValueStore } | undefined;
function storeForSession(epoch: number) {
  if (opened?.epoch !== epoch) opened = { epoch, kv: openStore() };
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
  const enabled = !!lists?.setProperty && deviceFirst();
  const online = reachability !== "offline";
  const request = useRef<() => void>(() => {});
  useEffect(() => {
    if (!enabled || !online || !workspaceId || scope === "unknown" || epoch !== currentEpoch()) return;
    const kv = storeForSession(epoch);
    let active = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const mine = () => active && epoch === currentEpoch();
    const schedule = () => {
      if (mine() && retry === undefined) retry = setTimeout(() => {
        retry = undefined;
        request.current();
      }, 60_000);
    };
    const send = async (workspace: string) => {
      const id = workspace as Id<"workspaces">;
      const io = changeIO({
        whereIs: (noteId) => locate(workspace, workspace === workspaceId ? scope : "team", noteId).catch(() => null),
        readNote: (path) => readNote({ workspaceId: id, path }),
        async writeNote(path, text, expectedEtag, expectedNoteId) {
          const written = await writeNote({ workspaceId: id, path, text, expectedEtag, onlyCurrent: true, expectedNoteId });
          if (epoch === currentEpoch()) announceBucketWrite({ workspaceId: workspace, path: written.path });
        },
      });
      const result = await sendWaiting(workspace, changeStore(kv, workspace), io);
      if (result.stopped) schedule();
      return result.stopped;
    };
    async function all() {
      if (mine() && await send(workspaceId!)) return;
      for (const workspace of await workspacesWaiting(kv)) {
        if (!mine()) return;
        if (workspace !== workspaceId && await send(workspace)) return;
      }
    }
    request.current = () => { void all().catch(schedule); };
    request.current();
    return () => {
      active = false;
      request.current = () => {};
      clearTimeout(retry);
    };
  }, [enabled, online, epoch, workspaceId, scope, readNote, writeNote]);

  return useMemo(() => {
    if (!enabled || !lists || !workspaceId || epoch !== currentEpoch()) return lists;
    return waitingLists(lists, {
      workspaceId,
      store: changeStore(storeForSession(epoch), workspaceId),
      online: () => !lists.isOffline?.(),
      mine: () => epoch === currentEpoch(),
      send: () => request.current(),
      newId: () => `${Date.now()}-${++sequence}`,
    });
  }, [enabled, lists, workspaceId, epoch]);
}
