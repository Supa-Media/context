import { trackEvent } from "../../../observability/client";
/**
 * Opening a note, and moving the selection to one or away from all of them.
 *
 * Part of `useFileBrowser`, moved out of that file verbatim. The facade calls
 * each part in the order the code used to run, so every hook is still called
 * in the same order with the same dependency lists; what a part reads from an
 * earlier one arrives in `deps`, and is the same value the code closed over
 * before.
 */
/* eslint-disable react-hooks/exhaustive-deps -- Every dependency list in this
   file was moved unchanged from `useFileBrowser.ts`, where the rule accepted
   it. What it reports here is refs, state setters and `dispatch` that now
   arrive through `deps` instead of from a `useRef`, `useState` or `useReducer`
   in the same function, so the rule can no longer see they are stable. */
import { useCallback, useRef } from "react";
import { isServerRefusal, refusesOpen, toFileError } from "../browser";
import { guardLeaving } from "../editor";
import { opensAsDocument, parentPath } from "../paths";
import { isHistoryView } from "../ledgerDownload";
import { rekeyPath } from "../optimistic";
import { raceTimeout } from "../../storage/timeout";
import { isUnreadable } from "../unreadable";
import { restoreFor } from "../../../offline/restore";
import { NOT_CACHED, cachedNotice } from "../../../offline/copy";
import { findEntry } from "../tree";
import type { OpenNote } from "../types";
import type { RestoredDraft } from "../editor";
import { INSTANT_OPEN_MS } from "./timing";
import {
  PREFETCH_SHOWN_FRESH_MS,
  PREFETCH_SHOWN_LIMIT,
  createNotePrefetch,
  splitBatch,
  type NotePrefetch,
} from "./notePrefetch";
import { createLedgerReads, type LedgerReads } from "./saveLedger";
import { leaveBlankNewNote } from "./unsentNotes";
import type { BrowserStateValues } from "./useBrowserState";
import type { FileActionsValues } from "./useFileActions";
import type { ListingsValues } from "./useListings";
import type { OfflineQueueValues } from "./useOfflineQueue";

type OpenNoteDeps =
  & Pick<FileActionsValues, "readNote" | "readNotesAction" | "workspaceId" | "workspaceGenerationRef">
  & Pick<
    BrowserStateValues,
    | "pendingMoveTo"
    | "pendingCreateTo"
    | "renamingRef"
    | "saveLedger"
    | "autosave"
    | "collaborationPaths"
    | "dispatch"
    | "editorRef"
    | "openRun"
    | "setNavigations"
    | "setNotice"
    | "setOpening"
    | "setSelectedPath"
    | "setUnreadable"
    | "setNotFound"
    | "settleOpening"
    | "unsentCreates"
  >
  & Pick<OfflineQueueValues, "listings" | "listingsRef" | "offlineRef">
  & Pick<ListingsValues, "ensureListing" | "refresh" | "reportRefreshFailure">;

/** What one `readNote` answers. */
type NoteRead = Awaited<ReturnType<FileActionsValues["readNote"]>>;

