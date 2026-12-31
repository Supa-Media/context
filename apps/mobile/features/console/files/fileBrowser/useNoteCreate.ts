/**
 * Creating notes and drawings: by name, and untitled.
 *
 * Part of `useFileBrowser`, called straight after `useCreateAndMove`, which
 * it was moved out of when the online create stopped being three round trips
 * long (`__tests__/quickNoteCreate.test.ts`). What a part reads from an
 * earlier one arrives in `deps`, and is the same value the code closed over
 * before.
 */
/* eslint-disable react-hooks/exhaustive-deps -- Moved from `useCreateAndMove`,
   where the same lists were accepted. What the rule reports here is refs and
   state setters that arrive through `deps`, so it cannot see they are stable. */
import { isDrawingPath, newDrawing } from "@context/drawings";
import { ConvexError } from "convex/values";
import { useCallback, useEffect, useRef } from "react";
import { toFileError } from "../browser";
import { isSheetPath, newSheetText } from "../../../../../mcp/src/sheets/csv.js";
import {
  baseName,
  describeNameProblem,
  displayName,
  drawingFileName,
  ensureMarkdown,
  folderLabel,
  joinPath,
} from "../paths";
import { applyNoteCreate, undoNoteCreate } from "../optimistic";
import { requestMirrorRefresh } from "../../../offline/mirrorEvents";
import { announceDid } from "../../map/live/announce";
import { isUntitled, untitledName, type UntitledKind } from "../untitled";
import { holdNewNote } from "./newNoteLocks";
import type { OpenNote } from "../types";
import { claimedMessage, collision } from "./copy";
import { cloudWorkspace, type Listings, type FileBrowserOptions } from "./types";
import type { BrowserStateValues } from "./useBrowserState";
import type { FileActionsValues } from "./useFileActions";
import type { ListingsValues } from "./useListings";
import type { OfflineQueueValues } from "./useOfflineQueue";
import type { RunOperationValues } from "./useRunOperation";
import type { SavingValues } from "./useSaving";
import { useFlag } from "../../../flags/useFlag";
import { heldToGroup, LINKED_CREATE_FLAG } from "../../../offline/linkedCreate";
import { classifyWriteFailure } from "../../../offline/sync";

type NoteCreateDeps =
  & { options: FileBrowserOptions }
  & Pick<FileActionsValues, "workspaceId" | "workspaceGenerationRef" | "writeNote">
  & Pick<BrowserStateValues, "beginOnlineCreate" | "drawLocally" | "editor" | "editorRef" | "openRun" | "setExpanded" | "setNotice" | "unsentCreates">
  & Pick<OfflineQueueValues, "kept" | "listings" | "listingsRef" | "offlineRef" | "onCreateMoved">
  & Pick<ListingsValues, "refresh" | "reportRefreshFailure">
  & Pick<RunOperationValues, "run">
  & Pick<SavingValues, "performSave">
  & { select: (path: string, written?: OpenNote) => boolean };

/**
 * How many taken names an untitled create steps past before it gives up and
 * shows the refusal. Each one is a name the listing said was free and the
 * bucket said was not — more than a handful in a row is not a stale listing.
 */
const UNTITLED_RETRIES = 5;

/** The refusal a create into somebody else's private folder shows. */
function cannotAddTo(folder: string): ConvexError<{ code: string; message: string }> {
  const place = folder === "" ? "the top of this workspace" : folderLabel(baseName(folder));
  return new ConvexError({
    code: "FILE_NOT_FOUND",
    message: `You can't add notes to ${place}. Pick a folder that is shared with you.`,
  });
}

/**
 * What a new note, drawing or sheet starts as. A named note starts with its name as
 * its title. An untitled one starts with an empty title and an empty line: its
 * made-up name is the file's, on its row, and never in its text, so what is
 * typed into the title is only ever the person's (`untitledTitle.ts`, Dev2's
 * pick on 2026-11-05). A sheet starts as its header row alone: CSV has no title.
 */
function seedFor(name: string): string {
  if (isDrawingPath(name)) return newDrawing();
  if (isSheetPath(name)) return newSheetText();
  return isUntitled(name) ? "# \n\n" : `# ${name.replace(/\.md$/i, "")}\n\n`;
}

