import { mirroredFolders, mirroredPaths } from "../mirrorFolders";
import { linkedSending } from "../linkedCreate";
import {
  clearDraft,
  clearNote,
  putOutbox,
  getDraft,
  getListing,
  getNote,
  putDraft,
  putListing,
  putNote,
  type Draft,
} from "../cache";
import {
  forgetMirroredNote,
  mirroredAncestor,
  mirroredListing,
  mirroredTree,
  mirroredNote,
  putMirroredNotes,
  rememberMirroredFolders,
} from "../mirror";
import { neededEtags } from "../mirrorHolds";
import { openMirrorStore } from "../mirrorStore";
import { cleanUpOwed, openSavedCopies } from "../savedCopies";
import { deviceFirst } from "../deviceFirst";
import { keptServerTree, serverTree } from "../serverTree";
import type { KeyValueStore } from "../memory";
import {
  answerLinked,
  claimedPaths,
  linkedSlot,
  counts,
  discard,
  dropOp as dropOpFrom,
  enqueue,
  find,
  isUntitledCreate,
  forceMine,
  opsOf,
  overrideOp as overrideOpIn,
  queueFolder as queueFolderIn,
  queueFolderMove as queueFolderMoveIn,
  queueFolderRemoval as queueFolderRemovalIn,
  queueMove as queueMoveIn,
  queueRemoval as queueRemovalIn,
  retry,
  retryOp as retryOpIn,
  localPathOf,
  rebaseOp as rebaseOpIn,
  routesThroughQueue,
  serverPathOf,
  settle,
  type Outbox,
  type OutboxCounts,
} from "../outbox";
import { beforeFolderMoves } from "../outboxPaths";
import { draftsWithWords, holdsWords, neverStoredDrafts, NameTaken } from "../keptNew";
import { devicePicture, keepPicture, sendPendingPictures } from "../devicePictures";
import { draftOnOpen, handOver, recordWordsIn, type RecordWords } from "../oldDraft";
import { keptTypingIn } from "../../console/collaboration/record";
import { noteAnswered } from "../../console/collaboration/replacedNote";
import type { DrainReport } from "../sync";
import { scopedKeyFor, type CacheScope } from "../keys";
import type { Reachability } from "../copy";
import { currentEpoch } from "../epoch";
import { maySend } from "../filed";
import { belongsOnThisMac } from "../thisMac";
import { FILED_SCOPE, filedAncestor, filedRoot } from "../mirrorFiled";
import { newOpId } from "./reconcile";
import { PERSIST_DEBOUNCE_MS, type OfflineNotes } from "./contract";

/** The workspace a waiting draft was typed in, which may not be the one open when it is written. */
export const draftHome = new WeakMap<Draft, string>();

/** Everything the object below closes over, from the render that builds it. */
export interface OfflineNotesInputs {
  workspaceId: string | null;
  scope: CacheScope | null;
  store: KeyValueStore;
  ready: boolean;
  reachability: Reachability;
  outbox: Outbox;
  unfiled?: number;
  lastDrain: DrainReport | null;
  /** `app.browser-copy` is on for this person, in a browser tab. */
  browserCopy?: boolean;
  mine: () => boolean;
  typing?: () => boolean;
  commit: (next: Outbox, immediate: boolean) => void;
  drain: () => void;
  rememberSent: (body: { path: string; text: string; etag: string }) => void;
  undoTo: (before: Outbox, after: Outbox) => () => boolean;
  epochRef: { readonly current: number };
  outboxRef: { readonly current: Outbox };
  draining: { readonly current: boolean };
  draftPending: { current: Draft | null };
  draftTimer: { current: ReturnType<typeof setTimeout> | null };
}

function withUnfiled(own: OutboxCounts, unfiled: number): OutboxCounts {
  return unfiled === 0 ? own : { ...own, pending: own.pending + unfiled };
}

/**
 * The object `useOfflineNotes` returns, built inside that hook's `useMemo` and
 * under that memo's dependency list. A plain function so the hook file stays
 * the wiring: every value is handed in from the render that builds it, and the
 * refs are read when a method is called, exactly as the hook's own closures
 * read them.
 */
