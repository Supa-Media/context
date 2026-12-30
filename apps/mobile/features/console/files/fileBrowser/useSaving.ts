import { trackEvent } from "../../../observability/client";
/**
 * Saving the open note: the conditional write, the Save button, and autosave.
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
import { useCallback, useEffect, useRef } from "react";
import { isDrawingPath, mergeDrawings } from "@context/drawings";
import { toFileError } from "../browser";
import type { ConflictCheck, FileError } from "../types";
import { SAVE_TIMEOUT_MS, autosaves } from "../editor";
import { isMarkdown, parentPath } from "../paths";
import { isUntitled } from "../untitled";
import { draftIsKept } from "./copy";
import { isBlankNewNote } from "./unsentNotes";
import { storeUnderFreeName } from "./keptNew";
import type { BrowserStateValues } from "./useBrowserState";
import type { FileActionsValues } from "./useFileActions";
import type { ListingsValues } from "./useListings";
import type { NoteReadsValues } from "./useNoteReads";
import type { OfflineQueueValues } from "./useOfflineQueue";
import type { TrashedNoteValues } from "./useTrashedNote";

type SavingDeps =
  & Pick<FileActionsValues, "workspaceId" | "writeNote">
  & Pick<
    BrowserStateValues,
    | "autosave"
    | "autosaveNowRef"
    | "collaborationPaths"
    | "dispatch"
    | "editor"
    | "editorRef"
    | "openRun"
    | "renamingRef"
    | "saveLedger"
    | "saveRuns"
    | "saveTimers"
    | "setNotice"
    | "setSelectedPath"
    | "unsentCreates"
  >
  & Pick<OfflineQueueValues, "announceSaved" | "offlineRef" | "readShared">
  & Pick<ListingsValues, "refresh" | "reportRefreshFailure">
  & Pick<NoteReadsValues, "readRaw">
  & Pick<TrashedNoteValues, "trashedRef">;

/** Refused saves of one drawing merged in a row before the person is asked. */
const MAX_DRAWING_MERGES = 5;
/** Delays for retrying a new note's first save after a transient failure. */
export const FIRST_SAVE_RETRY_MS: readonly number[] = [1_000, 3_000, 8_000, 20_000];
const RETRYABLE_FIRST_SAVE_CODES = new Set(["UNKNOWN", "STORAGE_FAILED"]);

