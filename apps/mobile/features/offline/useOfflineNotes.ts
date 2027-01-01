import { linkedSending } from "./linkedCreate";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  cachedNoteCopies,
  getOutbox,
  putDraft,
  putOutbox,
  retireCopies,
  sweep,
  type Draft,
} from "./cache";
import { moveNewDraft } from "./newNoteDraft";
import type { NotesSide } from "./otherSide";
import { takeOtherSide } from "./otherSideEntry";
import { gatherCopies, openStore } from "./store";
import { currentEpoch, currentTypingEpoch } from "./epoch";
import { maySend, unfiledCounts } from "./filed";
import { adoptCachedNotes } from "./mirror";
import { holdAncestors, releaseAncestors } from "./mirrorHolds";
import { openSavedCopies } from "./savedCopies";
import type { KeyValueStore } from "./memory";
import { emptyOutbox, opsOf, type Outbox, type PendingOp, type PendingWrite } from "./outbox";
import type { DrainReport, OpOutcome, OpSent, WriteOutcome } from "./sync";
import { collaborationOwnedPaths } from "./collaborationOwnership";
import { useReachability } from "./reachability";
import { useBrowserCopy } from "./browserCopy";
import type { CacheScope } from "./keys";
import type { VisibilityTier } from "../console/visibility";
import type { OpenNote, Visibility } from "../console/files/types";
import { PERSIST_DEBOUNCE_MS, type OfflineNotes } from "./offlineNotes/contract";
import { draftHome, buildOfflineNotesApi } from "./offlineNotes/api";
import { rememberCreatedCopy, rememberOpDoneCopy, rememberSentCopy } from "./offlineNotes/deviceCopies";
import { drainLiveQueue } from "./offlineNotes/drain";
import { applyPass } from "./offlineNotes/applyPass";
import { onQueueReleased, type QueuePass } from "./queuePasses";
import { useFlagOnceKnown } from "../flags/useFlag";

/**
 * The offline layer, as one object the file browser can hold.
 *
 * Everything interesting is in the pure modules beside this one and is tested
 * without a renderer. This is the wiring: it owns the store, hydrates the queue
 * for the context you are in, keeps the queue mirrored to the store, and runs a
 * drain when the connection comes back.
 *
 * ## Why the queue lives in React state *and* in the store
 *
 * The store is the record; the state is what the console renders from. Writing
 * only to the store would mean a read on every render, and holding only state
 * would mean the queue dies with the tab — which is the bug. They are kept in
 * step in one place (`commit`), so there is no path that updates one without
 * the other.
 *
 * ## Why writing it down is debounced and settling it is not
 *
 * Every keystroke updates the in-memory queue, because that costs nothing and
 * the console has to draw from it. Persisting on every keystroke would be a
 * `JSON.stringify` of the whole queue into `localStorage` per character. So the
 * write down is trailing-debounced by `PERSIST_DEBOUNCE_MS`, which bounds what
 * a crash costs to a second of typing — and anything that *removes* work from
 * the queue (a drain settling, a person discarding) is written through
 * immediately, because the failure mode there is resurrection: an entry that
 * was sent successfully coming back after a reload and being sent again.
 *
 * ## Why every write is gated on the session epoch
 *
 * Everything this hook writes is fire-and-forget over an async store, and the
 * reads that feed it are Convex actions with no client-side timeout — so a
 * write can land arbitrarily long after the press that ended the session, and
 * neither sign-out nor unmount cancels one. `forgetLocalCopies` bumps
 * `epoch.ts` before it clears; this mount captured its number once, and every
 * writer below drops its write when the two no longer agree. Without that the
 * clear is a point-in-time `remove()` loop with an open window behind it, and
 * the measured result is a private note body back on the device after sign-out.
 * See `epoch.ts` for the whole argument, including why it re-arms by itself.
 *
 * ## Why the clearance is an input rather than something this hook derives
 *
 * A cached note is a copy of a *filtered* answer, so the clearance it was read
 * at belongs in its key — `keys.ts` argues that at length. The tier itself is
 * decided in exactly one place in this app (`visibilityTierForRole`, pinned
 * against the control plane's `scopeForRole` by
 * `__tests__/consoleVisibility.test.ts`) and is passed down from the console,
 * because a second derivation here would be a second answer that can disagree
 * with the one on screen — and the direction that disagreement fails is "the
 * device serves more than the person allowed".
 *
 * `unknown` — the moment before the context list lands, or a role a newer
 * control plane invented — writes nothing and reads nothing. Only the two
 * *copies* are gated on it: a draft and the queue are the person's own typing,
 * carry no clearance, and must keep working while the console is still finding
 * out what this person is.
 *
 * ## Where a copy comes from: the mirror, or the bounded cache
 *
 * On a device with a mirror (`mirrorStore.ts` — every native build, and every
 * browser that lets IndexedDB open) a note and a folder listing are read from
 * it and written to it, and the per-note cache in `cache.ts` is retired: its
 * copies are handed to the mirror once, on mount, and removed. The mirror
 * answers the same question for every note rather than for the ones somebody
 * opened, and is re-derived from the server's own filter on every complete
 * sync, which the bounded cache never was. On a browser with no mirror the
 * bounded cache is still the answer, unchanged — so both halves stay, and each
 * `remember*`/`cached*` below picks one per call rather than writing both.
 *
 * The draft and the queue are in `cache.ts` on every device, mirror or not.
 * They are the person's typing, not copies, and nothing about the mirror
 * touches them.
 */

