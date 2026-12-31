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
import type { Draft } from "../../../offline/cache";
import { NOT_CACHED, cachedNotice } from "../../../offline/copy";
import { findEntry } from "../tree";
import type { OpenNote } from "../types";
import { carriedDraft } from "./carriedDraft";
import { openKept } from "./openKept";
import type { FileBrowserOptions } from "./types";
import { areOfAnother, withKeptWords } from "./keptWords";
import { INSTANT_OPEN_MS } from "./timing";
import { useFollowRename } from "./useFollowRename";
import { useReadAhead, type NoteRead } from "./useReadAhead";
import { noteReaderHandoff } from "../noteReaderHandoff";
import { retryUnfinishedRead } from "./retryRead";
import { createLedgerReads, type LedgerReads } from "./saveLedger";
import { leaveBlankNewNote } from "./unsentNotes";
import type { BrowserStateValues } from "./useBrowserState";
import type { FileActionsValues } from "./useFileActions";
import type { ListingsValues } from "./useListings";
import type { OfflineQueueValues } from "./useOfflineQueue";

type OpenNoteDeps =
  & { options: Pick<FileBrowserOptions, "canEdit"> }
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
    | "selectedPathRef"
    | "setNavigations"
    | "setNotice"
    | "setOpening"
    | "setSelectedPath"
    | "setUnreadable"
    | "setDidntOpen"
    | "setNotFound"
    | "settleOpening"
    | "unsentCreates"
  >
  & Pick<OfflineQueueValues, "kept" | "listings" | "listingsRef" | "offlineRef">
  & Pick<ListingsValues, "ensureListing" | "refresh" | "reportRefreshFailure">;


/** The server never got to the read, every try spent: not a refusal, so asking again is worth offering. */
const neverAnswered = (error: unknown): boolean => isServerRefusal(error) && !refusesOpen(error);

