import type { Dispatch, SetStateAction } from "react";
import { isEmpty, localPathOf, type Outbox, type PendingOp, type PendingWrite } from "../outbox";
import { linkedSending } from "../linkedCreate";
import { drainOutbox, type DrainDeps, type DrainReport, type OpOutcome, type OpSent, type WriteOutcome } from "../sync";
import type { OpenNote, Visibility } from "../../console/files/types";
import { reconcile } from "./reconcile";
import { applyPass, rememberLanded } from "./applyPass";
import { getOutbox, putOutbox } from "../cache";
import { claimQueue } from "../queuePasses";
import type { KeyValueStore } from "../memory";

/** Everything `useOfflineNotes`'s `drain` reads, handed in from the hook. */
export interface DrainInputs {
  workspaceId: string | null;
  /** Is the account this queue is filed under the one signed in? Asked before every request. */
  maySend: () => boolean;
  mine: () => boolean;
  /** `files.offline-single-send`: one sender per queue (`queuePasses.ts`). */
  singleSend: boolean;
  store: KeyValueStore;
  /** Whether the device still files typing under this account. */
  typing: () => boolean;
  commit: (next: Outbox, immediate: boolean) => void;
  rememberCreated: (note: OpenNote) => void;
  rememberOpDone: (done: OpSent) => void;
  rememberSent: (body: { path: string; text: string; etag: string }) => void;
  setLastDrain: Dispatch<SetStateAction<DrainReport | null>>;
  draining: { current: boolean };
  outboxRef: { readonly current: Outbox };
  writeRef: { readonly current: (write: PendingWrite) => Promise<WriteOutcome> };
  shouldWriteRef: { readonly current: ((write: PendingWrite) => boolean) | undefined };
  opRef: { readonly current: ((op: PendingOp) => Promise<OpOutcome>) | undefined };
  readRef?: { readonly current: DrainDeps["read"] };
  storedRef: { readonly current: DrainDeps["stored"] };
  /** A new note took another name: its draft and the open editor follow it. */
  onMoved: (from: string, to: string) => void;
  onWrittenRef: {
    readonly current: ((result: { path: string; etag: string; shownAt?: string; created: boolean; text?: string }) => void) | undefined;
  };
  onOpDoneRef: { readonly current: ((done: OpSent) => void) | undefined };
  folderDefaultRef: { readonly current: ((path: string) => Visibility) | undefined };
  collaborationOwnedRef: { readonly current: Set<string> };
}

/**
 * One pass at emptying the live queue: the body of `useOfflineNotes`'s `drain`,
 * which keeps its `useCallback` and dependency list. The refs are read when
 * this runs, exactly as the callback read them.
 */
export function drainLiveQueue({
  workspaceId,
  maySend,
  mine,
  singleSend,
  store,
  typing,
  commit,
  rememberCreated,
  rememberOpDone,
  rememberSent,
  setLastDrain,
  draining,
  outboxRef,
  writeRef,
  shouldWriteRef,
  opRef,
  readRef,
  storedRef,
  onMoved,
  onWrittenRef,
  onOpDoneRef,
  folderDefaultRef,
  collaborationOwnedRef,
}: DrainInputs): void {
  /*
    Not a device write, and gated anyway. The console stays mounted through
    `await signOut()`, and this fires from an effect the moment a queue and a
    connection exist — so a reconnection inside that window would send the
    queue the person was just told had been discarded, to the bucket, under a
    session that is ending.

    It is still not a cancellation: a drain already in flight finishes, and
    what the epoch stops is anything it would write back to this device.
  */
  if (draining.current || workspaceId === null || !mine() || !maySend()) return;
  const current = outboxRef.current;
  if (isEmpty(current)) return;
  // `null`: `drainAll` has this queue. Its release calls back here.
  const release = singleSend ? claimQueue(workspaceId) : undefined;
  if (release === null) return;
  draining.current = true;

  const send = opRef.current;
  void drainOutbox(current, {
    write: (write) => writeRef.current(write),
    // A create is never another protocol's: a path it holds is the note already stored there.
    shouldWrite: (write) =>
      !linkedSending.has(write.pressedAt) &&
      (write.baseEtag === null || (!collaborationOwnedRef.current.has(write.path) && (shouldWriteRef.current?.(write) ?? true))),
    ...(readRef?.current === undefined ? {} : { read: readRef.current }),
    ...(storedRef.current === undefined ? {} : { stored: storedRef.current }),
    ...(send === undefined ? {} : { op: (op: PendingOp) => send(op) }),
    now: () => Date.now(),
    maySend,
    onOpDone: (done) => {
      rememberOpDone(done);
    },
  })
    .then(async ({ outbox: next, report }) => {
      const pass = { from: current, next, report };
      /*
        The person switched context mid-pass, so the live queue is another
        context's. The result goes to this queue's own record instead, or
        what was just sent would be sent again on the way back.
      */
      if (singleSend && outboxRef.current.workspaceId !== workspaceId) {
        if (!typing()) return;
        const latest = reconcile(await getOutbox(store, workspaceId), next, report);
        if (!typing()) return;
        await putOutbox(store, latest);
        for (const { from, to } of report.moved) onMoved(from, to);
        rememberLanded({ folderDefaultRef, rememberCreated, rememberSent }, pass);
        return;
      }
      applyPass(
        { commit, outboxRef, onMoved, onWrittenRef, onOpDoneRef, setLastDrain, folderDefaultRef, rememberCreated, rememberSent },
        pass,
      );
    })
    .catch(() => {
      // `drainOutbox` does not throw; an injected `write` that rejects rather
      // than resolving an outcome would land here. The queue is untouched, so
      // the next reconnection tries again.
    })
    .finally(() => {
      draining.current = false;
      release?.();
    });
}
