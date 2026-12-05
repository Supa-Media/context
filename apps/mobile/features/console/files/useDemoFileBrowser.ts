/**
 * The read-only file browser on the landing page.
 *
 * The same components as the real console, driven by literals instead of a
 * bucket — so the marketing page is the product, not a screenshot of it. The
 * tree expands and notes open, because those are honest; **nothing here can
 * act**. `canEdit` is false and every mutating method is a no-op the UI never
 * renders a control for, which is the same rule `useDemoConsoleData` already
 * applies to Revoke: a visitor is never offered a button that would lie.
 *
 * The trees themselves live in `placeholderData.ts` — one per demo context,
 * with the material and the reasoning behind it documented there. This module
 * is the wiring, and the wiring's one real job is that **switching context
 * resets everything**: the tree, what is expanded, what is selected, and the
 * open note. A console that kept `1-projects/summer-sing-2026.md` open while you moved
 * to a context with no such file would be showing one context's note under
 * another context's name.
 */

import { useCallback, useEffect, useMemo, useReducer, useState } from "react";
import { isEncryptedNote } from "../encryption/envelope";
import { demoTreeFor, type DemoContextTree } from "../placeholderData";
import type { FileBrowser } from "./browser";
import { editorReducer, emptyEditor } from "./editor";
import { knownNotePaths } from "./paths";
import { shownIcon } from "./folderIcons";
import { archiveFolder, inboxFolder, loadedJobs, loadedTwins, projectsFolder, areasFolder, websiteFolder, dataFolder } from "./jobIcons/folderJobs";
import { setJobFoldersNow } from "./jobIcons/jobFoldersNow";
import { jobIconMarker, twinIconMarker } from "./jobIcons/marker";
import type { OpenNote } from "./types";

/** The note at a path in this tree, or `null` when it is a folder. */
export function demoNote(tree: DemoContextTree, path: string): OpenNote | null {
  const text = tree.notes[path];
  if (text === undefined) return null;
  const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  const entry = tree.listings[parent]?.entries.find((candidate) => candidate.path === path) ?? null;
  return {
    path,
    text,
    etag: "demo",
    visibility: entry?.visibility ?? "private",
    inherited: entry?.inherited ?? "private",
    exception: entry?.exception ?? false,
    // `readOnly` means "this *file* cannot be edited by anyone" — it is only
    // ever `privacy.md`, which is generated. That the demo cannot edit
    // anything is a different fact, carried by `canEdit`, and conflating the
    // two put the manifest's explainer on top of every note here.
    readOnly: entry?.readOnly ?? false,
    // Every real read path (`fileOps.readFile`, the gateway's `read_note`)
    // answers this from the stored bytes, never from a flag carried
    // separately — `docs/decisions/encryption.md`'s "whether a write is
    // encrypted is decided by the stored object" applies just as much to a
    // read. Without this, a note this demo's own encryption fixture just
    // wrote as ciphertext reopened reporting `encrypted: undefined`, which
    // `editorReducer` reads as `false` — a locked note the console would
    // have shown as an ordinary, editable one.
    encrypted: isEncryptedNote(text),
  };
}

const noop = () => {};

export function useDemoFileBrowser(contextId: string | null): FileBrowser {
  return useStaticFileBrowser(demoTreeFor(contextId), contextId);
}

/**
 * The same read-only browser over any fixed tree — the homepage builds one from
 * a website's pages. `tree` must keep its identity while it means the same
 * thing: a new object resets what is expanded and open, as a context switch does.
 */