export function useOpenNote(deps: OpenNoteDeps) {
  const {
    autosave, collaborationPaths, dispatch, editorRef, ensureListing, listings, listingsRef, offlineRef, openRun, readNote, readNotesAction, refresh,
    reportRefreshFailure, setNavigations, setNotice, setOpening, setSelectedPath, setUnreadable, setNotFound,
    settleOpening, workspaceId, workspaceGenerationRef, pendingMoveTo, pendingCreateTo, renamingRef, unsentCreates,
    saveLedger,
  } = deps;

  // A read that left before this device's own save landed shows that save (`saveLedger.ts`, bug 1).
  const ledgerReads = useRef<LedgerReads<NoteRead> | null>(null);
  ledgerReads.current ??= createLedgerReads<NoteRead>(saveLedger);
  const timedRead = (path: string): Promise<NoteRead> =>
    ledgerReads.current!.read(() => readNote({ workspaceId: workspaceId!, path }));

  const leaveBlankNew = (next: string | null): void =>
    leaveBlankNewNote(editorRef.current, next, unsentCreates.current, offlineRef.current);

  /*
    Reads asked for before the press (`notePrefetch.ts`), keyed by context and
    the path the bucket knows the note by.
  */
  const readAhead = useRef<NotePrefetch<NoteRead> | null>(null);
  /*
    A note opened by an address that outlived it (a reload on `?note=`) and
    found in the trash: shown there, read-only, with Restore, rather than as
    "That file does not exist". Set by `useTrashedNote`, which is declared after
    this part; it answers whether it showed the note.
  */
  const openMissing = useRef<((path: string, current: () => boolean) => Promise<boolean>) | null>(null);
  if (readAhead.current === null) readAhead.current = createNotePrefetch<NoteRead>();
  const earlyKey = (path: string) => `${workspaceId ?? ""}\n${path}`;

  /*
    A note that is in storage and can't be opened (`../unreadable.ts`) closes
    the editor like any refusal, so nothing can be typed or saved over it, and
    is drawn as its own state with a Try again rather than as a notice line.
    A note that is not there (or not shared: the server answers both alike)
    is drawn as `NotFoundNote` the same way, never as "That file does not
    exist." in the band over a skeleton that looked like it was still loading.
  */
  const refuse = (error: unknown, path: string) => {
    dispatch({ type: "closed" });
    if (isUnreadable(error)) setUnreadable(path);
    else if (toFileError(error).code === "FILE_NOT_FOUND") setNotFound(path);
    else setNotice(toFileError(error).message);
  };
  /** Not found, and shown in the trash instead (`openMissing`): nothing left to refuse. */
  const shownTrashed = async (error: unknown, path: string, current: () => boolean): Promise<boolean> =>
    toFileError(error).code === "FILE_NOT_FOUND" && openMissing.current !== null && (await openMissing.current(path, current));

  /*
    The text the editor was holding at `from`, when it is still on `from` and
    holds something the bucket's copy at the new name does not — typing that
    went on while the rename was in flight. Read at the moment the answer
    lands rather than when the rename was asked for, so a word typed during
    the read itself is not the one dropped.
  */
  const carriedDraft = (from: string | undefined, note: OpenNote): RestoredDraft | undefined => {
    if (from === undefined || note.readOnly || note.encrypted === true) return undefined;
    // A shared document carries its own keystrokes across a rename; the room
    // at the new name is the authority there, not this draft.
    if (collaborationPaths.current.has(from)) return undefined;
    const shown = editorRef.current;
    if ((shown.path !== from && shown.path !== note.path) || shown.draft === note.text || shown.draft === shown.baseline) return undefined;
    return { text: shown.draft, status: "dirty" };
  };

  /**
   * Put a note in the editor, from the bucket if it can be reached and from the
   * device if it cannot — and put back whatever was waiting for it.
   *
   * Three things happen here that did not before, and each is a case that was
   * previously an empty screen:
   *
   *  - **Offline reads go straight to the cache.** Not as a fallback after a
   *    failure: `readNote` is a Convex action with no client-side timeout, so
   *    with no connection it never rejects and the editor would sit blank.
   *  - **A read lost to the *transport* falls back to the cache.** The signal
   *    can say online and be wrong — a captive portal, a dead uplink — and a
   *    copy is better than an empty screen, as long as it says it is a copy.
   *    **A read the server *refused* does not**, and the distinction is the
   *    whole of `isServerRefusal`: the first sentence of this list used to say
   *    "a failed read", the `catch` could not tell the two apart, and a
   *    removed membership or a revoked grant was therefore converted into a
   *    cache hit — the console rendering a note body to somebody the control
   *    plane had just refused, with an age stamp under it that made it read as
   *    considered. A local copy never overrules an answer.
   *  - **Waiting work is restored.** A queued write, or a draft typed and never
   *    saved. `restoreFor` decides which, and turns a draft whose base etag has
   *    moved on into a conflict rather than into an armed overwrite.
   */
  const openNote = useCallback(
    /**
     * `carriedFrom`: the path this note was open at a moment ago, when it is
     * the same note at a new name (`followRename`). Whatever the editor holds
     * for that path when the read lands is kept as the draft — it is what was
     * typed while the rename was on its way — rather than replaced by the
     * bucket's copy, which has not had it yet.
     */
    async (path: string, carriedFrom?: string): Promise<void> => {
      if (workspaceId === null) return;
      const offline = offlineRef.current;
      /*
        This open's own generation. A new open (this one) makes whatever this
        hook was waiting on before stale, and everything this call eventually
        does — every `dispatch`, every `setNotice` — is guarded by comparing
        `mine` back against `openRun.current` first. See `openRun`'s own
        comment for the three moments that move it out from under a call
        already in flight.
      */
      openRun.current += 1;
      const mine = openRun.current;
      setOpening(path);
      setUnreadable(null);
      setNotFound(null);
      try {
        /*
          A note created on this device and not yet sent has no copy anywhere
          but the queue — not in the bucket, not in the mirror — so it is opened
          from there, online or not. Asking the bucket for it would be a
          refusal about a file that does not exist yet, and the editor would
          close on the person's own new note.
        */
        const created = offline.pendingCreate(path);
        if (created !== undefined) {
          const folder = listingsRef.current[parentPath(path)];
          const visibility = folder?.folderDefault ?? "private";
          const unsent: OpenNote = {
            path,
            text: created.text,
            etag: "",
            visibility,
            inherited: visibility,
            exception: false,
            readOnly: false,
          };
          const restored = restoreFor({ note: unsent, pending: created, draft: null });
          if (openRun.current !== mine) return;
          dispatch({ type: "opened", note: unsent, restored, unsent: true });
          return;
        }
        /*
          And a note renamed on this device is still at its old name in the
          bucket until the rename is sent: it is read from there, and shown
          here. `relabel` puts the name the person gave it back on whatever the
          read returned.
        */
        const source = offline.serverPathOf(path);
        const relabel = (read: OpenNote): OpenNote => (read.path === path ? read : { ...read, path });
        let forwardedTo: string | null = null;
        let note: OpenNote | null = null;
        let fromCache = false;
        let notice: string | undefined;

        if (offline.reachability === "offline") {
          const cached = await offline.cachedNote(source);
          if (cached !== null) {
            note = relabel(cached.value);
            fromCache = true;
            notice = cachedNotice({ cachedAt: cached.cachedAt, now: Date.now() });
          }
        } else {
          /*
            A read already asked for when the pointer reached this note's row
            is this open's read, unless the editor is on this note already:
            then it may predate what is on screen, and is dropped.
          */
          const asked = readAhead.current?.take(earlyKey(source));
          const reusable = carriedFrom === undefined && editorRef.current.path !== path;
          const reading = (reusable ? asked : undefined) ?? timedRead(source);
          /*
            Online, the mirror answers first when the bucket is slow.

            A note that is on the device should open like a note in Apple
            Notes, not after a round trip to somebody's bucket on a train's
            wifi. So the read is given `INSTANT_OPEN_MS` — long enough that an
            ordinary connection answers inside it and nothing flickers — and
            past that the mirror's copy is put in the editor, marked
            `fromCache` (the save chip says "Cached copy" until the bucket
            answers), and the read carries on behind it.

            Three things keep that honest, each a rule this file already had:

             - **Not when there is work to restore.** A queued write or a draft
               is restored against the note it was typed on (`restoreFor`),
               once; showing a copy first would mean restoring twice against
               two versions. Those opens wait for the bucket, as they always
               did.
             - **A refusal still wins.** The copy was shown while there was no
               answer; when the answer is a refusal, the editor closes and says
               so — the same outcome `isServerRefusal` gives an open that never
               showed anything. A transport failure keeps the copy, as the
               fallback below always has.
             - **Typing is never replaced.** The bucket's version replaces the
               copy only while the editor is still clean on this note. If
               somebody started typing, their draft is based on the copy's
               version, a save is checked against it, and the mirror holds that
               version as the merge's ancestor (`mirrorHolds.ts`) — so a copy
               that turned out stale becomes an ordinary conflict with a real
               Merge, never an overwrite.
          */
          // In the apps the copy does not wait (owner, 2026-11-09); a read already answered still wins.
          const quick = await raceTimeout(reading, {
            ms: offline.deviceFirst === true ? 0 : INSTANT_OPEN_MS,
            schedule: (fn, ms) => setTimeout(fn, ms),
            cancel: (handle) => clearTimeout(handle),
          });
          let early: OpenNote | null = null;
          if (quick.kind === "timeout" && openRun.current === mine) {
            const copy = await offline.instantCopy(source);
            const waiting =
              carriedFrom !== undefined ||
              offline.pendingFor(path) !== undefined ||
              (await offline.savedDraft(path)) !== null;
            if (copy !== null && !waiting && openRun.current === mine) {
              early = relabel(copy.value);
              dispatch({ type: "opened", note: early, fromCache: true, checking: true });
              trackEvent("note_opened", { cached: true });
              settleOpening(path);
            }
          }
          try {
            const read = ledgerReads.current!.newest(reading, quick.kind === "value" ? quick.value : await reading);
            offline.rememberNote(read);
            // A link to a note's old name, forwarded by the move ledger: it opens at the new name (phone audit
            // N-H4). Relabelled, it sat under a gone path and fell back to a folder list. Not for an unsent rename.
            if (early === null && carriedFrom === undefined && source === path && read.path !== path && read.path !== "") {
              forwardedTo = read.path;
              note = read;
            } else note = relabel(read);
            if (early !== null) {
              if (openRun.current !== mine) return;
              const shown = editorRef.current;
              if (shown.path === path && shown.status === "clean") {
                dispatch({ type: "reloaded", note });
              } else dispatch({ type: "checked", path });
              return;
            }
          } catch (error) {
            if (early !== null) {
              if (openRun.current !== mine) return;
              // The copy stays, and from here it is plainly a copy: the bucket did not answer.
              dispatch({ type: "checked", path });
              // A read that could not finish keeps the copy the person may be typing in, and says so.
              if (!refusesOpen(error)) return void (isServerRefusal(error) && openRun.current === mine && setNotice(toFileError(error).message));
              if (!(await shownTrashed(error, path, () => openRun.current === mine)) && openRun.current === mine) refuse(error, path);
              return;
            }
            const cached = refusesOpen(error) ? null : await offline.cachedNote(source);
            if (cached === null) {
              // Superseded: do not put a *different* request's failure into
              // the notice line, and do not close whatever is open now on its
              // behalf — that state belongs to the open (or close) that came
              // after this one.
              if (openRun.current !== mine) return;
              if ((await shownTrashed(error, path, () => openRun.current === mine)) || openRun.current !== mine) return;
              refuse(error, path);
              return;
            }
            note = relabel(cached.value);
            fromCache = true;
            notice = cachedNotice({ cachedAt: cached.cachedAt, now: Date.now() });
          }
        }

        if (note === null) {
          if (openRun.current !== mine) return;
          dispatch({ type: "closed" });
          setNotice(NOT_CACHED);
          return;
        }

        /*
          An encrypted note can never legitimately carry a draft or a queued
          write — `useNoteEncryption.ts`'s own header states that editing an
          unlocked note has no autosave and no offline queue, on purpose, and
          `__tests__/encryptionDraftQueueGuard.test.ts` holds that on the
          source of every file that could reach one. So whatever is found
          here for an encrypted note's path *predates* it becoming encrypted:
          a lock made on this device with nothing yet discarding it (see
          `discardLocalCopies`, and `BrowsePane`'s own caller of it), a lock
          made on another device or tab that shares this one's local storage,
          or a queued write that raced the lock and can now only ever come
          back refused (`fileOps.ts`'s "a note this request cannot open is a
          note this request cannot write").

          None of that is restorable, and `restoreFor` has no way to know to
          refuse it: it compares text and etags, a stale plaintext draft never
          equals the ciphertext envelope now on the bucket, and the lock
          always moves the etag — so an unguarded call would restore that
          plaintext into the editor as an "unsaved changes" conflict, on a
          note the console is about to tell this same person is locked. So an
          encrypted note skips the call entirely rather than trusting it to
          decline, and — because a skipped restore does not imply an absent
          one — whatever local copy exists for it is discarded right here,
          the first time any device notices the note is encrypted, instead of
          being left to resurface the same way on every future open.
        */
        const restored = note.encrypted
          ? undefined
          : restoreFor({
              note,
              pending: offline.pendingFor(forwardedTo ?? path),
              draft: await offline.savedDraft(forwardedTo ?? path),
            });
        if (note.encrypted === true) {
          offline.dropQueued(path);
          offline.forgetDraft(path);
        }
        // The one that matters most: a superseded read must not put its note
        // in an editor that has moved on to another context, another note, or
        // no note at all — see the module comment at the top of this file.
        if (openRun.current !== mine) return;
        const carried = carriedDraft(carriedFrom, note);
        dispatch({ type: "opened", note, fromCache, notice, restored: restored ?? carried });
        // Not a navigation: the address is corrected in place (`noteAddress.ts`, a `replace`), so Back never returns to the dead name.
        if (forwardedTo !== null) setSelectedPath(forwardedTo);
        trackEvent("note_opened", { cached: fromCache });
        if (restored === undefined && carried !== undefined) autosave.edited(path);
      } finally {
        /*
          Every exit, including the early returns above that end in `closed`
          plus a notice. A read that failed is not still opening, and leaving
          the flag set would hold the region blank under the failure's own
          message.

          Guarded the same way: a superseded call's `opening` was already
          moved on by whatever superseded it (a new open sets its own path, a
          context switch or a `deselect` sets it to `null`), and clearing it
          here — even through the path comparison inside `settleOpening` —
          could still race a same-path reopen and clear a flag belonging to
          the call that came after it.
        */
        if (openRun.current === mine) settleOpening(path);
      }
    },
    [readNote, settleOpening, workspaceId],
  );

  /**
   * Start reading a note somebody is about to open — see `notePrefetch.ts`.
   * Only where `openNote` would ask the bucket anyway: online, a note that
   * exists there, and not the one the editor is holding.
   */
  /** The path the bucket knows `path` by, when reading it ahead is worth asking for; otherwise `null`. */
  const readAheadSource = (path: string): string | null => {
    if (workspaceId === null || !opensAsDocument(path)) return null;
    if (pendingMoveTo(path) !== undefined || pendingCreateTo(path) !== undefined) return null;
    const offline = offlineRef.current;
    if (offline.reachability === "offline" || offline.pendingCreate(path) !== undefined) return null;
    if (editorRef.current.path === path) return null;
    return offline.serverPathOf(path);
  };
  const prefetch = useCallback(
    (path: string): void => {
      const source = readAheadSource(path);
      if (source !== null) readAhead.current?.prefetch(earlyKey(source), () => timedRead(source));
    },
    [readNote, workspaceId],
  );

  /**
   * Read the first notes a list shows, in one batch (`notePrefetch.ts`): on a
   * phone there is no pointer to read ahead from, so a tap waited a whole read.
   */
  const prefetchShown = useCallback(
    (paths: readonly string[]): void => {
      if (workspaceId === null) return;
      const sources = [...new Set(paths.slice(0, PREFETCH_SHOWN_LIMIT).flatMap((path) => readAheadSource(path) ?? []))]
        .filter((source) => readAhead.current?.wants(earlyKey(source)) === true);
      if (sources.length === 0) return;
      const reads = splitBatch(sources, async (asked) => {
        const answer = await readNotesAction({ workspaceId, paths: [...asked] });
        const read = new Map<string, NoteRead>();
        for (const result of answer.results as readonly { path: string; outcome: string; note?: unknown }[]) {
          if (result.outcome === "read" && result.note !== undefined) read.set(result.path, result.note as NoteRead);
        }
        return read;
      });
      for (const source of sources) {
        readAhead.current?.prefetch(earlyKey(source), () => ledgerReads.current!.read(() => reads.get(source)!), PREFETCH_SHOWN_FRESH_MS);
      }
    },
    [readNotesAction, workspaceId],
  );

  const select = useCallback(
    /**
     * `written`: the note as a write that has just created it left it. A note
     * this console made a moment ago is opened from that answer rather than
     * read back — the read was a whole extra round trip on every quick note,
     * for a text and an etag the write had already returned.
     */
    (path: string, written?: OpenNote): boolean => {
      /*
        Write what is pending before anything moves.

        This is what makes the relaxed `guardLeaving` honest: a draft that was
        waiting on the idle timer is handed to the bucket on the way out rather
        than being left to a timer that will refuse to fire under the next note.
        It is the same conditional write Save makes, against the etag this draft
        was typed on, and it is issued while the editor still holds the note it
        belongs to.

        Before the guard, deliberately. The guard reads `editorRef`, which is
        assigned during render and so still says `dirty` here — the flush cannot
        change the answer it gives about this navigation, and evaluating the
        guard first would only make the ordering look load-bearing when it is
        not.
      */
      /*
        The new note on screen, asked for again — its row tapped, or the
        address catching up with it. It is in no bucket yet, so a read of it
        would be a refusal about the person's own note (`unsentNotes.ts`).
      */
      if (written === undefined && editorRef.current.path === path && unsentCreates.current.has(path)) {
        setSelectedPath(path);
        return true;
      }
      const pending = pendingMoveTo(path) ?? pendingCreateTo(path);
      if (pending !== undefined) {
        // A destination row is a promise, not a readable storage path yet.
        if ("from" in pending && editorRef.current.path === pending.from) return true;
        autosave.flush();
        const guard = guardLeaving(editorRef.current);
        if (!guard.allowed) {
          setNotice(guard.prompt ?? null);
          return false;
        }
        leaveBlankNew(path);
        const epoch = workspaceGenerationRef.current.epoch;
        const mine = ++openRun.current;
        setSelectedPath(path);
        setNavigations((count) => count + 1);
        setOpening(path);
        setNotice(null);
        setUnreadable(null);
        setNotFound(null);
        void pending.done.then((committed) => {
          if (workspaceGenerationRef.current.epoch !== epoch || openRun.current !== mine) return;
          const resolved = committed || !("from" in pending) ? path : rekeyPath(path, pending.to, pending.from)!;
          if (!committed && !("from" in pending)) {
            setSelectedPath(null);
            setOpening(null);
            return;
          }
          // Reuse ordinary folder/note navigation after the promise settles.
          // A renamed folder has a listing, not a readable note body.
          select(resolved);
        });
        return true;
      }
      autosave.flush();
      const guard = guardLeaving(editorRef.current);
      if (!guard.allowed) {
        setNotice(guard.prompt ?? null);
        return false;
      }
      leaveBlankNew(path);
      setSelectedPath(path);
      // Past the guard, so a refused navigation is not one. See `navigations`.
      setNavigations((count) => count + 1);
      setNotice(null);
      setUnreadable(null);
      setNotFound(null);

      /**
       * A folder has no body. Reading one comes back `FILE_NOT_FOUND`, and the
       * console then tells somebody their own folder does not exist.
       *
       * **`findEntry` is not enough to decide this, and that is the bug this
       * comment used to describe and not prevent.** It looks a path up in its
       * *parent's* listing, so on a cold load — following a team link straight
       * to `/console/@seyi?note=1-projects/pilot`, where nothing has been
       * expanded yet — the parent is absent, the entry is unknown, and the
       * folder falls through to `readNote`. The screenshot of that says "That
       * file does not exist" over an empty page.
       *
       * So the entry decides when it is known, and the path's own shape decides
       * when it is not: a note (`.md`) or a sheet (`.csv`) opens as a document
       * (`opensAsDocument`, which asks `fileKinds.cjs`), anything else is a
       * folder. Treating an unknown `.md` or `.csv` as a document is the right
       * failure anyway: that is a real read whose refusal is honest. It asked
       * `.md` alone once, and a link to a sheet opened an empty editor.
       */
      if (written !== undefined && written.path === path) {
        // Anything still being read is for a note nobody is going to now.
        openRun.current += 1;
        setOpening(null);
        /*
          `etag: ""` is a new note in no bucket yet (`unsentNotes.ts`): opened
          with no version, so its first save is the create, and not kept on
          the device as if the bucket had it.
        */
        if (written.etag === "") {
          dispatch({ type: "opened", note: written, unsent: true });
          return true;
        }
        offlineRef.current.rememberNote(written);
        dispatch({ type: "opened", note: written });
        return true;
      }

      /*
        A chat's history file has no body to edit: it opens as the chat's
        history (`tex/history/HistoryFileView`), read from the gateway's Tex
        page routes. Nothing is read here, so no JSON lands in the editor and
        no refusal of a non-note is shown over it.
      */
      if (isHistoryView(path)) {
        openRun.current += 1;
        setOpening(null);
        dispatch({ type: "closed" });
        return true;
      }

      const known = findEntry(listings, path);
      const isFolder = known === null ? !opensAsDocument(path) : known.kind === "folder";
      if (isFolder) {
        /*
          A note still being read is a note nobody is going to now, and its
          answer must not open it over this folder — the same generation
          `deselect` bumps, for the same reason.
        */
        openRun.current += 1;
        const mine = openRun.current;
        // Its own listing, so the folder view has contents to draw rather than
        // an empty screen. `refresh` is a no-op for a folder already loaded.
        if (listings[path] === undefined) {
          /*
            A folder reached by a link has no listing yet either, and the gap
            before one arrives is the same blank the note path has — so it is
            reported the same way. A folder already loaded is not opening: the
            view has everything it needs this frame.

            The editor is closed when the listing lands rather than now: until
            then the region keeps drawing the note that is open
            (`useShownEntry`), and closing it first would draw that note empty.
          */
          setOpening(path);
          void refresh([path])
            .catch(reportRefreshFailure)
            .finally(() => {
              if (openRun.current === mine) dispatch({ type: "closed" });
              settleOpening(path);
            });
        } else {
          // Nothing is on its way, including whatever was before this.
          setOpening(null);
          dispatch({ type: "closed" });
          // Drawn already, but perhaps only from the device's copy: ask the
          // server behind it, without holding the view (`liveListing.ts`).
          ensureListing(path);
        }
        return true;
      }
      if (workspaceId === null) return true;
      void openNote(path);
      // The selection moved; whether the *read* lands is a separate question
      // this answer is not about. A caller only needs to know the guard let go.
      return true;
    },
    [autosave, ensureListing, listings, openNote, refresh, reportRefreshFailure, settleOpening, workspaceId],
  );

  /**
   * Close what is open. The inverse of `select`, and see `browser.ts` for why
   * its absence was a shipped defect rather than a gap in the interface.
   *
   * The same three moves `select` makes on the way out of a note — flush the
   * autosave, ask the guard, clear the notice — and then `null` instead of a
   * path. `closed` empties the editor; `setOpening(null)` because a read that
   * was still in flight is a read for a note nobody is looking at any more, and
   * leaving the flag set would hold the region blank over an empty selection.
   *
   * The read itself is not cancelled — nothing here can cancel a Convex action
   * — and it does not need to be: bumping `openRun` is what stops it mattering.
   * `openNote` compares its own generation against `openRun.current` before
   * every `dispatch`, so a read still in flight when this runs finds itself
   * superseded and drops its answer rather than springing the editor back open
   * with a note nobody is looking at any more. What must not happen either is
   * the *selection* coming back, and it cannot: `selectedPath` is only ever
   * written by `select` and `deselect`.
   */
  const deselect = useCallback((): boolean => {
    autosave.flush();
    const guard = guardLeaving(editorRef.current);
    if (!guard.allowed) {
      setNotice(guard.prompt ?? null);
      return false;
    }
    leaveBlankNew(null);
    // See `openRun`: a read still in flight for the note being closed must not
    // be able to dispatch `opened` back into an editor this call just closed.
    openRun.current += 1;
    setSelectedPath(null);
    setOpening(null);
    setNotice(null);
    setUnreadable(null);
    setNotFound(null);
    dispatch({ type: "closed" });
    return true;
  }, [autosave]);

  /**
   * The open note, renamed: the editor goes on to its new name with what it is
   * holding. Not `select`, which is a navigation — it flushes the autosave to
   * the path the editor is on, which is the name the file just left, and opens
   * the bucket's copy over whatever was typed while the rename was in flight.
   * That was the rename "bugging out": the words typed after a title came back
   * as a second note at the old name, and vanished from the one on screen.
   */
  const followRename = useCallback(
    (from: string, to: string, prepare?: () => Promise<void>, onLeave?: (path: string, text: string) => Promise<void>): void => {
      if (workspaceId === null || editorRef.current.path !== from) return;
      const epoch = workspaceGenerationRef.current.epoch;
      const mine = ++openRun.current;
      const shown = editorRef.current;
      // Identity follows the committed move immediately. Keep its content
      // until the canonical destination read can carry/rebase the draft.
      editorRef.current = { ...shown, path: to };
      dispatch({ type: "renamed", from, to });
      setSelectedPath(to);
      const hold = { path: to, held: shown.draft !== shown.baseline ? shown.draft : null };
      renamingRef.current = hold;
      void (async () => {
        try {
          if (prepare !== undefined) await raceTimeout(prepare(), {
            ms: 10_000,
            schedule: (fn, ms) => setTimeout(fn, ms),
            cancel: (handle) => clearTimeout(handle),
          });
          if (workspaceGenerationRef.current.epoch !== epoch || openRun.current !== mine) return;
          const reading = openNote(to, from);
          const readRun = openRun.current;
          const reread = await raceTimeout(reading, {
            ms: 10_000,
            schedule: (fn, ms) => setTimeout(fn, ms),
            cancel: (handle) => clearTimeout(handle),
          });
          if (reread.kind === "timeout" && workspaceGenerationRef.current.epoch === epoch && openRun.current === readRun) {
            // The move is committed; a lost confirmation read must not hold
            // all future typing or overwrite it if the old read answers later.
            openRun.current += 1;
            settleOpening(to);
          }
        } finally {
          if (workspaceGenerationRef.current.epoch === epoch) {
            if (renamingRef.current === hold) renamingRef.current = null;
            if (editorRef.current.path === to && editorRef.current.status === "dirty") autosave.edited(to);
            else if (editorRef.current.path !== to && hold.held !== null) void onLeave?.(to, hold.held);
          }
        }
      })();
    },
    [openNote, workspaceId, workspaceGenerationRef, autosave],
  );

  return { openNote, prefetch, prefetchShown, select, deselect, followRename, openMissing };
}

export type OpenNoteValues = ReturnType<typeof useOpenNote>;