export { PERSIST_DEBOUNCE_MS, type OfflineNotes, type QueuedOp } from "./offlineNotes/contract";
export { reconcile } from "./offlineNotes/reconcile";

export function useOfflineNotes(options: {
  workspaceId: string | null;
  /**
   * How much of this context the person at the keyboard can see.
   *
   * From `visibilityTierForRole`, never re-derived here. `unknown` turns the
   * note and listing cache off — see the file comment.
   */
  tier: VisibilityTier;
  /** The notes are on this device already (a workspace hosted on this Mac), so a lost connection stops nothing. */
  alwaysReachable?: boolean;
  /**
   * Where the workspace's notes live, and its own id, once that is known for sure: what was typed while they lived on
   * the other side is then taken into this queue (`otherSide.ts`).
   */
  livesIn?: { workspaceId: string; side: NotesSide };
  /** The notes are on a Mac this window has no way to: what waits is kept, and sent nowhere. */
  held?: boolean;
  /** Performs one queued write against the control plane. */
  write: (write: PendingWrite) => Promise<WriteOutcome>;
  /** Keep legacy full-file writes parked while durable collaboration owns a note. */
  shouldWrite?: (write: PendingWrite) => boolean;
  /** Called for each write that landed, so the editor can take the new etag. */
  onWritten?: (result: { path: string; etag: string; shownAt?: string }) => void;
  /**
   * Performs one queued op. Optional for the callers with nothing but edits —
   * without it, ops are left in the queue untouched.
   */
  op?: (op: PendingOp) => Promise<OpOutcome>;
  /** The note at a path now, for a link's press that had already landed (`sync.ts` `DrainDeps.read`). */
  read?: (path: string) => Promise<{ text: string; etag: string } | null>;
  /** What is stored at a path, for a new note whose name is taken (`sync.ts`). */
  stored?: (path: string) => Promise<{ text: string; etag: string } | null>;
  /** A queued new note took the next free name. */
  onMoved?: (from: string, to: string) => void;
  /** Called for each op that landed, so the editor can follow a renamed note. */
  onOpDone?: (done: OpSent) => void;
  /**
   * The visibility a new note in this folder gets, as the console last listed
   * it — for the badge of a note created offline, until a sync says. Absent,
   * `private`: a guess never claims a note is shared.
   */
  folderDefaultFor?: (path: string) => Visibility;
}): OfflineNotes {
  const { tier, workspaceId, held = false } = options;
  const network = useReachability();
  const reachability = options.alwaysReachable === true ? "online" : network;
  const browserCopy = useBrowserCopy();
  const singleSend = useFlagOnceKnown("files.offline-single-send");

  /*
    `null` is "we do not know yet", and it is not the same as `team`. Guessing
    the narrow one would be safe to *read* and wrong to *write*: an owner's
    private note would be filed under the clearance a team-level session reads
    at, which is the leak with an extra step. So both halves stop.
  */
  const scope: CacheScope | null = tier === "unknown" ? null : tier;

  // One store for the life of the app. `openStore` probes the platform, and
  // doing that per render would be a `localStorage` write per render.
  const storeRef = useRef<KeyValueStore | null>(null);
  if (storeRef.current === null) storeRef.current = openStore();
  const store = storeRef.current;

  /*
    The session this mount's writes belong to, captured once. Read through a
    ref rather than through state because every writer below is called from a
    callback that outlived the render that made it, which is the same reason
    the injected `write` goes through one — and because a re-render must not be
    able to re-capture it: re-capturing after a sign-out is exactly the race
    the epoch exists to close.
  */
  const epochRef = useRef(currentEpoch());
  /** Whether this mount's session is still the one the device belongs to. */
  const mine = useCallback(() => epochRef.current === currentEpoch(), []);

  /** File waiting edits by account. */
  const typingRef = useRef(currentTypingEpoch());
  const typing = useCallback(() => typingRef.current === currentTypingEpoch(), []);

  const [outbox, setOutbox] = useState<Outbox>(() => emptyOutbox(workspaceId ?? ""));
  const [ready, setReady] = useState(false);
  const [lastDrain, setLastDrain] = useState<DrainReport | null>(null);

  const workspaceRef = useRef(workspaceId);
  workspaceRef.current = workspaceId;
  const [unfiled, setUnfiled] = useState(0);
  const outboxRef = useRef(outbox);
  outboxRef.current = outbox;

  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftPending = useRef<Draft | null>(null);
  const draining = useRef(false);
  const collaborationOwnedRef = useRef<Set<string>>(new Set());

  /*
    The callbacks below outlive the render that made them — a drain runs
    seconds after the reconnection that started it — so the injected write and
    the notification go through refs rather than being captured. Without this
    every one of them would be rebuilt on each render and the drain effect
    would re-fire on each render with it.
  */
  const writeRef = useRef(options.write);
  writeRef.current = options.write;
  const shouldWriteRef = useRef(options.shouldWrite);
  shouldWriteRef.current = options.shouldWrite;
  const onWrittenRef = useRef(options.onWritten);
  onWrittenRef.current = options.onWritten;
  const opRef = useRef(options.op);
  opRef.current = options.op;
  const readRef = useRef(options.read);
  readRef.current = options.read;
  const onOpDoneRef = useRef(options.onOpDone);
  onOpDoneRef.current = options.onOpDone;
  const storedRef = useRef(options.stored);
  storedRef.current = options.stored;
  const onMovedRef = useRef(options.onMoved);
  onMovedRef.current = options.onMoved;

  /** Typing kept under the old name goes with the note. */
  const moved = useCallback(
    (from: string, to: string) => {
      const pending = draftPending.current;
      if (pending !== null && pending.path === from && !pending.baseEtag) {
        draftPending.current = { ...pending, path: to };
        const home = draftHome.get(pending);
        if (home !== undefined) draftHome.set(draftPending.current, home);
      }
      const id = workspaceId;
      if (id !== null) {
        void moveNewDraft(store, id, from, to, mine).catch(() => {});
      }
      onMovedRef.current?.(from, to);
    },
    [mine, store, workspaceId],
  );
  const folderDefaultRef = useRef(options.folderDefaultFor);
  folderDefaultRef.current = options.folderDefaultFor;

  const flush = useCallback(
    (next: Outbox) => {
      if (persistTimer.current !== null) {
        clearTimeout(persistTimer.current);
        persistTimer.current = null;
      }
      /*
        A drain settling during `await signOut()` reaches here through
        `commit(..., true)`. Writing then would re-persist the very queue the
        person was warned about and pressed "discard" on, onto the machine the
        next person signs in on.
      */
      if (!typing()) return;
      void putOutbox(store, next).catch(() => {
        /*
          The store refused — a full `localStorage`, most likely. The queue is
          still in memory and still drains; what is lost is surviving a reload.
          Nothing useful can be done here, and throwing would take down the
          render that made the edit. `copy.ts` has the sentence for a queue that
          is not written down; this is where the app finds out it is in that
          state.
        */
      });
    },
    [store, typing],
  );

  /** Update both copies. `immediate` for anything that removes work. */
  const commit = useCallback(
    (next: Outbox, immediate: boolean) => {
      setOutbox(next);
      outboxRef.current = next;
      if (immediate) {
        flush(next);
        return;
      }
      if (persistTimer.current !== null) clearTimeout(persistTimer.current);
      persistTimer.current = setTimeout(() => {
        persistTimer.current = null;
        // Checked when the timer fires, not when it is armed: the second in
        // between is the ordinary case — type, press sign out.
        if (!typing()) return;
        void putOutbox(store, outboxRef.current).catch(() => {});
      }, PERSIST_DEBOUNCE_MS);
    },
    [flush, store, typing],
  );

  /** Set below, once `drain` and the copies it writes exist. */
  const releasedRef = useRef<(pass: QueuePass | undefined) => void>(() => {});

  /** Read the queue for this context back off the store. */
  useEffect(() => {
    let cancelled = false;
    setReady(false);
    if (workspaceId === null) {
      setOutbox(emptyOutbox(""));
      return;
    }
    /*
      Heard from before the read: a pass that ends between the two would leave
      this holding what it has already sent. Such a one is applied once loaded.
    */
    let hydrated = false;
    const early: (QueuePass | undefined)[] = [];
    const stop = onQueueReleased(workspaceId, (pass) => {
      if (!hydrated) early.push(pass);
      else releasedRef.current(pass);
    });
    void Promise.all([getOutbox(store, workspaceId), collaborationOwnedPaths(store, workspaceId)]).then(([loaded, owned]) => {
      if (cancelled) return;
      collaborationOwnedRef.current = owned;
      setOutbox(loaded);
      outboxRef.current = loaded;
      setReady(true);
      hydrated = true;
      for (const pass of early) releasedRef.current(pass);
    });
    return () => {
      cancelled = true;
      stop();
    };
  }, [store, workspaceId]);

  useEffect(() => {
    if (ready) gatherCopies(browserCopy);
  }, [ready, browserCopy]);

  /**
   * Bound the cache, once, after the queue has loaded.
   *
   * Deliberately not on a timer and not before hydration: the sweep walks every
   * key, and the one thing it must never race is the read that decides what is
   * in the queue.
   */
  useEffect(() => {
    if (!ready) return;
    void (async () => {
      /*
        On a device with a mirror, the note and listing copies are handed over
        and retired first — see the file comment. Adopted before removal, so a
        copy that is the ancestor of an edit queued before the upgrade keeps
        its Merge; removed only once the adoption has been written, so a
        session that ended part-way (the adoption refused by the barrier)
        leaves the copies for `forgetLocalCopies`, which is already taking them.
      */
      const mirror = await openSavedCopies();
      if (mirror !== null && mine()) {
        let handedOver = true;
        for (const group of await cachedNoteCopies(store)) {
          const adopted = await adoptCachedNotes(
            mirror,
            epochRef.current,
            group.scope,
            group.workspaceId,
            group.copies,
          );
          if (!adopted && !mine()) handedOver = false;
        }
        if (handedOver && mine()) await retireCopies(store);
      }
      await sweep(store, { now: Date.now() });
    })().catch(() => {});
  }, [mine, ready, store]);

  /*
    The versions this context's live queue is based on, held for the mirror.

    The store's copy of the queue trails this one by up to
    `PERSIST_DEBOUNCE_MS`, and a sync that ran in that second would see no
    queued edit and replace the body it is based on. The hold closes that
    second; `mirrorHolds.ts` has the rest of the argument.
  */
  const holdOwner = useRef(`outbox:${Math.random().toString(36).slice(2)}`).current;
  useEffect(() => {
    const byPath: Record<string, (string | null)[]> = {};
    for (const write of outbox.writes) (byPath[write.path] ??= []).push(write.baseEtag);
    holdAncestors(holdOwner, workspaceId, byPath);
  }, [holdOwner, outbox, workspaceId]);
  useEffect(() => () => releaseAncestors(holdOwner), [holdOwner]);

  useEffect(
    () => () => {
      if (persistTimer.current !== null) {
        clearTimeout(persistTimer.current);
        persistTimer.current = null;
        if (typing()) void putOutbox(store, outboxRef.current).catch(() => {});
      }
      if (draftTimer.current !== null) {
        clearTimeout(draftTimer.current);
        draftTimer.current = null;
        const latest = draftPending.current;
        draftPending.current = null;
        const at = (latest === null ? undefined : draftHome.get(latest)) ?? workspaceRef.current;
        if (latest !== null && at !== null && typing()) void putDraft(store, at, latest).catch(() => {});
      }
    },
    [store, typing],
  );

  useEffect(() => {
    let cancelled = false;
    setUnfiled(0);
    if (workspaceId === null) return;
    void unfiledCounts(store, workspaceId).then(
      (some) => void (!cancelled && setUnfiled(some.pending)),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [store, workspaceId]);

  /** See `rememberSentCopy`. */
  const rememberSent = useCallback(
    (body: { path: string; text: string; etag: string }) =>
      rememberSentCopy({ workspaceId, scope, store, mine, epochRef }, body),
    [mine, scope, store, workspaceId],
  );

  /** See `rememberCreatedCopy`. */
  const rememberCreated = useCallback(
    (note: OpenNote) => rememberCreatedCopy({ workspaceId, scope, store, mine, epochRef }, note),
    [mine, scope, store, workspaceId],
  );

  /** See `rememberOpDoneCopy`. */
  const rememberOpDone = useCallback(
    (done: OpSent) => rememberOpDoneCopy({ workspaceId, scope, store, mine, epochRef }, done),
    [mine, scope, store, workspaceId],
  );

  /**
   * An undo that puts the ops back exactly as they were before one press.
   *
   * Only while nothing has touched them since, and never during a drain: an op
   * already on the wire cannot be recalled by editing the queue, and restoring
   * the rename a delete folded into, after the delete reached the bucket, would
   * queue a rename of a note in the trash.
   */
  const undoTo = useCallback(
    (before: Outbox, after: Outbox) => () => {
      if (draining.current) return false;
      const now = outboxRef.current;
      if (now.ops !== after.ops || now.writes !== after.writes) return false;
      commit({ ...now, writes: before.writes, ops: opsOf(before) }, true);
      return true;
    },
    [commit],
  );

  /** See `drainLiveQueue`. */
  const drain = useCallback(() => {
      // Held until the flag is known, so the first send is made the right way.
      if (singleSend === undefined || held) return;
      drainLiveQueue({
        singleSend,
        store,
        typing,
        workspaceId,
        maySend: () => maySend(store),
        mine,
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
        onMoved: moved,
        onWrittenRef,
        onOpDoneRef,
        folderDefaultRef,
        collaborationOwnedRef,
      });
    },
    [commit, held, mine, moved, rememberCreated, rememberOpDone, rememberSent, singleSend, store, typing, workspaceId],
  );

  /* `drainAll` let this queue go: take in what it did, then send what is left. */
  releasedRef.current = (pass) => {
    if (!mine()) return;
    if (pass !== undefined) {
      applyPass(
        { commit, outboxRef, onMoved: moved, onWrittenRef, onOpDoneRef, setLastDrain, folderDefaultRef, rememberCreated, rememberSent },
        pass,
      );
      for (const done of pass.report.ops.done) rememberOpDone(done);
      // It stopped on a failure: retrying at once would only spend an attempt.
      if (pass.report.stoppedEarly) return;
    }
    if (reachability !== "offline") drain();
  };

  /** Empty the queue whenever we believe we can reach the bucket. */
  useEffect(() => {
    if (!ready || reachability === "offline") return;
    drain();
  }, [drain, reachability, ready]);

  /* Once per workspace and side: what was typed before the workspace moved here. */
  const drainRef = useRef(drain);
  drainRef.current = drain;
  const reachableRef = useRef(reachability !== "offline");
  reachableRef.current = reachability !== "offline";
  const movedId = options.livesIn?.workspaceId;
  const side = options.livesIn?.side;
  useEffect(() => {
    if (!ready || movedId === undefined || side === undefined) return;
    void takeOtherSide(store, movedId, side, {
      now: () => outboxRef.current,
      commit: (next) => commit(next, true),
      mine: () => typing() && maySend(store),
    }).then(() => { if (reachableRef.current) drainRef.current(); }).catch(() => {});
  }, [commit, movedId, ready, side, store, typing]);

  // A press still being sent is not shown as waiting; the queue itself holds it (`linkedCreate.ts`).
  const shown = useMemo(
    () => (outbox.writes.some((write) => linkedSending.has(write.pressedAt)) ? { ...outbox, writes: outbox.writes.filter((write) => !linkedSending.has(write.pressedAt)) } : outbox),
    [outbox],
  );

  const api = useMemo<OfflineNotes>(
    () =>
      buildOfflineNotesApi({
        workspaceId,
        scope,
        store,
        ready,
        reachability,
        outbox: shown,
        unfiled,
        lastDrain,
        browserCopy,
        mine,
        typing,
        commit,
        drain,
        rememberSent,
        undoTo,
        epochRef,
        outboxRef,
        draining,
        draftPending,
        draftTimer,
      }),
    [
      browserCopy,
      commit,
      drain,
      lastDrain,
      mine,
      shown,
      reachability,
      ready,
      rememberSent,
      scope,
      store,
      typing,
      undoTo,
      unfiled,
      workspaceId,
    ],
  );

  return api;
}