export function useStaticFileBrowser(tree: DemoContextTree, contextId: string | null): FileBrowser {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(tree.defaultExpanded),
  );
  const [selectedPath, setSelectedPath] = useState<string | null>(tree.defaultSelection);
  const [editor, dispatch] = useReducer(editorReducer, emptyEditor, () => {
    const note = demoNote(tree, tree.defaultSelection);
    return note === null ? emptyEditor : editorReducer(emptyEditor, { type: "opened", note });
  });

  const select = useCallback(
    (path: string): boolean => {
      setSelectedPath(path);
      const note = demoNote(tree, path);
      // A folder has no body, so the pane shows its summary instead of an editor.
      if (note === null) dispatch({ type: "closed" });
      else dispatch({ type: "opened", note });
      // Always allowed: the demo cannot edit, so there is never a draft to guard.
      return true;
    },
    [tree],
  );

  /**
   * Close what is open. `select`'s inverse, and honest here for the same reason
   * `select` is always allowed: the demo cannot edit, so there is never a draft
   * for a guard to refuse over.
   */
  const deselect = useCallback((): boolean => {
    setSelectedPath(null);
    dispatch({ type: "closed" });
    return true;
  }, []);

  const collapseAll = useCallback(() => setExpanded(new Set<string>()), []);

  const toggleFolder = useCallback((path: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  // Switching context means a different bucket, so nothing about the old one
  // survives it. `useFileBrowser` does exactly this against a real workspace
  // id; the demo has to behave the same way or the landing page would be
  // demonstrating a bug.
  useEffect(() => {
    setExpanded(new Set(tree.defaultExpanded));
    setSelectedPath(tree.defaultSelection);
    const note = demoNote(tree, tree.defaultSelection);
    if (note === null) dispatch({ type: "closed" });
    else dispatch({ type: "opened", note });
  }, [tree]);

  const jobs = useMemo(() => {
    // As the real console does (`useFolderJobs`): the folder page and a note's chips read where Projects is from here.
    setJobFoldersNow({
      inbox: inboxFolder(tree.listings),
      projects: projectsFolder(tree.listings),
      areas: areasFolder(tree.listings),
      archive: archiveFolder(tree.listings),
      website: websiteFolder(tree.listings),
      data: dataFolder(tree.listings),
    });
    return loadedJobs(tree.listings);
  }, [tree]);
  const twins = useMemo(() => loadedTwins(tree.listings), [tree]);

  return useMemo(
    () => ({
      canEdit: false,
      /*
        The landing page has no Convex identity, so a form drawn in the demo says
        so instead of offering a button that fails. "An absent capability is
        reported, never faked."
      */
      submitForm: async () => ({ ok: false, message: "Sign in to send a response." }),
      /*
        No bucket behind this one, so there are no bytes to hand over and no
        paste to accept. `null` and a sentence rather than a pretend success:
        "an absent capability is reported, never faked".
      */
      loadImage: async () => null,
      say: () => {},
      storeImage: async () => ({ error: "Sign in to add an image." }),
      readFormResponses: async () => ({ ok: false, message: "Sign in to read responses." }),
      voteForm: async () => ({ ok: false, message: "Sign in to vote." }),
      updateFormResponse: async () => ({ ok: false, message: "Sign in to edit responses." }),
      retractFormResponse: async () => ({ ok: false, message: "Sign in to delete responses." }),
      readOnlyReason: tree.readOnlyReason,
      /*
        The demo tree is built synchronously from literals, so this browser is
        never one commit behind the context it is showing — there is no async
        reset to wait for. Answering with the id it was given is therefore the
        truth here, not a stub.
      */
      contextId,
      loading: false,
      busy: false,
      listings: tree.listings,
      expanded,
      toggleFolder,
      collapseAll,
      selectedPath,
      /*
        Nothing reads it here: the demo has no URL to address and no console
        layout above it, so there is no second history to keep in step. Fixed
        rather than counted, so the stub cannot start looking like a source of
        navigations it does not have.
      */
      navigations: 0,
      // Nothing is ever in flight here: the demo's notes are in the bundle.
      opening: null,
      select,
      deselect,
      /*
        The landing page has no bucket to search. It rejects rather than
        answering `{ hits: [] }`, because an empty answer is a claim about
        somebody's notes and this console has never looked at any.
      */
      search: async () => {
        throw new Error("This console cannot search.");
      },
      openSearchResult: () => {},
      editor,
      setDraft: noop,
      setCollaborationOwned: noop,
      setCollaborationDraft: noop,
      setCollaborationState: noop,
      save: noop,
      // The demo console has no gateway, so no room, so nothing outside it
      // ever writes the note it is showing.
      onExternalWrite: noop,
      // No gateway, so no room to tell, so nothing ever subscribes.
      onSaved: () => () => {},
      // A picture of the console, with no bucket behind it: there is never
      // anything pending, so the honest answer is "nothing was written".
      flushAutosave: () => false,
      // No bucket and no offline layer either, so there is never a local
      // draft, a queued write or a cached body to drop — the demo's own
      // `select` note above says the same about a draft to guard.
      discardLocalCopies: noop,
      encryptedElsewhere: noop,
      useTheirs: noop,
      keepMine: noop,
      // No bucket, so no second writer and never a conflict to resolve.
      conflict: null,
      resolveWith: noop,
      discard: noop,
      notice: null,
      dismissNotice: noop,
      // Nothing on the landing page mutates anything, so nothing there has an
      // inverse to offer. Empty rather than absent, because it is a required
      // member of the interface — see `browser.ts` on inert methods.
      toasts: [],
      dismissToast: noop,
      clipboard: null,
      copy: noop,
      cut: noop,
      paste: noop,
      copyTo: noop,
      createNote: noop,
      createDrawing: noop,
      createFolder: noop,
      createUntitled: noop,
      rename: noop,
      move: noop,
      /*
        No other context to move into, and that is the truth on the landing
        page rather than a stub: the demo console is one literal bucket with
        nobody signed in. An empty list is what keeps "Move to…" showing only
        the folders it can actually reach — see `MovePicker`.
      */
      moveDestinations: [],
      destinationFolders: async () => ({ folders: [], truncated: false }),
      moveToContext: noop,
      contextMoves: [],
      resumeContextMove: noop,
      dismissContextMove: noop,
      duplicate: noop,
      download: noop,
      archive: noop,
      destroy: noop,
      moveMany: noop,
      copyManyTo: noop,
      archiveMany: noop,
      restoreMany: noop,
      destroyMany: noop,
      setVisibility: noop,
      // The demo presses nothing: sharing with a group writes a real rule.
      shareWithGroup: () => {},
      setScope: noop,
      openLinkPaths: new Set<string>(),
      // The demo tree is built synchronously and whole — every note in it is
      // in `tree.listings` from the start, unlike a real browser where a
      // folder loads on expansion — so `knownNotePaths` alone is already the
      // complete answer and there is no docmap to merge in.
      linkPaths: knownNotePaths(tree.listings),
      // The icons the tree came with (a homepage scene names some); nothing here can set one.
      // A built-in folder draws its job's icon, as in the real console (`useFolderJobs`).
      iconOf: (path: string) => {
        const job = jobs.get(path);
        if (job !== undefined) return jobIconMarker(job, path.includes("/"));
        const twin = twins.get(path);
        return (twin === undefined ? null : twinIconMarker(twin)) ?? shownIcon(tree.icons ?? {}, path);
      },
      setIcon: async () => {},
      // The landing page has no bucket to add a folder to; its sheet is never offered.
      addBuiltInFolder: async () => {
        throw new Error("The landing page cannot add folders.");
      },
      canSetVisibility: false,
      // No bucket behind this surface, so a Download would do nothing.
      canDownload: false,
      // The landing page's console cannot share, and `shares` is `undefined`
      // rather than `[]` for the reason `browser.ts` gives: `[]` means "nobody
      // has access", which is a different claim from "this console never asked".
      canShare: false,
      shares: undefined,
      share: noop,
      revokeShare: noop,
      // The landing demo has no server. `ShareDialog` draws the short-link
      // block only where a real one is wired, so this is never reached — and
      // it answers `false` rather than `true` so that a future caller that
      // did reach it would show the field keeping what was typed, which is
      // the honest outcome of a claim that did not happen.
      setShareSlug: async () => false,
      setShareCollecting: async () => false,
      /*
        The landing page's console has no bucket and no clipboard promise to
        make. `false` is the honest answer and the one the dialog reads: it
        stays open and says nothing was copied, rather than claiming a link.
      */
      copyShareLink: async () => ({ ok: false, message: null }),
      setSharePreviewTitle: noop,
      // The demo tree is built whole, synchronously, from literals — every
      // folder's listing is already in `tree.listings` before anything reads
      // it, unlike a real browser where a folder loads on expansion. So there
      // is nothing to fetch: a demo consumer of `ensureListing` finds its
      // answer already sitting in `listings`, the same as `linkPaths` above.
      ensureListing: noop,
      readRaw: async (path: string) => {
        const text = tree.notes[path];
        return text === undefined ? null : { text, etag: "demo" };
      },
    }),
    [
      collapseAll,
      contextId,
      deselect,
      editor,
      expanded,
      jobs,
      select,
      selectedPath,
      toggleFolder,
      tree,
    ],
  );
}