export function useNoteCreate(deps: NoteCreateDeps) {
  const {
    options, beginOnlineCreate, drawLocally, openRun, listings, listingsRef, offlineRef, refresh, reportRefreshFailure, run, select,
    setExpanded, setNotice, unsentCreates, workspaceId, workspaceGenerationRef, writeNote, performSave, editor, editorRef,
    kept: keptNew, onCreateMoved,
  } = deps;

  /** A link's new note is kept on the device until it is stored (`offline/linkedCreate.ts`). */
  const keepLinked = useFlag(LINKED_CREATE_FLAG);

  /**
   * The notes made without a name that have not taken one yet.
   *
   * Session-scoped and deliberately not derived from the *name* alone. A path
   * matching `untitled-<date>` is not enough to earn an automatic rename: a
   * note made yesterday, opened today, whose heading somebody had already
   * changed by hand would rename itself the moment it loaded — a file moving in
   * somebody's bucket because they looked at it. Only a note this session
   * created without asking for a name is a note this session may name.
   *
   * An entry leaves when the rename fires, so the adoption happens **once**.
   * After that the heading and the filename are two things the person owns
   * separately, which is how every other note in the bucket already works.
   */
  const awaitingTitle = useRef<Set<string>>(new Set());

  /**
   * A new note moved to the next untitled name because its first save found
   * the name taken (`UnsentCreate.retarget`): its new path, and the one it
   * left. The same note with a new name, which the title follows as it is
   * (`useLinkedTitle`) rather than as a note just opened.
   */
  const retargeted = useRef<Map<string, string>>(new Map());

  // A queued new note that moved on keeps its claim to a title, as an online one does.
  useEffect(
    () =>
      onCreateMoved((from, to, open) => {
        if (awaitingTitle.current.delete(from)) awaitingTitle.current.add(to);
        if (open) retargeted.current.set(to, from);
      }),
    [onCreateMoved],
  );

  /** The newest create; only it may move the selection when its write lands. */
  const latestCreate = useRef(0);

  /**
   * A new sheet opened on the press and not written yet (`createUntitled`).
   * Written from an effect, once the editor holding it has rendered: a save
   * settles onto the editor only while `editorRef` names its path, and that is
   * assigned during render, so a write sent in the same tick as the open could
   * land before it and leave the sheet open with no version.
   */
  const sheetToWrite = useRef<string | null>(null);
  useEffect(() => {
    const path = sheetToWrite.current;
    if (path === null) return;
    sheetToWrite.current = null;
    if (!unsentCreates.current.has(path)) return;
    const shown = editorRef.current;
    performSave(path, shown.path === path ? shown.draft : seedFor(path), null);
  }, [editor.path, editorRef, performSave, unsentCreates]);

  const startCreate = useCallback(
    (folder: string, rawName: string, untitled?: UntitledKind, navigation = openRun.current, opened?: (path: string) => void) => {
      /*
        A sheet keeps its `.csv`. `ensureMarkdown` would make it `x.csv.md`, a
        Markdown note holding CSV, so it is never passed through — the same
        exemption a drawing's `.excalidraw` name gets from being named by its
        own suffix (`createDrawing`).
      */
      const name = isSheetPath(rawName) ? rawName : ensureMarkdown(rawName);
      const problem = describeNameProblem(name) ?? collision(listings, folder, name);
      if (problem !== null) return setNotice(problem);
      const path = joinPath(folder, name);
      const linked = keepLinked && opened !== undefined && !isDrawingPath(name) && !isSheetPath(name) && !heldToGroup(listings, folder);
      /*
        Offline, the note is made on the device and opened at once — the core
        of taking notes offline. It is a queued create (`baseEtag: null`), so
        what is eventually sent is the same `writeNote` with no `expectedEtag`
        this function makes online, and the server's create refuses if a note
        appeared at that name meanwhile: parked as a conflict, with nothing
        overwritten. The name checks above are the same ones, against the
        listings as drawn — the queue's own new notes included.
      */
      if (offlineRef.current.reachability === "offline") {
        if (!options.canEdit || workspaceId === null) return;
        if (offlineRef.current.claims(path)) return setNotice(claimedMessage(displayName(name)));
        // Seeded as online: a drawing as a drawing (owner, 2026-11-09: "every
        // action works offline"; `DrawingEditor` draws in it once the editor
        // can load), and an untitled note with an empty title.
        const text = seedFor(name);
        offlineRef.current.queueSave({ path, text, baseEtag: null, ...(linked ? { pressedAt: Date.now() } : {}) });
        setExpanded((current) => (folder === "" ? current : new Set([...current, folder])));
        select(path);
        return;
      }
      /*
        ONE ROUND TRIP, AND THE ROW IS THERE FROM THE PRESS.

        This used to wait for the write, then for `run`'s reload of the folder,
        then for `select`'s read of the note it had just written — three calls
        to somebody's bucket in a row before anything moved, which is the lag
        the owner reported on the phone's quick note (2026-10-01). And because
        nothing was drawn until the end, the folder still read as not having
        the note: a second press in that window, the natural response to a
        first press that seems not to have worked, chose the same untitled name
        and was refused with "A file already exists at that path".

        So: the row is drawn now (`applyNoteCreate`), which also takes the name
        for any create after this one; the note opens from the write's own
        answer, with no read; and the folder's reload carries on behind it.

        A drawing is seeded as a drawing, whichever control got here. `# name`
        is right for a note and is a file the gateway *refuses* on a
        `.excalidraw.md` path, so a person who typed `plan.excalidraw` into New
        note used to get an error rather than a drawing.
      */
      latestCreate.current += 1;
      const mine = latestCreate.current;
      const epoch = workspaceGenerationRef.current.epoch;
      let at = path;
      let current = name;
      const refused: string[] = [];
      let pending = beginOnlineCreate(at);
      drawLocally((listed) => applyNoteCreate(listed, at));
      return run(
        async () => {
          for (;;) {
            const text = seedFor(current);
            // A link's press is on the device before it is sent, so leaving now loses nothing.
            const pressedAt = linked ? await offlineRef.current.holdLinked({ path: at, text }) : undefined;
            try {
              const result = await writeNote({ workspaceId: workspaceId!, path: at, text, ...(pressedAt === undefined ? {} : { pressedAt }) });
              if (pressedAt !== undefined) offlineRef.current.releaseLinked(pressedAt, { etag: result.etag });
              const accepted = pending.commit();
              announceDid(cloudWorkspace(options), { kind: "create", path: at });
              const visibility = listingsRef.current[folder]?.folderDefault ?? "private";
              // `opened` asks whether they are still there: a rename landing meanwhile moves `openRun` and nobody.
              const stayed = opened !== undefined || openRun.current === navigation;
              if (accepted && latestCreate.current === mine && stayed && workspaceGenerationRef.current.epoch === epoch) {
                if (opened !== undefined) opened(at);
                else select(at, {
                  path: at,
                  text,
                  etag: result.etag,
                  visibility,
                  inherited: visibility,
                  exception: false,
                  readOnly: false,
                });
              }
              return { touched: [at] };
            } catch (error) {
              if (pressedAt !== undefined) {
                // Not answered, or to be sent again: the queue keeps it. Anything the server settled leaves the queue.
                const { kind } = classifyWriteFailure(toFileError(error));
                offlineRef.current.releaseLinked(pressedAt, kind === "failed" || kind === "later" ? "keep" : "discard");
              }
              pending.reject();
              // A refusal from a context we left cannot undo rows or retry
              // names against the next context's listings.
              if (workspaceGenerationRef.current.epoch !== epoch) throw error;
              const gone = at;
              awaitingTitle.current.delete(gone);
              drawLocally((listed) => undoNoteCreate(listed, gone));
              /*
                Taken: the listing said this untitled name was free and the
                bucket says it is not — a note made on another device today, or
                a listing that had not caught up. Nobody chose this name, so a
                refusal about it is noise; the next one is chosen instead. A
                name somebody *typed* is theirs, and its refusal is shown.
              */
              /*
                Refused as missing: a create can only be that where the folder
                is not this person's to write in — the server answers a private
                path exactly as an absent one, rightly. "That file does not
                exist." said nothing a person could act on, about a file they
                had not named yet (the owner's team, 2026-10-02).
              */
              if (toFileError(error).code === "FILE_NOT_FOUND") throw cannotAddTo(folder);
              // This press already made the note: the link means it.
              if (opened !== undefined && toFileError(error).code === "LINKED_REPEAT") {
                opened(gone);
                return { touched: [gone] };
              }
              // A link's name, taken since the server was asked: that is the note the link means.
              if (opened !== undefined && toFileError(error).code === "CONFLICT") {
                opened(gone);
                return { touched: [gone] };
              }
              const taken = untitled !== undefined && toFileError(error).code === "CONFLICT";
              if (!taken || refused.length >= UNTITLED_RETRIES) throw error;
              refused.push(current);
              awaitingTitle.current.delete(gone);
              current = untitledName(listingsRef.current, folder, untitled, new Date(), refused);
              at = joinPath(folder, current);
              // A sheet is never renamed to a heading in its text (`createUntitled`).
              if (!isSheetPath(at)) awaitingTitle.current.add(at);
              const next = at;
              pending = beginOnlineCreate(next);
              drawLocally((listed) => applyNoteCreate(listed, next));
            }
          }
        },
        () => {
          pending.reject();
          if (workspaceGenerationRef.current.epoch === epoch) {
            drawLocally((listed) => undoNoteCreate(listed, at));
          }
        },
      );
    },
    [keepLinked, listings, options.canEdit, run, select, workspaceId, writeNote],
  );

  /** Returns at once: nobody who names a note waits for its write. */
  const createNote = useCallback(
    (folder: string, rawName: string, untitled?: UntitledKind, navigation = openRun.current): void => {
      void startCreate(folder, rawName, untitled, navigation);
    },
    [startCreate],
  );

  /**
   * An untitled note or sheet, online: opened on the press. A note is written
   * on the first save of something typed in it, and never written if nothing
   * is (`unsentNotes.ts`); a sheet is written straight after (`createUntitled`).
   * The row is drawn now and stays until a listing has it — or until a blank
   * note is left, which takes it back. A sheet used to wait for its create's
   * round trip before it opened, and a slow one, or a press elsewhere
   * meanwhile, left it in the tree unopened (Dev, 2026-11-25: "when I create a
   * new sheet, it does not open up in the page the way a note does").
   *
   * Returns the path opened, or `null` when nothing was.
   */
  const openUnsent = useCallback(
    (folder: string, name: string, navigation: number, kind: "note" | "sheet" = "note", kept: readonly string[] = []) => {
      if (workspaceId === null || openRun.current !== navigation) return null;
      const problem = describeNameProblem(name) ?? collision(listingsRef.current, folder, name);
      if (problem !== null) {
        setNotice(problem);
        return null;
      }
      const epoch = workspaceGenerationRef.current.epoch;
      const refused: string[] = [];
      const draw = (path: string) => {
        const change = beginOnlineCreate(path);
        // Committed at once: `select` waits on a create still on its way, and
        // this one is not on its way anywhere until somebody types.
        change.commit();
        drawLocally((listed) => applyNoteCreate(listed, path));
        return () => {
          change.reject();
          if (workspaceGenerationRef.current.epoch === epoch) drawLocally((listed) => undoNoteCreate(listed, path));
        };
      };
      const register = (path: string, current: string) => {
        const takeBack = draw(path);
        const release = holdNewNote(workspaceId, path);
        unsentCreates.current.set(path, {
          discard: () => {
            release();
            awaitingTitle.current.delete(path);
            retargeted.current.delete(path);
            takeBack();
          },
          landed: () => {
            release();
            announceDid(cloudWorkspace(options), { kind: "create", path });
            requestMirrorRefresh(workspaceId, { own: true });
          },
          retarget: () => {
            if (workspaceGenerationRef.current.epoch !== epoch || refused.length >= UNTITLED_RETRIES) return null;
            refused.push(current);
            release();
            takeBack();
            awaitingTitle.current.delete(path);
            const onDevice = keptNew.names(folder) ?? [];
            const nextName = untitledName(listingsRef.current, folder, kind, new Date(), [...onDevice, ...kept, ...refused]);
            const next = joinPath(folder, nextName);
            // A sheet is never renamed to a heading in its text (`createUntitled`).
            if (kind === "note") awaitingTitle.current.add(next);
            // A candidate refused before the editor moved: the title follows from where the editor still is.
            const from = retargeted.current.get(path) ?? path;
            retargeted.current.delete(path);
            retargeted.current.set(next, from);
            register(next, nextName);
            return next;
          },
          refusal: () => cannotAddTo(folder),
        });
      };
      const path = joinPath(folder, name);
      register(path, name);
      const visibility = listingsRef.current[folder]?.folderDefault ?? "private";
      const opened = select(path, {
        path,
        text: seedFor(name),
        etag: "",
        visibility,
        inherited: visibility,
        exception: false,
        readOnly: false,
      });
      if (!opened) {
        unsentCreates.current.get(path)?.discard();
        unsentCreates.current.delete(path);
        return null;
      }
      setExpanded((current) => (folder === "" ? current : new Set([...current, folder])));
      return path;
    },
    [select, workspaceId],
  );

  /**
   * New drawing: the same creation as above, with the suffix supplied.
   *
   * A person names a diagram, not a file format, and `<name>.excalidraw.md` is
   * two extensions they should not have to know about. Delegating rather than
   * writing means the collision and name checks are the note's, once.
   */
  const createDrawing = useCallback(
    (folder: string, rawName: string) => {
      createNote(folder, drawingFileName(rawName));
    },
    [createNote],
  );

  /**
   * New note, new drawing, new sheet: made now, called `untitled-<date>`, opened.
   *
   * Delegates rather than writing, so the name checks, the collision check, the
   * offline queue and the drawing seed are all `createNote`'s — one create in
   * this file, whatever asked for it. What is added here is the name and the
   * promise that the name is temporary. See `untitled.ts`.
   */
  const createUntitled = useCallback(
    (folder: string, kind: "note" | "drawing" | "sheet") => {
      if (!options.canEdit) return;
      const navigation = openRun.current;
      const epoch = workspaceGenerationRef.current.epoch;
      // Names whose words this device still holds are taken too, listed or not (SUPA-391).
      const make = (known: Listings, kept: readonly string[]) => {
        if (workspaceGenerationRef.current.epoch !== epoch) return;
        const name = untitledName(known, folder, kind, new Date(), kept);
        // A sheet is not named by its text: no heading, so nothing to take a name from.
        if (kind !== "sheet") awaitingTitle.current.add(joinPath(folder, name));
        // A note or a sheet opens now; a drawing, and anything offline, is
        // made as before. A note is written when somebody writes in it.
        if (kind !== "drawing" && offlineRef.current.reachability !== "offline") {
          const opened = openUnsent(folder, name, navigation, kind, kept);
          /*
            A sheet is written at once, behind the open: its header row is a
            file somebody may hand to Tex to fill ("fill this sheet") before
            typing a cell, and a sheet that existed only on this screen would
            be nothing Tex could find. The write is the editor's own first
            save, so a name taken meanwhile moves on (`retarget`) and an edit
            typed while it is out goes next, on top of its version.
          */
          if (kind === "sheet" && opened !== null) sheetToWrite.current = opened;
          return;
        }
        createNote(folder, name, kind, navigation);
      };
      // On the press, unless device storage has not been read yet; a failed read still opens the note.
      const start = (known: Listings) => {
        const names = workspaceId === null ? [] : keptNew.names(folder);
        if (names !== null) return make(known, names);
        void keptNew
          .readNames(folder)
          .then((read) => make({ ...known, ...listingsRef.current }, read))
          .catch((error: unknown) => setNotice(toFileError(error).message));
      };
      /*
        THE DESTINATION IS LOADED FIRST, AND THAT IS NOT A TIDINESS POINT.

        The name is chosen against the folder's listing, and listings are fetched
        per folder — so a destination nobody has opened reads as *empty*, and
        every untitled note made into it is called `untitled-<date>` with no
        suffix. The second one is then a name the bucket already has, and the
        server's create refuses it.

        That is not hypothetical: the quick-note link (`?quickAction=note`) files
        into `0-inbox` from a widget, on a console that has loaded the root and
        nothing else. Two captures on one day, in two launches, is the ordinary
        use of a capture widget — and before this the second was an error
        message.

        Loaded, this is one `listFiles` the console was going to make anyway when
        the create's own `refresh` ran. Unloaded and unreachable, the refusal
        surfaces through `reportRefreshFailure` rather than as a note that
        silently did not appear.
      */
      if (listings[folder] !== undefined) return start(listings);
      /*
        Except a note or a sheet, online, which does not wait for it: nothing is written
        until somebody types, the listing lands long before that, and a name
        it turns out to have taken moves on at the first save
        (`UnsentCreate.retarget`).
      */
      if (kind !== "drawing" && offlineRef.current.reachability !== "offline") {
        void refresh([folder]).catch(() => {});
        return start(listings);
      }
      void refresh([folder])
        .then(({ pages }) => start({ ...listingsRef.current, ...pages }))
        .catch(reportRefreshFailure);
    },
    [createNote, keptNew, listings, openUnsent, options.canEdit, performSave, refresh, reportRefreshFailure],
  );

  /** A note named by a link; see `createLinkedNote` on `FileBrowser`. It waits for the write, so a second press can be told from a new one. */
  const createLinkedNote = useCallback(
    async (folder: string, name: string, opened: (path: string) => void) => {
      await startCreate(folder, name, undefined, openRun.current, opened);
    },
    [startCreate],
  );

  return { createNote, createLinkedNote, createDrawing, awaitingTitle, retargeted, createUntitled };
}

export type NoteCreateValues = ReturnType<typeof useNoteCreate>;