export function useSaving(deps: SavingDeps) {
  const {
    announceSaved, autosave, autosaveNowRef, collaborationPaths, dispatch, editor, editorRef, offlineRef, openRun, saveLedger,
    refresh, renamingRef, reportRefreshFailure, saveRuns, saveTimers, setNotice, workspaceId, writeNote, trashedRef,
    setSelectedPath, unsentCreates, readRaw, readShared,
  } = deps;
  // For the one retry below that saves again under another name.
  const performSaveRef = useRef<(path: string, text: string, expectedEtag: string | null, session?: number) => void>(() => {});
  /*
    Refused drawing saves merged in a row, per note. Two people drawing race
    to the bucket and each refusal is merged and written again; a run that
    keeps losing past this many is handed to the person as the conflict it is
    rather than retried for ever. Cleared by any save that lands.
  */
  const drawingMerges = useRef(new Map<string, number>());
  const firstSaveTries = useRef(new WeakMap<object, number>());
  const savingIn = useRef(workspaceId);
  savingIn.current = workspaceId;
  /*
    ONE WRITE PER NOTE AT A TIME.

    A save in flight was made against the etag the editor held when it left,
    and that etag is still the editor's until the answer comes back. A second
    save sent meanwhile (the autosave of the next keystroke, a Save press,
    leaving the note) carried that same etag, so whichever of the two landed
    second was refused as "changed in your bucket" by the first: the person's
    own earlier save, offered back to them as somebody else's version. A
    sheet hit it on almost every quick edit (Dev, 2026-11-24): a new row and
    a typed cell are two commits a second apart.

    So a save asked for while one is out for the same note is held here, as
    the newest text asked for, and sent when the one in flight lands, against
    the etag it landed with. A refusal or a timeout drops it: the editor is
    then waiting on the person, and the draft is still on the device.

    Each held save keeps the open it was typed in (`session`, below), so its
    answer is judged against the editor that asked for it.
  */
  const inFlight = useRef(new Set<string>());
  const owed = useRef(new Map<string, { text: string; session: number }>());

  /**
   * What a landed save does to the editor and to the device copy.
   *
   * `session` is the open (`openRun`) the saved text was typed in. While the
   * editor is still that open, the answer is the ordinary `saveSucceeded`. A
   * note reopened while its save was out is a different open: its read may
   * have left before the save landed and shown the version the save replaced
   * (Jhon's audit, 2026-11-30, bug 1). Marking that read's text "dirty on top
   * of the new version" armed the next autosave to write it back over the
   * person's own edit, with no conflict shown. So a reopened editor is told
   * the truth instead: untouched, it is moved onto the saved text; typed in,
   * it is a conflict between what it shows and what was saved, which writes
   * nothing until the person picks.
   *
   * The device copy follows the same answer (bug 2): it goes only when the
   * editor holds nothing newer than what was written.
   *
   * `late`: a save we had stopped waiting for (bug 3). It moves the editor
   * only while the editor is still on the version it was sent against and no
   * retry is out; a retry's own refusal is answered from the ledger instead.
   */
  const afterLanding = (
    landing: { path: string; text: string; expectedEtag: string | null; session: number; late: boolean },
    result: { etag: string; conflictCheck: ConflictCheck },
  ) => {
    const { path, text, expectedEtag, session, late } = landing;
    const shown = editorRef.current;
    const offline = offlineRef.current;
    const keep = (newer: string | undefined, base: string) => {
      // Newer text held to go next is still a draft until it lands.
      if (owed.current.has(path)) return;
      offline.settleDraft({ path, written: text, base, ...(newer === undefined ? {} : { newer }) });
    };
    // Not on screen: a retry still out for it carries the newest text, and its own answer settles the copy.
    if (shown.path !== path) return inFlight.current.has(path) ? undefined : keep(undefined, result.etag);
    const succeeded = () => {
      keep(shown.draft, result.etag);
      dispatch({ type: "saveSucceeded", etag: result.etag, conflictCheck: result.conflictCheck, text });
    };
    const reopened = openRun.current !== session && shown.draft !== text;
    // Back on a new note before its first save landed: it is the same note, and what was typed since goes next (SUPA-391).
    if (reopened && expectedEtag === null && shown.etag === null && !late) return succeeded();
    if (late && (inFlight.current.has(path) || shown.etag !== expectedEtag || shown.status === "conflict")) {
      return keep(shown.draft, reopened ? shown.etag ?? result.etag : result.etag);
    }
    if (!reopened) return succeeded();
    // Reopened, and the read already saw this version, or a decision is open.
    if (shown.etag === result.etag || shown.status === "conflict") return keep(shown.draft, shown.etag ?? result.etag);
    // A newer save from the old open is on its way; its answer decides.
    if (owed.current.has(path)) return;
    if (shown.draft === shown.baseline) {
      keep(undefined, result.etag);
      dispatch({
        type: "reloaded",
        note: {
          path,
          text,
          etag: result.etag,
          readOnly: shown.readOnly,
          ...(shown.encrypted ? { encrypted: true } : {}),
          visibility: shown.visibility,
          inherited: shown.inherited,
          exception: shown.exception,
        },
      });
      return;
    }
    keep(shown.draft, shown.etag ?? result.etag);
    dispatch({
      type: "saveFailed",
      error: {
        code: "CONFLICT",
        message:
          "Your earlier save of this note landed after you reopened it. Nothing has been overwritten — load the saved version, or keep what is here.",
        currentEtag: result.etag,
      },
    });
  };

  /**
   * A new note's first save landed: read it back, so its window joins live
   * sync now rather than at its second save. Until it does, somebody else who
   * opens the note is on live sync and never sees what is typed here (SUPA-383).
   *
   * Only while nothing here is unsaved, being saved or being renamed. The
   * next save answers with the shared version itself, and a rename that lands
   * reads the note again, so either one ends the wait.
   */
  const firstSaved = useRef<{ path: string; etag: string } | null>(null);
  const joinLiveSync = (path: string, etag: string) => {
    if (isMarkdown(path) && !isDrawingPath(path) && !etag.startsWith("c2.")) firstSaved.current = { path, etag };
  };
  // From an effect, so the editor holds the version the save made before the read is judged against it.
  useEffect(() => {
    const saved = firstSaved.current;
    if (saved === null || editor.path !== saved.path || editor.etag !== saved.etag) return;
    firstSaved.current = null;
    readShared({
      ...saved,
      quiet: () => {
        const shown = editorRef.current;
        return (
          shown.status === "saved" && shown.draft === shown.baseline &&
          !inFlight.current.has(saved.path) && renamingRef.current?.path !== saved.path &&
          trashedRef.current?.path !== saved.path
        );
      },
    });
  }, [editor.etag, editor.path, readShared]);

  /**
   * One conditional write, whatever asked for it.
   *
   * **The path, the text and the etag are arguments rather than reads off
   * `editorRef`, and that is the whole reason this exists separately from
   * `save`.** A conflict answer has to write text the editor has only just been
   * told about, against an etag the editor has only just been told about, in
   * the same tick — and `editorRef.current` is assigned during render, so it is
   * still the pre-dispatch state at that moment. Reading the state here would
   * make "keep mine" send the version it was replacing, and it would do it
   * silently.
   *
   * Every caller gets the same write: `writeNote` with `expectedEtag`, so the
   * server's `onlyIf: { etagMatches }` where the bucket has one and its
   * read-compare where it does not. There is no unconditional branch in this
   * file and no force flag anywhere in it.
   */
  const performSave = useCallback(
    (path: string, text: string, expectedEtag: string | null, typedIn?: number) => {
      if (workspaceId === null) return;
      const offline = offlineRef.current;
      // The open this text was typed in; see `afterLanding`.
      const session = typedIn ?? openRun.current;
      /*
        Whatever the timer was holding for this note is being written now, by
        this call. Leaving it armed would spend a second request writing the
        same text against an etag this write is about to move past. Only this
        note's timer: another note's pending write is not this call's to drop.
      */
      if (autosave.pending() === path) autosave.cancel();

      /*
        A new note nobody has written in is never written: not by the
        autosave, not by leaving it, not by Save (Dev2, 2026-10-18;
        `unsentNotes.ts`). Online or off — offline it would be a queued create
        of an empty note.
      */
      if (expectedEtag === null && isBlankNewNote(path, text)) return;

      /*
        With no connection the text goes into the queue instead of into a socket
        that will never answer.

        Decided from the signal rather than from an error, because there is no
        error to decide from: `writeNote` is a Convex action, `action()` has no
        client-side timeout, and offline it neither resolves nor rejects. The
        existing behaviour was thirty seconds of a disabled toolbar followed by
        "we don't know whether that save landed" — for a save that certainly did
        not.

        `enqueue` carries the etag this text was written against, so the write
        that eventually goes is the same conflict-checked write this function
        would have made now.
      */
      /*
        And a note renamed on this device goes through the queue even online:
        the bucket still has it under its old name, so a write to the new one
        would be a create beside it. Queued, it is sent to the old name ahead
        of the rename — see `serverPathOf` — and the drain runs now.
      */
      const renamedHere = offline.serverPathOf(path) !== path;
      // A new note still in the queue is created by the drain, which gives it
      // the next name if this one is taken; a write from here would only be refused.
      const queuedNew = expectedEtag === null && isUntitled(path) && offline.pendingCreate(path) !== undefined;
      if (offline.reachability === "offline" || renamedHere || queuedNew) {
        trackEvent("note_save_result", { result: "queued" });
        offline.queueSave({ path, text, baseEtag: expectedEtag });
        offline.forgetDraft(path);
        dispatch({
          type: "saveQueued",
          message:
            // Online, a new note is on its way at once: no line of its own.
            queuedNew && offline.reachability !== "offline"
              ? ""
              : offline.reachability !== "offline"
              ? "Waiting for the rename before it to reach your bucket."
              : offline.durable
                ? "No connection, so this is written down on this device and will be sent when you are back."
                : "No connection, so this is held for this session and will be sent when you are back. Closing the app loses it.",
        });
        if (offline.reachability !== "offline") offline.drain();
        return;
      }

      if (inFlight.current.has(path)) {
        owed.current.set(path, { text, session });
        return;
      }
      inFlight.current.add(path);
      const firstSave = expectedEtag === null ? unsentCreates.current.get(path) : undefined;
      if (firstSave !== undefined) {
        firstSave.sending = true;
        firstSave.sent = text;
      }

      const mine = (saveRuns.current.get(path) ?? 0) + 1;
      saveRuns.current.set(path, mine);
      const running = saveTimers.current.get(path);
      if (running !== undefined) clearTimeout(running);
      /*
        The one dispatch below that is *not* compared against the open note, and
        it needs no comparison rather than having been missed: every caller of
        `performSave` passes the note the editor is holding. `save` and
        `resolveWith` read the path straight off `editorRef`, and `autosaveNow`
        — the only caller that could ever pass another one — refuses before it
        gets here. The settlement dispatches below are guarded because they land
        *later*, when that is no longer true.
      */
      trackEvent("note_save_started");
      // A held save sent after its note was left has no editor to mark as saving.
      if (editorRef.current.path === path) dispatch({ type: "saveStarted" });

      // Set when the timer below stops waiting: the write may still land (`afterLanding`, `late`).
      let gaveUp = false;
      saveTimers.current.set(
        path,
        setTimeout(() => {
          saveTimers.current.delete(path);
          if (saveRuns.current.get(path) !== mine) return;
          inFlight.current.delete(path);
          owed.current.delete(path);
          if (firstSave !== undefined) Object.assign(firstSave, { sending: false, unanswered: (firstSave.unanswered ?? 0) + 1 });
          gaveUp = true;
          saveLedger.gaveUp(path, { base: expectedEtag, text });
          // Bump past `mine` so the write, if it ever lands, cannot come back
          // and settle an attempt the editor has already given up on.
          saveRuns.current.set(path, mine + 1);
          trackEvent("note_save_result", { result: "timeout" });
          // A timeout for a note that is no longer on screen has no editor to
          // put into `error`, and the reducer would put the *other* note there.
          // See the failure branch below for the whole argument.
          if (editorRef.current.path !== path) {
            setNotice(
              `${path} is still waiting on your bucket, so we stopped waiting. We don't know whether that save landed. ${draftIsKept(offlineRef.current.durable)}`,
            );
            return;
          }
          dispatch({ type: "saveTimedOut" });
        }, SAVE_TIMEOUT_MS),
      );

      const settle = () => {
        inFlight.current.delete(path);
        if (firstSave !== undefined) firstSave.sending = false;
        const timer = saveTimers.current.get(path);
        if (timer !== undefined) {
          clearTimeout(timer);
          saveTimers.current.delete(path);
        }
      };

      // Landings before this are not what a refusal of this write is about (`saveLedger.ts`).
      const sentAt = saveLedger.tick();
      writeNote({
        workspaceId,
        path,
        text,
        expectedEtag: expectedEtag ?? undefined,
      })
        .then((result) => {
          if (saveRuns.current.get(path) !== mine) {
            /*
              A write we stopped waiting for landed after all. Dropping the
              answer left the editor on the etag it replaced, so the retry was
              refused as "someone else wrote this note" about this device's
              own save (Jhon's audit, 2026-11-30, bug 3). It is recorded, the
              cache moves onto it, and the editor follows when nothing newer
              has been asked of it since.
            */
            if (!gaveUp) return;
            if (unsentCreates.current.get(path) === firstSave && !inFlight.current.has(path)) unsentCreates.current.delete(path);
            if (firstSave !== undefined) firstSave.storedAt = result.etag;
            saveLedger.landed(path, { base: expectedEtag, etag: result.etag, text });
            saveLedger.settleAbandoned(path);
            offlineRef.current.rememberBody({ path, text, etag: result.etag });
            announceSaved({ path, etag: result.etag });
            if (expectedEtag === null) joinLiveSync(path, result.etag);
            afterLanding({ path, text, expectedEtag, session, late: true }, result);
            void refresh([parentPath(path)]).catch(reportRefreshFailure);
            return;
          }
          settle();
          trackEvent("note_save_result", { result: "success" });
          /*
            The text is in the bucket now, so the copy of it on this device is
            not a draft any more — leaving it would restore "unsaved changes"
            identical to the file, on a note nobody had touched. Unless the
            person kept typing while it was out: that copy is the only one of
            those keystrokes outside memory, so it stays, on top of the version
            just written (`afterLanding`). The cache moves onto the text and
            etag that were just written, so a later offline read of this note
            shows what the person saved rather than what they opened.
          */
          drawingMerges.current.delete(path);
          saveLedger.landed(path, { base: expectedEtag, etag: result.etag, text });
          saveLedger.settleAbandoned(path);
          offlineRef.current.rememberBody({ path, text, etag: result.etag });
          // A new note's first save was its create: it is an ordinary note now.
          const created = expectedEtag === null ? unsentCreates.current.get(path) : undefined;
          if (created !== undefined) {
            unsentCreates.current.delete(path);
            created.storedAt = result.etag;
            created.landed();
          }
          // And anybody sharing this note right now, so their next save is
          // checked against the version this one just produced.
          announceSaved({ path, etag: result.etag });
          /*
            And the queue entry goes with it, if there was one.

            There is one whenever this save is answering something the queue was
            already holding — a refusal being retried, or a conflict somebody
            has just decided. Leaving it behind would send the drain back at the
            bucket with the *stale* base etag it was parked on, which raises the
            same conflict again about a decision that has already been made.
          */
          offlineRef.current.landedQueued(path, result.etag, expectedEtag === null);
          /*
            The editor describes the note that is **open**, and with autosave
            this write is routinely for one that is not: leaving a note flushes
            its draft, and the answer arrives after the next note has loaded.
            `saveSucceeded` would then move the *other* note's baseline and
            etag onto this write's — marking somebody's real unsaved draft
            clean and arming their next save against a version it was never
            based on. The same guard `onDrained` has, for the same reason; it
            is the first line of `afterLanding`, which also decides what a
            note reopened while this was out is told.

            Everything above this line still runs, because it is keyed by path
            and is what stops the device copy resurrecting a draft that was
            written.
          */
          if (expectedEtag === null) joinLiveSync(path, result.etag);
          afterLanding({ path, text, expectedEtag, session, late: false }, result);
          void refresh([parentPath(path)]).catch(reportRefreshFailure);
          // A save held while this one was out goes now, on top of the version this one made.
          const next = owed.current.get(path);
          owed.current.delete(path);
          if (next !== undefined && next.text !== text) performSaveRef.current(path, next.text, result.etag, next.session);
          else if (next !== undefined) offlineRef.current.settleDraft({ path, written: text, base: result.etag });
        })
        .catch((error: unknown) => {
          if (saveRuns.current.get(path) !== mine) return;
          settle();
          const held = owed.current.get(path)?.text;
          owed.current.delete(path);
          trackEvent("note_save_result", { result: "failed" });
          let failure = toFileError(error);
          const unsent = expectedEtag === null ? unsentCreates.current.get(path) : undefined;
          if (unsent !== undefined && failure.code === "FILE_NOT_FOUND") failure = toFileError(unsent.refusal());
          if (unsent !== undefined && RETRYABLE_FIRST_SAVE_CODES.has(failure.code)) {
            const tried = firstSaveTries.current.get(unsent) ?? 0;
            const delay = FIRST_SAVE_RETRY_MS[tried];
            if (delay !== undefined) {
              firstSaveTries.current.set(unsent, tried + 1);
              setTimeout(() => {
                if (savingIn.current !== workspaceId || saveRuns.current.get(path) !== mine) return;
                if (unsentCreates.current.get(path) !== unsent) return;
                const shown = editorRef.current;
                performSaveRef.current(path, shown.path === path ? shown.draft : held ?? text, null, session);
              }, delay);
            }
          }
          /*
            A new note's create refused because its untitled name is taken: a
            note made on another device since this one listed the folder.
            Nobody chose that name, so the note moves to the next one and
            saves there, as the press used to before it opened at once.
          */
          /*
            SUPA-484 (review of the PR 2432 save retry): an earlier attempt of
            this create failed with its answer lost, so its bytes may already
            sit at this name. The retry then finds the name taken by this
            device's own note. Moving on would write the same words a second
            time under the next name. So when the name holds the text this
            device sent, that note is taken as saved; when it holds other
            words, nothing moves and the draft stays on the device.
          */
          if (
            unsent !== undefined && failure.code === "CONFLICT" && (firstSaveTries.current.get(unsent) ?? 0) > 0 &&
            editorRef.current.path === path
          ) {
            unsentCreates.current.delete(path);
            void readRaw(path)
              .then((now) => {
                const shown = editorRef.current;
                if (now !== null && shown.path === path && (now.text === text || now.text === shown.draft)) {
                  performSaveRef.current(path, shown.draft, now.etag, session);
                } else if (editorRef.current.path === path) {
                  dispatch({ type: "saveFailed", error: failure });
                }
              })
              .catch(() => {
                if (editorRef.current.path === path) dispatch({ type: "saveFailed", error: failure });
              });
            return;
          }
          if (unsent !== undefined && failure.code === "CONFLICT" && editorRef.current.path === path) {
            const taken = failure;
            const device = offlineRef.current;
            const first = editorRef.current.draft;
            // Held until the move is made, so no save goes to the taken name meanwhile.
            inFlight.current.add(path);
            // The words are written under the new name before the editor or a save goes there.
            void storeUnderFreeName(device, unsentCreates, unsent, first).then((moved) => {
              inFlight.current.delete(path);
              owed.current.delete(path);
              // Discarded, or another workspace's: only the copy just made is left to drop.
              const same = unsentCreates.current.get(path) === unsent;
              const shown = editorRef.current;
              if (moved !== null && same && shown.path === path) {
                const { to, stored } = moved;
                unsentCreates.current.delete(path);
                // Only the file's name moves. The made-up name is not in the
                // note's text (`seedFor`), so nothing typed there is rewritten.
                editorRef.current = { ...shown, path: to };
                dispatch({ type: "renamed", from: path, to });
                setSelectedPath(to);
                if (!stored || shown.draft !== first) {
                  device.rememberDraft({ path: to, text: shown.draft, baseEtag: null, savedAt: Date.now() });
                }
                // The old copy goes only once the words are under the new name.
                if (stored) device.forgetDraft(path);
                performSaveRef.current(to, shown.draft, null);
                return;
              }
              if (moved !== null) {
                unsentCreates.current.get(moved.to)?.discard();
                unsentCreates.current.delete(moved.to);
                if (moved.stored) device.forgetDraft(moved.to);
              }
              if (!same) return;
              if (editorRef.current.path === path) dispatch({ type: "saveFailed", error: taken });
              else setNotice(`${path} could not be saved: ${taken.message} ${draftIsKept(offlineRef.current.durable)}`);
            });
            return;
          }
          /*
            **A refusal by this device's own save is not a conflict.**

            A save we stopped waiting for can land after all, and the retry,
            sent against the version it replaced, is refused. Told "someone
            else wrote this note", the person was being shown their own words
            as a stranger's (Jhon's audit, 2026-11-30, bug 3). So a refusal is
            checked first against what this device wrote on top of that
            version: a landing already seen (the ledger), or a write given up
            on whose text the bucket now holds. Either way the draft is sent
            again on top of it, an ordinary conditional write, and anything
            else still reaches the person as the conflict it is.
          */
          if (failure.code === "CONFLICT" && expectedEtag !== null) {
            const refused = failure;
            const refuse = (error: FileError) => {
              if (editorRef.current.path === path) dispatch({ type: "saveFailed", error });
              else setNotice(`${path} could not be saved: ${error.message} ${draftIsKept(offlineRef.current.durable)}`);
            };
            const again = (etag: string) => {
              const shown = editorRef.current;
              const here = shown.path === path;
              if (here) dispatch({ type: "rebased", from: expectedEtag, etag });
              // The newest typing, when the editor is still the open that typed it.
              performSaveRef.current(path, here && openRun.current === session ? shown.draft : text, etag, session);
            };
            const ours = saveLedger.newestFrom(path, expectedEtag, sentAt);
            if (ours !== null) {
              again(ours.etag);
              return;
            }
            const lost = saveLedger.abandoned(path, expectedEtag);
            if (lost !== null) {
              void readRaw(path)
                .then((now) => {
                  if (now !== null && now.text === lost.text) {
                    saveLedger.landed(path, { base: expectedEtag, etag: now.etag, text: lost.text });
                    saveLedger.settleAbandoned(path);
                    offlineRef.current.rememberBody({ path, text: lost.text, etag: now.etag });
                    again(now.etag);
                    return;
                  }
                  refuse(refused);
                })
                .catch(() => refuse(refused));
              return;
            }
          }
          if (editorRef.current.path !== path) {
            /*
              Same rule, and this direction is worse: `saveFailed` would put
              whatever note is open now into `conflict` or `error`, over a
              refusal that was about a different file — and a conflict carries
              `conflictEtag`, so the wrong note would be offered somebody
              else's version to merge with.

              It is not swallowed. The draft is on the device and comes back
              when the note is reopened (`restoreFor` — as a conflict if the
              bucket has moved on), so the notice says which note and where its
              text is rather than implying it is gone.
            */
            setNotice(
              `${path} could not be saved: ${failure.message} ${draftIsKept(offlineRef.current.durable)}`,
            );
            return;
          }
          /*
            **Two people drawing together is not a conflict.**

            Their canvases already hold each other's shapes (the room), but
            both still save, and a canvas changes on every stroke — so the
            slower save is refused every few seconds and used to put the
            "changed in your bucket" page in front of someone whose canvas
            had both people's work on it. A drawing merges by element, so
            the refusal is answered the way a text note's shared saving
            answers it: read the version that won, merge this draft into it
            (`mergeDrawings`), and write again against its etag. Anything
            that cannot be merged — a file that is not a drawing any more, a
            read that fails, a run of refusals — still reaches the person.
          */
          if (failure.code === "CONFLICT" && expectedEtag !== null && isDrawingPath(path)) {
            const tries = (drawingMerges.current.get(path) ?? 0) + 1;
            if (tries <= MAX_DRAWING_MERGES) {
              drawingMerges.current.set(path, tries);
              const refused = failure;
              // `readRaw` is bounded, and null for every way a read can fail.
              // The path is the bucket's: a note renamed here saves through
              // the queue above and never reaches this write.
              void readRaw(path)
                .then((theirs) => {
                  const now = editorRef.current;
                  if (now.path !== path || now.status === "conflict") return;
                  if (theirs === null) {
                    dispatch({ type: "saveFailed", error: refused });
                    return;
                  }
                  // The newest draft, not the refused text: strokes made
                  // during the read are in it and must not be dropped.
                  const merged = mergeDrawings(now.draft, theirs.text);
                  if (merged === null) {
                    dispatch({ type: "saveFailed", error: refused });
                    return;
                  }
                  dispatch({ type: "drawingMerged", path, text: merged, etag: theirs.etag });
                  editorRef.current = { ...now, draft: merged, etag: theirs.etag };
                  performSaveRef.current(path, merged, theirs.etag);
                })
                .catch(() => {
                  if (editorRef.current.path === path) dispatch({ type: "saveFailed", error: refused });
                });
              return;
            }
            drawingMerges.current.delete(path);
          }
          dispatch({ type: "saveFailed", error: failure });
        });
    },
    [announceSaved, autosave, readRaw, refresh, reportRefreshFailure, workspaceId, writeNote],
  );
  performSaveRef.current = performSave;

  /**
   * Write the open note.
   *
   * `writeNote` is a Convex action and `ConvexReactClient.action()` has no
   * client-side timeout, so a connection that drops mid-save leaves the promise
   * pending forever — and the editor pinned in `saving`, where Save is
   * disabled, Discard is not rendered, and `guardLeaving` blocks opening
   * anything else. **There is no control left**, and the only escape is a
   * reload that loses the draft.
   *
   * So the save is raced against a timer, exactly the way `storage/reverify.ts`
   * races the probe: same 30s, same generation counter, and a settled state
   * that offers a way forward rather than a spinner that promises one.
   */
  const save = useCallback(() => {
    const current = editorRef.current;
    if (current.path === null || current.readOnly || collaborationPaths.current.has(current.path)) return;
    if (renamingRef.current?.path === current.path) return;
    performSave(current.path, current.draft, current.etag);
  }, [performSave]);

  /**
   * A timer came due. Write that note's draft — **if it is still that note.**
   *
   * The scariest bug available in this whole change is right here. A timer
   * armed while `1-projects/plan.md` was open fires two seconds later, by which
   * time somebody has clicked `0-inbox/idea.md`; without the comparison below
   * it would write `editorRef.current.draft` — the *other* note's text — to
   * whichever path, against whichever etag, the state happens to hold now.
   * Either arrangement of that is somebody's note overwritten with somebody
   * else's words, which is the one failure this console must never produce.
   *
   * So the path is captured when the timer is armed (`autosave.edited`), handed
   * back here, and compared. A note that has moved on simply drops the write:
   * the draft it was for is already on the device, and `select` flushed it on
   * the way out anyway.
   *
   * `autosaves` is re-asked here rather than trusted from arming time, because
   * the two seconds in between are long enough for a conflict to arrive, for a
   * save to be pressed, or for the person to have discarded the draft.
   */
  const autosaveNow = useCallback(
    (path: string) => {
      const current = editorRef.current;
      if (current.path !== path) return;
      if (collaborationPaths.current.has(path)) return;
      // Its file is moving; the draft follows it there (`renamingRef`).
      if (renamingRef.current?.path === path) return;
      // In the trash: a write here would put it back behind the trash's back.
      if (trashedRef.current?.path === path) return;
      if (!autosaves(current)) return;
      performSave(path, current.draft, current.etag);
    },
    [performSave],
  );
  autosaveNowRef.current = autosaveNow;

  /**
   * Write what the timer is holding, now.
   *
   * The other half of "stop bugging people to save": leaving a note, closing a
   * tab or closing the browser tab hands the pending draft over rather than
   * asking somebody to. Answers whether it wrote anything, so a caller can tell
   * "nothing was owed" from "it has been dealt with".
   */
  const flushAutosave = useCallback(
    (path?: string) => autosave.flush(path),
    [autosave],
  );

  return { performSave, save, flushAutosave };
}

export type SavingValues = ReturnType<typeof useSaving>;