export function useOpenNote(deps: OpenNoteDeps) {
  const {
    autosave, collaborationPaths, dispatch, editorRef, ensureListing, kept, listings, listingsRef, offlineRef, openRun, readNote, readNotesAction, refresh,
    reportRefreshFailure, setNavigations, setNotice, setOpening, setSelectedPath, setUnreadable, setDidntOpen, setNotFound,
    settleOpening, workspaceId, workspaceGenerationRef, pendingMoveTo, pendingCreateTo, selectedPathRef, unsentCreates,
    saveLedger, options,
  } = deps;
  /** Words shown in a note that were found under the name it was opened by, until `useUnsavedWords` makes them its own. */
  const openedWith = useRef<{ path: string; to: string; draft: Draft | null } | null>(null);
  /** Words the sync record holds for a note this person may write: shown at once, over a copy or a late read (SUPA-368). */
  const canEditRef = useRef(options.canEdit);
  canEditRef.current = options.canEdit;
  const keptTyping = async (path: string) => (canEditRef.current ? offlineRef.current.keptTyping(path) : null);
  const onDevice = { canEditRef, offlineRef, unsentCreates, listingsRef, dispatch, workspaceId };

  // A read that left before this device's own save landed shows that save (`saveLedger.ts`, bug 1).
  const ledgerReads = useRef<LedgerReads<NoteRead> | null>(null);
  ledgerReads.current ??= createLedgerReads<NoteRead>(saveLedger);
  const timedRead = (path: string): Promise<NoteRead> =>
    ledgerReads.current!.read(() => readNote({ workspaceId: workspaceId!, path }));

  const leaveBlankNew = (next: string | null): void =>
    leaveBlankNewNote(editorRef.current, next, unsentCreates.current, offlineRef.current);

  /*
    A note opened by an address that outlived it (a reload on `?note=`) and
    found in the trash: shown there, read-only, with Restore, rather than as
    "That file does not exist". Set by `useTrashedNote`, which is declared after
    this part; it answers whether it showed the note.
  */
  const openMissing = useRef<((path: string, current: () => boolean) => Promise<boolean>) | null>(null);
  // Reads asked for before the press: a pointer on a row, or a list on screen (`useReadAhead.ts`).
  const { readAhead, earlyKey, prefetch, prefetchShown } = useReadAhead({
    workspaceId, readNotesAction, ledgerReads, timedRead, pendingMoveTo, pendingCreateTo, offlineRef, editorRef,
  });

  /*
    A note that is in storage and can't be opened (`../unreadable.ts`) closes
    the editor like any refusal, so nothing can be typed or saved over it, and
    is drawn as its own state with a Try again rather than as a notice line.
    A note that is not there (or not shared: the server answers both alike)
    is drawn as `NotFoundNote` the same way, never as "That file does not
    exist." in the band over a skeleton that looked like it was still loading.
  */
  const refuse = (error: unknown, path: string) => {
    noteReaderHandoff().dismiss();
    // A browser copy never outlives a refusal: access gone or note gone, and the saved words go with it.
    if (offlineRef.current.browserCopy === true) offlineRef.current.forgetNote(offlineRef.current.serverPathOf(path));
    dispatch({ type: "closed" });
    if (isUnreadable(error)) setUnreadable(path);
    else if (toFileError(error).code === "FILE_NOT_FOUND") setNotFound(path);
    // Said by the page itself (`DidntOpenNote`), which the open puts up as it ends.
    else if (!neverAnswered(error)) setNotice(toFileError(error).message);
  };
  /** Not found, and shown in the trash instead (`openMissing`): nothing left to refuse. */
  const shownTrashed = async (error: unknown, path: string, current: () => boolean): Promise<boolean> =>
    toFileError(error).code === "FILE_NOT_FOUND" && openMissing.current !== null && (await openMissing.current(path, current));

  /** The note last asked for, while the editor may still hold the one before it. See `followRename`. */
  const headedTo = useRef<string | null>(null);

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
      /*
        A kept new-note draft that the boot reconcile moved to a free name: opening the old name follows
        the words. Otherwise a reload of a Conflict window showed the note that took the name as "Saved"
        while the person's own words sat under another name.
      */
      const keptAt = carriedFrom === undefined ? kept.takeMoved(path) : null;
      if (keptAt !== null && keptAt !== path) {
        path = keptAt;
        selectedPathRef.current = path;
        setSelectedPath(path);
      }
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
      let unanswered = false;
      headedTo.current = path;
      setOpening(path);
      setUnreadable(null);
      setDidntOpen((shut) => (shut === path ? shut : null));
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
        // Left and come back to before its first save landed: the words show without asking storage.
        if (unsentCreates.current.has(path) && (await openKept(onDevice, path, () => openRun.current === mine))) return;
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
          // The note reader's read of this very note, taken before the app booted (`../noteReaderHandoff.ts`):
          // the first open's only, and not where a queued write or a draft is restored against what it reads.
          const handed = reusable ? noteReaderHandoff().takeRead({ workspaceId, path: source }) : null;
          const handedUsable = handed !== null && offline.pendingFor(path) === undefined && (await offline.savedDraft(path)) === null;
          // The try whose answer is used: `newest` judges it by when that one left.
          let attempt = (handedUsable ? ledgerReads.current!.read(() => Promise.resolve(handed as NoteRead)) : undefined) ??
            (reusable ? asked : undefined) ?? timedRead(source);
          // Asked again while the server is too busy to finish it (`retryRead.ts`); the page shows it is loading.
          const reading = retryUnfinishedRead({
            first: attempt,
            again: () => (attempt = timedRead(source)),
            current: () => openRun.current === mine,
          });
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
            ms: offline.deviceFirst === true || offline.browserCopy === true ? 0 : INSTANT_OPEN_MS,
            schedule: (fn, ms) => setTimeout(fn, ms),
            cancel: (handle) => clearTimeout(handle),
          });
          let early: OpenNote | null = null;
          let earlyText = "";
          if (quick.kind === "timeout" && openRun.current === mine) {
            const copy = await offline.instantCopy(source);
            const waiting =
              carriedFrom !== undefined ||
              offline.pendingFor(path) !== undefined ||
              (await offline.savedDraft(path)) !== null;
            const words = await keptTyping(path);
            // A copy of one note and kept words of another: only the server can say which is there now, so it is waited for.
            if (copy !== null && !waiting && openRun.current === mine && !areOfAnother(copy.value, words)) {
              const shown = withKeptWords(relabel(copy.value), words);
              earlyText = shown.restored?.text ?? shown.note.text;
              early = shown.note;
              dispatch({ type: "opened", ...shown, fromCache: true, checking: true });
              trackEvent("note_opened", { cached: true });
              settleOpening(path);
            }
          }
          try {
            const answered = quick.kind === "value" ? quick.value : await reading;
            const read = ledgerReads.current!.newest(attempt, answered);
            offline.rememberNote(read);
            // A link to a note's old name, forwarded by the move ledger: it opens at the new name (phone audit
            // N-H4). Relabelled, it sat under a gone path and fell back to a folder list. Not for an unsent rename.
            if (early === null && carriedFrom === undefined && source === path && read.path !== path && read.path !== "") {
              forwardedTo = read.path;
              note = read;
            } else note = relabel(read);
            if (early !== null) {
              if (openRun.current !== mine) return;
              const words = await keptTyping(path);
              if (openRun.current !== mine) return;
              const kept = withKeptWords(note, words);
              const shown = editorRef.current;
              // Another note has the path now. The earlier one's words go aside with it, unless typing goes on in them.
              if (note.encrypted !== true && shown.path === path && areOfAnother(note, words) && (shown.heldCopy === true || shown.draft === earlyText)) {
                dispatch({ type: "reloaded", note });
                await offline.noteAnswered(path, note);
                return;
              }
              // Typing over the copy keeps it. A held copy takes none, so the current version goes in under the words it shows.
              if (shown.path === path && (shown.status === "clean" || shown.heldCopy === true || (shown.keptInSync === true && note.encrypted === true))) {
                dispatch({ type: "arrived", note: kept.note });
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
              if (toFileError(error).code === "FILE_NOT_FOUND" && (await openKept(onDevice, path, () => openRun.current === mine))) return;
              if (openRun.current !== mine) return;
              unanswered = neverAnswered(error);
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
          if (await openKept(onDevice, path, () => openRun.current === mine)) return;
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
        const pending = offline.pendingFor(forwardedTo ?? path);
        const draft = note.encrypted ? null : await offline.draftFor(forwardedTo ?? path, note);
        // Moved by somebody else, its words can still be under the name they were typed under (`useUnsavedWords.ts`).
        const left = note.encrypted || forwardedTo === null || draft !== null ? null : await offline.draftFor(path, note);
        const restored = note.encrypted ? undefined : restoreFor({ note, pending, draft: draft ?? left });
        if (note.encrypted === true) {
          offline.dropQueued(path);
          offline.forgetDraft(path);
        }
        // The one that matters most: a superseded read must not put its note
        // in an editor that has moved on to another context, another note, or
        // no note at all — see the module comment at the top of this file.
        if (openRun.current !== mine) return;
        if (!fromCache && note.encrypted !== true) await offline.noteAnswered(forwardedTo ?? path, note);
        const kept = withKeptWords(note, restored === undefined ? await keptTyping(forwardedTo ?? path) : null);
        if (openRun.current !== mine) return;
        const carried = carriedDraft(carriedFrom, note, editorRef.current, collaborationPaths.current);
        // Words another note left waiting under a name are not put over the typing this one was given it with.
        const shown = pending === undefined && draft?.unsent === true ? carried ?? restored : restored ?? carried;
        dispatch({ type: "opened", note: kept.note, fromCache, notice, restored: shown ?? kept.restored });
        openedWith.current = forwardedTo === null || draft !== null || pending !== undefined || (left !== null && shown !== restored) ? null : { path, to: forwardedTo, draft: left };
        // Not a navigation: the address is corrected in place (`noteAddress.ts`, a `replace`), so Back never returns to the dead name.
        if (forwardedTo !== null) setSelectedPath(forwardedTo);
        trackEvent("note_opened", { cached: fromCache });
        if (carried !== undefined && shown === carried) autosave.edited(path);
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
        if (openRun.current === mine) {
          settleOpening(path);
          setDidntOpen(unanswered ? path : null);
        }
      }
    },
    [kept, readNote, settleOpening, workspaceId],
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
        headedTo.current = path;
        selectedPathRef.current = path;
        setSelectedPath(path);
        setNavigations((count) => count + 1);
        setOpening(path);
        setNotice(null);
        setUnreadable(null);
        setDidntOpen((shut) => (shut === path ? shut : null));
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
      selectedPathRef.current = path;
      setSelectedPath(path);
      // Past the guard, so a refused navigation is not one. See `navigations`.
      setNavigations((count) => count + 1);
      setNotice(null);
      setUnreadable(null);
      setDidntOpen((shut) => (shut === path ? shut : null));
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
        // Before it opens: words kept for an earlier note of this name are not this one's.
        void offlineRef.current.noteAnswered(path, written);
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
    selectedPathRef.current = null;
    setSelectedPath(null);
    setOpening(null);
    setNotice(null);
    setUnreadable(null);
    setDidntOpen(null);
    setNotFound(null);
    dispatch({ type: "closed" });
    return true;
  }, [autosave]);

  const followRename = useFollowRename({ ...deps, openNote, headedTo });

  return { openNote, openedWith, prefetch, prefetchShown, select, deselect, followRename, openMissing };
}

export type OpenNoteValues = ReturnType<typeof useOpenNote>;