export function buildOfflineNotesApi({
  workspaceId,
  scope,
  store,
  ready,
  reachability,
  outbox,
  unfiled = 0,
  lastDrain,
  browserCopy = false,
  mine,
  typing = mine,
  commit,
  drain,
  rememberSent,
  undoTo,
  epochRef,
  outboxRef,
  draining,
  draftPending,
  draftTimer,
}: OfflineNotesInputs): OfflineNotes {
  /*
    One value that says whether a *copy* may be touched at all, and under what
    clearance: a context has to be open and its tier has to be known. It is an
    object rather than a boolean so that the two facts travel together — a
    flag plus two separately-read variables is how a call site ends up filing
    a note under a clearance the flag was not about. Drafts and the queue are
    deliberately not behind it: they are typing, not a copy of an answer.
  */
  const copies: { scope: CacheScope; workspaceId: string } | null =
    workspaceId === null || scope === null ? null : { scope, workspaceId };
  const workspace = workspaceId ?? "";
  /** Where a note's live record is: a local workspace has no copies, and still keeps words not sent yet (`collaboration/localNote.ts`). */
  const records = copies ?? (workspaceId !== null && belongsOnThisMac(workspaceId) ? { scope: "private" as const, workspaceId } : null);
  /*
    Trailing-debounced, for the same reason the queue's write-down is: a draft
    is remembered on every keystroke, and a `JSON.stringify` into
    `localStorage` per character is a typing experience. The bound on what a
    crash costs is `PERSIST_DEBOUNCE_MS` of typing.
  */
  /** Whether a waiting draft is this workspace's: work begun in one can finish while another is open. */
  const isHere = (draft: Draft) => (draftHome.get(draft) ?? workspace) === workspace;
  const writeDraftDown = (draft: Draft): void => {
    // One note waits at a time: another note's words are written now rather than replaced (SUPA-391).
    const waiting = draftPending.current;
    if (waiting !== null && (waiting.path !== draft.path || !isHere(waiting)) && typing()) {
      void putDraft(store, draftHome.get(waiting) ?? workspace, waiting).catch(() => {});
    }
    draftHome.set(draft, workspace);
    draftPending.current = draft;
    if (draftTimer.current !== null) return;
    draftTimer.current = setTimeout(() => {
      draftTimer.current = null;
      const latest = draftPending.current;
      draftPending.current = null;
      // The gap this closes is the most ordinary sequence in the product:
      // type a word, press sign out. Checked when the timer fires.
      if (latest !== null && typing()) void putDraft(store, draftHome.get(latest) ?? workspace, latest).catch(() => {});
    }, PERSIST_DEBOUNCE_MS);
  };
  const stillMine = () => mine() && maySend(store);
  const recordWords = async (path: string): Promise<RecordWords | null> => {
    if (records === null || !stillMine()) return null;
    const raw = await store.get(scopedKeyFor("collaboration", records.scope, records.workspaceId, path)).catch(() => null);
    return stillMine() ? recordWordsIn(raw) : null;
  };
  // Reading a sync record may span a draft flush. Never clear a later save.
  const stillStored = async (draft: Draft) => {
    const latest = await getDraft(store, workspace, draft.path).catch(() => null);
    return latest !== null && latest.savedAt === draft.savedAt && latest.text === draft.text &&
      latest.baseEtag === draft.baseEtag && latest.took === draft.took;
  };
  return {
    ready,
    durable: store.durable,
    deviceFirst: deviceFirst(),
    browserCopy,
    reachability,
    outbox,
    counts: withUnfiled(counts(outbox), unfiled),
    ownCounts: counts(outbox),

    /*
      The three `remember*` writers below each drop their write when the
      session that started the read has ended — see the file comment. The
      check is here rather than inside `cache.ts` on purpose: those functions
      take a store and are the same ones `forget.ts` and the tests drive, and
      a module that silently refused to write under some global would be
      untestable and would make `putNote` mean two different things.
    */
    rememberNote: (note) => {
      if (copies === null || !mine()) return;
      const epoch = epochRef.current;
      void (async () => {
        const mirror = await openSavedCopies();
        if (mirror === null) {
          await putNote(store, copies.scope, copies.workspaceId, note, Date.now());
          return;
        }
        /*
          Through the one writer the sync uses too, so an online open keeps
          the ancestor a parked write needs — the read cache lost it here,
          the moment a note with a conflicted write was opened online.
        */
        const needed = await neededEtags(store, copies.workspaceId);
        if (!mine()) return;
        await putMirroredNotes(
          mirror,
          epoch,
          copies.scope,
          copies.workspaceId,
          [note],
          needed,
          Date.now(),
        );
      })().catch(() => {});
    },
    rememberBody: (body) => {
      if (copies === null) return;
      rememberSent(body);
    },
    rememberListing: (listing) => {
      if (copies === null || !mine()) return;
      const epoch = epochRef.current;
      void (async () => {
        const mirror = await openSavedCopies();
        if (mirror === null) {
          await putListing(store, copies.scope, copies.workspaceId, listing, Date.now());
          return;
        }
        // The mirror derives every listing from paths; what a listing adds
        // is each folder's own default, for its badge offline.
        await rememberMirroredFolders(mirror, epoch, copies.scope, copies.workspaceId, listing);
      })().catch(() => {});
    },
    cachedNote: async (path) => {
      if (copies === null) return null;
      const mirror = await openSavedCopies();
      return mirror === null
        ? getNote(store, copies.scope, copies.workspaceId, path)
        : mirroredNote(mirror, copies.scope, copies.workspaceId, path);
    },
    cachedListing: async (path) => {
      if (copies === null) return null;
      const mirror = await openSavedCopies();
      if (mirror === null) return getListing(store, copies.scope, copies.workspaceId, path);
      const found = await mirroredFolders(mirror, copies.scope, copies.workspaceId, [path]);
      if (found === undefined) return mirroredListing(mirror, copies.scope, copies.workspaceId, path);
      const listing = found.value.get(path);
      return listing === undefined ? null : { value: listing, cachedAt: found.cachedAt };
    },
    cachedFolders: async (workspaceId, folders) => {
      if (copies === null || copies.workspaceId !== workspaceId) return undefined;
      const mirror = await openSavedCopies();
      return mirror === null ? undefined : mirroredFolders(mirror, copies.scope, copies.workspaceId, folders);
    },
    cachedPaths: async (workspaceId) => {
      if (copies === null || copies.workspaceId !== workspaceId) return undefined;
      const mirror = await openSavedCopies();
      return mirror === null ? undefined : mirroredPaths(mirror, copies.scope, copies.workspaceId);
    },
    cachedTree: async (workspaceId) => {
      if (copies === null || copies.workspaceId !== workspaceId) return null;
      const mirror = await openSavedCopies();
      // A browser tab keeps no copy; it has the tree it walked this session.
      return mirror === null
        ? (serverTree(copies.scope, copies.workspaceId, epochRef.current) ??
          keptServerTree(copies.scope, copies.workspaceId))
        : mirroredTree(mirror, copies.scope, copies.workspaceId);
    },
    instantCopy: async (path) => {
      if (copies === null) return null;
      const mirror = await openSavedCopies();
      if (mirror !== null) return mirroredNote(mirror, copies.scope, copies.workspaceId, path);
      if (!browserCopy) return null;
      /*
        A browser tab's copy (`app.browser-copy`, SUPA-272 option C): the note this browser opened last, filed by
        `rememberNote` under the same clearance. Shown read-only until the current version arrives, so nothing can
        be typed over a version that may be old; the open drops it if access is refused.
      */
      const kept = await getNote(store, copies.scope, copies.workspaceId, path);
      return kept === null ? null : { ...kept, value: { ...kept.value, readOnly: true, heldCopy: true } };
    },
    ancestorFor: async (path, baseEtag) => {
      if (copies === null) return null;
      const mirror = await openMirrorStore();
      if (mirror !== null) {
        const found = cleanUpOwed() ? null : await mirroredAncestor(mirror, copies.scope, copies.workspaceId, path, baseEtag);
        if (baseEtag === null || found?.etag === baseEtag) return found;
        return (await filedAncestor(mirror, store.filed?.account() ?? null, copies.workspaceId, path, baseEtag)) ?? found;
      }
      const cached = await getNote(store, copies.scope, copies.workspaceId, path);
      return cached === null ? null : { text: cached.value.text, etag: cached.value.etag };
    },

    /*
      Not gated on `copies`, which is what every other line on the copy side
      of this object is. `copies` is `null` while the clearance is unknown,
      and a *read* must stop there — filing or serving a copy under a
      clearance nobody has established is the leak `keys.ts` argues about at
      length. A **removal** fails the other way round: refusing to clear
      because the tier has not landed yet would leave the plaintext exactly
      where the caller asked for it to stop being, in the one window where
      nobody can prove it is safe. So this needs only the workspace.
    */
    forgetNote: (path) => {
      if (workspaceId === null) return;
      void clearNote(store, workspace, path).catch(() => {});
      // Both bodies and the entry, at every clearance — the mirrored copy is
      // the same plaintext the lock was meant to be the last of.
      void openMirrorStore()
        .then((mirror) =>
          mirror === null
            ? undefined
            : forgetMirroredNote(mirror, epochRef.current, workspace, path),
        )
        .catch(() => {});
    },

    keptNewNotes: async () => (workspaceId === null || !maySend(store) ? [] : neverStoredDrafts(store, workspace)),
    unsentDrafts: async () =>
      workspaceId === null || !maySend(store) ? [] : (await draftsWithWords(store, workspace)).filter((draft) => draft.unsent === true),
    draftPaths: async () => {
      if (workspaceId === null || !maySend(store)) return [];
      const drafts = await draftsWithWords(store, workspace);
      const waiting = draftPending.current === null ? [] : [draftPending.current.path];
      return [...drafts.map((draft) => draft.path), ...waiting, ...outboxRef.current.writes.map((write) => write.path)];
    },
    savedDraft: async (path) => (workspaceId === null ? null : getDraft(store, workspace, path)),
    // Filed under a clearance, as the record is; a record that cannot be read is the controller's to report.
    keptTyping: async (path) => {
      if (records === null || !maySend(store)) return null;
      const held = await store.get(scopedKeyFor("collaboration", records.scope, records.workspaceId, path)).catch(() => null);
      return maySend(store) ? keptTypingIn(held) : null;
    },
    noteAnswered: async (path, note) =>
      records === null ? undefined : noteAnswered(store, scopedKeyFor("collaboration", records.scope, records.workspaceId, path), note),
    draftFor: async (path, note) => {
      const draft = workspaceId === null || !stillMine() ? null : await getDraft(store, workspace, path);
      if (draft === null) return null;
      const kept = draftOnOpen(draft, await recordWords(path), note);
      if (kept === "clear" && await stillStored(draft) && stillMine() && draftPending.current?.path !== path) await clearDraft(store, workspace, path).catch(() => {});
      return typeof kept === "string" || !stillMine() ? null : kept;
    },
    handOverDraft: async (path, took) => {
      if (workspaceId === null || !stillMine()) return;
      // The newest typing may not be written down yet.
      const waiting = draftPending.current?.path === path ? draftPending.current : null;
      if (waiting !== null && (draftHome.get(waiting) ?? workspace) !== workspace) return;
      const draft = waiting ?? (await getDraft(store, workspace, path).catch(() => null));
      if (draft === null) return;
      const kept = handOver(draft, await recordWords(path), took);
      // Typed on meanwhile, or another session's by now: the next change of the record asks again.
      if (kept === draft || (waiting === null && !(await stillStored(draft)))) return;
      if (!stillMine() || (waiting !== null ? draftPending.current !== waiting : draftPending.current?.path === path)) return;
      if (kept === "clear") {
        if (waiting !== null) draftPending.current = null;
        await clearDraft(store, workspace, path).catch(() => {});
        return;
      }
      // A failed write must leave the pending copy for the normal flush.
      if (waiting !== null) writeDraftDown(kept);
      try {
        await putDraft(store, workspace, kept);
        if (waiting !== null && draftPending.current === kept) draftPending.current = null;
      } catch {
        // The pending draft or the previous stored copy still holds the words.
      }
    },
    rememberDraft: (draft) => {
      if (workspaceId === null) return;
      writeDraftDown(draft);
    },
    maySave: () => stillMine(),
    keepUnsent: async (draft) => {
      if (workspaceId === null || !typing()) return null;
      const waiting = draftPending.current;
      const mine = waiting?.path === draft.path && (draftHome.get(waiting) ?? workspace) === workspace ? waiting : null;
      const there = mine ?? (await getDraft(store, workspace, draft.path).catch(() => null));
      // The note's draft holds all that was typed, which can be more than the save that failed was carrying.
      const more = there !== null && there.text !== draft.text && there.unsent !== true;
      if (more && there.baseEtag !== draft.baseEtag) return null;
      // Signing out can have begun, and cleared this device, meanwhile.
      if (!typing()) return null;
      const kept: Draft = { ...draft, text: more ? there.text : draft.text, unsent: true };
      draftHome.set(kept, workspace);
      if (mine !== null && draftPending.current === mine) draftPending.current = kept;
      await putDraft(store, workspace, kept).catch(() => {});
      return kept.text;
    },
    storeDraft: async (draft) => {
      // Refused rather than skipped: the caller removes the other copy once this answers.
      const cannot = "This device can't keep a draft right now.";
      if (workspaceId === null) throw new Error(cannot);
      // Looked at first: a name with other words is taken whether or not this device may write.
      // The newest typing may not be written down yet.
      const waiting = draftPending.current;
      const mine = waiting?.path === draft.path && (draftHome.get(waiting) ?? workspace) === workspace ? waiting : null;
      const there = mine ?? (await getDraft(store, workspace, draft.path));
      const queued = find(outboxRef.current, draft.path);
      if (queued !== undefined || (there !== null && there.text !== draft.text && holdsWords(there))) {
        throw new NameTaken("Other words are kept under that name.");
      }
      if (!typing()) throw new Error(cannot);
      await putDraft(store, workspace, draft);
    },
    forgetDraft: (path) => {
      if (workspaceId === null) return;
      // Cancel anything still in flight for this note first, or the debounced
      // write lands a second after the clear and resurrects it.
      if (draftPending.current?.path === path && isHere(draftPending.current)) draftPending.current = null;
      void clearDraft(store, workspace, path).catch(() => {});
    },
    settleDraft: ({ path, written, base, newer }) => {
      if (workspaceId === null) return;
      const waiting = draftPending.current !== null && isHere(draftPending.current) ? draftPending.current : null;
      // Typing since the save left, not yet written down: it stays on its way
      // to the device, on top of the version it now sits on.
      if (waiting !== null && waiting.path === path && waiting.text !== written) {
        draftPending.current = { ...waiting, baseEtag: base };
        draftHome.set(draftPending.current, workspace);
        return;
      }
      if (newer !== undefined && newer !== written) {
        writeDraftDown({ path, text: newer, baseEtag: base, savedAt: Date.now() });
        return;
      }
      if (waiting?.path === path) draftPending.current = null;
      void clearDraft(store, workspace, path).catch(() => {});
    },

    /*
      Every mutation below derives from `outboxRef.current`, never from the
      `outbox` this memo closed over.

      React batches state updates, so two of these in one tick — a keystroke
      in one note and a discard in another, or a drain settling while
      somebody types — would both build on the queue as it was at the start
      of the render and the second would silently undo the first. `commit`
      writes the ref synchronously alongside `setOutbox`, so reading it is
      always the latest. The rendered `outbox` above is for drawing.
    */
    /*
      The edits are keyed by the bucket's name for a note — see
      `serverPathOf` — so an edit typed into a note renamed on this device is
      queued against the note the bucket has, and sent before the rename.
    */
    pendingFor: (path) => find(outboxRef.current, serverPathOf(outboxRef.current, path)),
    queueSave: (save) =>
      commit(
        enqueue(outboxRef.current, {
          ...save,
          path: serverPathOf(outboxRef.current, save.path),
          now: Date.now(),
        }),
        false,
      ),
    holdLinked: async (save) => {
      const path = serverPathOf(outboxRef.current, save.path);
      const slot = linkedSlot(outboxRef.current, path);
      const pressedAt = slot.pressedAt ?? Date.now();
      // With no queue loaded, or other words waiting under this name, there is nowhere to keep it: it is only sent.
      if (!slot.free || !ready || workspaceId === null || !typing()) return pressedAt;
      linkedSending.add(pressedAt);
      const next = enqueue(outboxRef.current, { path, text: save.text, baseEtag: null, pressedAt, now: Date.now() });
      commit(next, true);
      // On the device before it is sent. A store that refuses keeps the queue in memory, as for any save.
      await putOutbox(store, next).catch(() => {});
      return pressedAt;
    },
    releaseLinked: (pressedAt, how) => {
      linkedSending.delete(pressedAt);
      // Another workspace is open now: its queue is on the device, and the next pass there settles it as a repeat.
      if (outboxRef.current.workspaceId !== workspaceId) return;
      // Committed even when nothing changed, so a press kept for later is drawn as waiting.
      const next = how === "keep" ? outboxRef.current : answerLinked(outboxRef.current, pressedAt, how === "discard" ? null : how);
      commit({ ...next }, true);
    },
    // The three below all take work *out* of the queue or change what it will
    // do, so they are written through rather than debounced.
    dropQueued: (path) =>
      commit(discard(outboxRef.current, serverPathOf(outboxRef.current, path)), true),
    adoptLegacy: (adoption) => {
      if (workspaceId === null) return;
      const path = serverPathOf(outboxRef.current, adoption.path);
      const queued = find(outboxRef.current, path);
      // The same words are on the server now, whichever version the queue based them on.
      if (queued !== undefined && queued.baseEtag !== null && queued.text === adoption.text) {
        commit(discard(outboxRef.current, path), true);
      }
      void (async () => {
        const draft = await getDraft(store, workspaceId, adoption.path);
        if (draft?.text === adoption.text && draft.baseEtag === adoption.baseEtag) {
          await clearDraft(store, workspaceId, adoption.path);
        }
      })().catch(() => {});
    },
    keepQueued: (path) =>
      commit(forceMine(outboxRef.current, serverPathOf(outboxRef.current, path)), true),
    retryQueued: (path) =>
      commit(retry(outboxRef.current, serverPathOf(outboxRef.current, path)), true),

    serverPathOf: (path) => serverPathOf(outboxRef.current, path),
    localPathOf: (path) => localPathOf(outboxRef.current, path),
    landedQueued: (path, etag, created) => {
      const current = outboxRef.current;
      const server = serverPathOf(current, path);
      const write = find(current, server);
      // A save of the stored note says nothing about a new one waiting under its name.
      if (!created && write !== undefined && isUntitledCreate(write)) return;
      let next = settle(current, server);
      const op = opsOf(next).find((one) => one.path === server);
      if (write !== undefined && op !== undefined && (op.baseEtag === null || op.baseEtag === write.baseEtag)) {
        next = rebaseOpIn(next, op.id, etag);
      }
      commit(next, true);
    },
    routesThroughQueue: (path, folder) => routesThroughQueue(outboxRef.current, path, folder === true),
    claims: (path) => claimedPaths(outboxRef.current).has(path),
    pendingCreate: (path) => {
      const write = find(outboxRef.current, serverPathOf(outboxRef.current, path));
      return write?.baseEtag === null ? write : undefined;
    },
    /*
      Every op below is written through at once rather than debounced: each
      is one press, not a stream of keystrokes, and a rename that survived
      only in memory would come back after a crash as the old name with the
      person's edits queued against a path they think is gone.

      `coalesce` is off while a drain is running — see `QueueOpInput` — which
      is the one thing here that depends on the drain rather than the queue.
    */
    queueMove: ({ from, to, etag }) => {
      // A note inside a folder moved on this device is queued under the folder's old name (`outboxPaths.ts`).
      const next = queueMoveIn(outboxRef.current, {
        id: newOpId(),
        path: beforeFolderMoves(outboxRef.current, from),
        to: beforeFolderMoves(outboxRef.current, to),
        etag,
        now: Date.now(),
        coalesce: !draining.current,
      });
      if (next === null) return { ok: false };
      const before = outboxRef.current;
      commit(next, true);
      return { ok: true, undo: undoTo(before, next) };
    },
    queueRemoval: ({ kind, path, etag }) => {
      const id = newOpId();
      const result = queueRemovalIn(outboxRef.current, {
        id,
        kind,
        path: beforeFolderMoves(outboxRef.current, path),
        etag,
        now: Date.now(),
        coalesce: !draining.current,
      });
      if (result === null) return { ok: false };
      const before = outboxRef.current;
      commit(result.outbox, true);
      if (result.dropped !== undefined) return { ok: true, dropped: result.dropped };
      return { ok: true, undo: undoTo(before, result.outbox) };
    },
    queueFolder: (path) => {
      const at = beforeFolderMoves(outboxRef.current, path);
      const next = queueFolderIn(outboxRef.current, { id: newOpId(), path: at, now: Date.now() });
      if (next === null) return { ok: false };
      const before = outboxRef.current;
      commit(next, true);
      return { ok: true, undo: undoTo(before, next) };
    },
    queueFolderMove: ({ from, to }) => {
      const next = queueFolderMoveIn(outboxRef.current, {
        id: newOpId(),
        path: from,
        to,
        now: Date.now(),
        coalesce: !draining.current,
      });
      if (next === null) return { ok: false };
      const before = outboxRef.current;
      commit(next, true);
      return { ok: true, undo: undoTo(before, next) };
    },
    queueFolderRemoval: ({ kind, path }) => {
      const next = queueFolderRemovalIn(outboxRef.current, {
        id: newOpId(),
        kind,
        path,
        now: Date.now(),
        coalesce: !draining.current,
      });
      if (next === null) return { ok: false };
      const before = outboxRef.current;
      commit(next, true);
      return { ok: true, undo: undoTo(before, next) };
    },
    keepPicture: (leaf, src) => {
      if (copies === null || !mine()) return;
      const epoch = epochRef.current;
      void (async () => {
        const mirror = await openSavedCopies();
        if (mirror === null) return;
        await keepPicture(mirror, epoch, copies.scope, copies.workspaceId, { leaf, src }, Date.now());
      })().catch(() => {});
    },
    devicePicture: async (leaf) => {
      if (copies === null) return null;
      const mirror = await openMirrorStore();
      if (mirror === null) return null;
      const own = filedRoot(store.filed?.account() ?? null, copies.workspaceId);
      const shown = cleanUpOwed() ? null : await devicePicture(mirror, copies.scope, copies.workspaceId, leaf);
      return shown ?? devicePicture(mirror, FILED_SCOPE, own, leaf);
    },
    queuePicture: async ({ leaf, src, contentType }) => {
      const account = store.filed?.account() ?? null;
      if (copies === null || account === null || !typing()) return false;
      const epoch = currentEpoch();
      const mirror = await openMirrorStore();
      if (mirror === null) return false;
      return keepPicture(mirror, epoch, FILED_SCOPE, filedRoot(account, copies.workspaceId), { leaf, src, pending: { contentType } }, Date.now());
    },
    sendPictures: async (send) => {
      const account = store.filed?.account() ?? null;
      const sendable = () => mine() && maySend(store);
      if (copies === null || account === null || !sendable()) return { sent: 0, failed: false };
      const epoch = epochRef.current;
      const mirror = await openMirrorStore();
      if (mirror === null) return { sent: 0, failed: false };
      return sendPendingPictures(mirror, epoch, FILED_SCOPE, filedRoot(account, copies.workspaceId), send, sendable);
    },
    dropOp: (id) => commit(dropOpFrom(outboxRef.current, id), true),
    retryOp: (id) => commit(retryOpIn(outboxRef.current, id), true),
    overrideOp: (id) => commit(overrideOpIn(outboxRef.current, id), true),
    restoreCreate: (write) => {
      const current = outboxRef.current;
      // Only into a name nothing else has taken since.
      if (claimedPaths(current).has(write.path)) return;
      commit({ ...current, writes: [...current.writes, write] }, true);
    },

    drain,
    lastDrain,
  };
}
