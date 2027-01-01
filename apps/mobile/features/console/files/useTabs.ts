import { useCallback, useEffect, useReducer, useRef } from "react";
import type { FileBrowser } from "./browser";
import type { NoteLinkOpen } from "./noteLinks";
import { emptyTabs, tabsReducer, tabsToClose, type TabsState } from "./tabs";
import { findEntry } from "./tree";
import { stopWaitingForMail } from "../mail/page/openWhenHere";

/**
 * The tab strip, wired to the file browser.
 *
 * `tabs.ts` is the model and has no idea a `FileBrowser` exists; this is the
 * thin layer that keeps the two in step. It is separate from both for the usual
 * reason — the model stays testable in plain node, and the sync rules below are
 * the part that is actually easy to get wrong.
 *
 * ## Selection is the single source of truth, in one direction
 *
 * `files.selectedPath` drives the tabs, never the other way round. Opening a
 * tab calls `files.select`, and the effect below notices the new selection and
 * opens or activates the matching tab. Wiring it both ways — a tab that also
 * sets its own active path — gives you two states that agree until they do not,
 * and the disagreement shows up as a tab strip pointing at one note while the
 * editor holds another.
 *
 * ## Why a *preview* tab is the default
 *
 * Clicking through a tree to find something would otherwise leave a tab behind
 * for every note you glanced at. So a selection opens a preview tab, which the
 * next selection replaces; typing into it pins it (`edited`), which is the
 * clearest possible statement that you meant to keep it. Same as Obsidian and
 * VS Code, and the reason it is worth the extra state.
 *
 * ## What this replaces
 *
 * `editor.ts`'s `guardLeaving` refuses to open another note while a draft is
 * unsaved, because the single editor slot would have thrown the draft away.
 * With tabs there is nowhere for the draft to go — it stays in its own tab — so
 * that refusal is now a prompt in front of a problem that no longer exists.
 * Removing it belongs to the change that is confident the drafts survive; this
 * hook is what makes that true.
 */
export function useTabs(
  files: FileBrowser,
  /**
   * Which context these tabs belong to. Changing it empties the strip.
   *
   * This was missing entirely: `useTabs` was called once, above the `[slug]`
   * segment, and nothing cleared it on a switch. Pruning could not stand in for
   * it — the rule is "a folder that is loaded and does not hold this note", and
   * a *subfolder* of the previous context is never loaded in the next one, so
   * those tabs survived indefinitely. The strip then showed note names from the
   * person's own workspace while they were inside somebody else's, which
   * is precisely what `useFileBrowser`'s reset effect exists to prevent for the
   * tree, the selection and the editor.
   *
   * `null` is the landing page, and is a context like any other here: leaving a
   * context for it must not keep the strip either.
   */
  contextKey: string | null,
  /** A phone: deleting the open note goes back to its folder, not on to another note. */
  phone = false,
): {
  state: TabsState;
  activate: (path: string) => void;
  /** Keep this tab: what "Open in new tab" means when the default is a preview. */
  pin: (path: string) => void;
  /**
   * A link in the open note was followed.
   *
   * Pinned rather than preview, and placed right of the tab it came from —
   * see `tabs.ts`. `"background"` is a ⌘-click and does not move the
   * selection at all.
   */
  follow: (path: string, mode: NoteLinkOpen) => void;
  close: (path: string) => void;
  closeOthers: (path: string) => void;
  /** Close everything after this tab, keeping it and everything before it. */
  closeToRight: (path: string) => void;
  reopen: () => void;
} {
  const [state, dispatch] = useReducer(tabsReducer, emptyTabs);

  /**
   * The path the editor is actually holding.
   *
   * Read from `editor.path` rather than `selectedPath` because selecting a
   * *folder* is a real selection with no note behind it — a folder must not
   * open a tab, and using `selectedPath` here would open one named after it.
   */
  const openPath = files.editor.path;
  const status = files.editor.status;
  /** Where each deleted note's tab was, until it is opened again. */
  const placeOf = useRef(new Map<string, number>());
  // A note lent to a folder page's side peek is not opened in a tab: the page is still the folder.
  const lent = files.beside ?? null;

  useEffect(() => {
    // `""` as well as `null`. The empty path is the bucket root, which is a
    // folder and can never be a note — `emptyEditor` uses `null` and nothing in
    // `useFileBrowser` writes `""`, but a tab opened for it is a nameless row
    // that the prune below deletes a commit later, and the flicker is the least
    // of it: with the last-tab rule added at the foot of this file, a phantom
    // tab appearing and vanishing is a *deselect* nobody asked for.
    if (openPath === null || openPath === "" || openPath === lent) return;
    // Undo of a delete: the tab goes back where it was, and is not taken by the next preview.
    const place = placeOf.current.get(openPath);
    placeOf.current.delete(openPath);
    if (place !== undefined) dispatch({ type: "opened", path: openPath, mode: "pinned", at: place });
    else dispatch({ type: "opened", path: openPath, mode: "preview" });
  }, [openPath, lent]);

  // Typing pins the tab; saving clears its dot. Both are derived from the
  // editor's own status, so there is no second definition of "dirty".
  useEffect(() => {
    if (openPath === null || openPath === lent) return;
    if (status === "dirty") dispatch({ type: "edited", path: openPath });
    if (status === "saved" || status === "clean") dispatch({ type: "saved", path: openPath });
  }, [openPath, status, lent]);

  /**
   * A renamed note keeps its tab, under its new name.
   *
   * Declared before the pruning below, and that order is the fix: the listing
   * moves to the new name in the same commit this arrives in, and pruning
   * first would drop the tab — and with it, as the only tab, the editor — for
   * a note that has only changed what it is called. After the reducer has
   * moved the tab, the prune's `removed` for the old path finds nothing.
   */
  const renamed = files.renamed ?? null;
  useEffect(() => {
    if (renamed === null) return;
    dispatch({ type: "renamed", from: renamed.from, to: renamed.to });
  }, [renamed]);

  /** This person deleted the open note: on to the next tab, or back in its folder on a phone. */
  const left = files.left ?? null;
  useEffect(() => {
    if (left === null) return;
    const place = state.tabs.findIndex((tab) => tab.path === left.path);
    if (place >= 0) placeOf.current.set(left.path, place);
    const removed = { type: "removed", path: left.path, next: !phone } as const;
    dispatch(removed);
    // Opened here, in the same step as the strip moves, so the address never passes through "nothing open".
    const next = phone
      ? left.folder === "" ? null : left.folder
      : state.activePath === left.path ? tabsReducer(state, removed).activePath : null;
    files.landed?.(next !== null && files.select(next) ? next : null);
    // Once for each delete: the rest is read as it stood on the press.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left]);

  /**
   * A note that stopped existing cannot stay open.
   *
   * Renames and deletes both arrive as "the listings changed", so this compares
   * the open tabs against what is actually loaded. It only closes a tab whose
   * folder *is* loaded and does not contain it — an unloaded folder means "we
   * have not looked", not "it is gone", and closing on that would shut every
   * tab whenever a folder collapsed.
   *
   * **The note on screen goes only when a list that held it stops holding it.**
   * One read by its address can be newer than the list: a note Tex made a
   * minute ago is not in the tree this device saved yesterday, and "not listed
   * yet" read as "deleted" closed it as it opened (2026-12-22).
   */
  const listings = files.listings;
  const editorPath = files.editor.path;
  // The open note in the trash, or being looked for after it left, stays open (`useTrashedNote`).
  const keptOpen = files.keptOpen ?? null;
  const openNoteListed = useRef<string | null>(null);
  useEffect(() => {
    if (openNoteListed.current !== editorPath) openNoteListed.current = null;
    if (editorPath !== null && findEntry(listings, editorPath) !== null) {
      openNoteListed.current = editorPath;
    }
    for (const path of tabsToClose(state.tabs, listings)) {
      if (path === editorPath && openNoteListed.current !== editorPath) continue;
      if (path === keptOpen && editorPath === keptOpen) continue;
      // Not the note a rename is carrying while the editor is still on its
      // old name: a listing that lands mid-move without it is behind, not
      // proof the note is gone. The rename settles one way or the other, and
      // the editor moves with it.
      if (renamed !== null && path === renamed.to && editorPath === renamed.from) continue;
      dispatch({ type: "removed", path });
    }
  }, [editorPath, listings, renamed, state.tabs, keptOpen]);

  /**
   * The switch itself, keyed on the context rather than on `files`.
   *
   * `files` is memoized over some thirty dependencies, so it is stable across a
   * bare re-render — but it changes on any listing, editor, selection, clipboard
   * or notice change, none of which is a context switch. The context id is the
   * only thing that means what this effect needs.
   *
   * The ref is seeded with the *initial* `contextKey`, so the equality check is
   * what stops a reset **on mount**: the effect runs there too, and the `opened`
   * effect above has already filled the strip by then. No caller produces a
   * mount with a note open today — `ConsoleRoute` has no note path and
   * `useFileBrowser` starts at `emptyEditor` — but a hook must not rest on the
   * timing of its only caller, and the check is held by a test either way.
   *
   * **The declaration order is a measured trade, not tidiness.** A render that
   * both switched context and opened a note in one commit would open the tab and
   * then have this wipe it, since `opened` never re-runs on an unchanged
   * `[openPath]`. Declaring this effect before `opened` fixes that — and takes
   * the check above from one failing test to zero, because a reset that runs
   * before anything filled the strip is a no-op at mount either way. Nothing
   * reaches the latent bug today (`useFileBrowser` nulls the editor on the same
   * key), so the order stays: a tested guard beats an untestable one closing an
   * unreachable path.
   */
  const openContext = useRef(contextKey);
  useEffect(() => {
    if (openContext.current === contextKey) return;
    // Moving the ref forward is what makes the NEXT switch fire. Pinned at the
    // first key, A->B resets and B->A does not — which is this file's own bug
    // back, on the most ordinary navigation a context rail produces.
    openContext.current = contextKey;
    placeOf.current.clear();
    dispatch({ type: "reset" });
  }, [contextKey]);

  /**
   * Move the editor first, and the strip only if it went.
   *
   * This dispatched *then* selected, and `select` refuses while the open note
   * has unsaved changes — so the strip highlighted the tab you pressed while
   * the editor still held the old one, and the effect below re-fired the same
   * refusal on every render. That is the desync the effect's own comment says
   * "this hook's one-direction rule exists to prevent", arriving through the
   * one call that skipped the rule.
   *
   * `select` reports the guard's answer rather than this asking `guardLeaving`
   * itself: the refusal also sets the notice that explains it, and two places
   * deciding "may I leave this note" is how they come to disagree.
   */
  const activate = useCallback(
    (path: string) => {
      // The tab already open changes nothing that would end a wait for Mail, and it is the later choice.
      stopWaitingForMail();
      if (files.select(path)) dispatch({ type: "activated", path });
    },
    [files],
  );

  const close = useCallback(
    (path: string) => {
      dispatch({ type: "closed", path });
    },
    [],
  );

  const closeOthers = useCallback((path: string) => {
    dispatch({ type: "closedOthers", path });
  }, []);

  const closeToRight = useCallback((path: string) => {
    dispatch({ type: "closedToRight", path });
  }, []);

  const reopen = useCallback(() => dispatch({ type: "reopened" }), []);

  /**
   * "Open in new tab".
   *
   * The selection effect above will open this path as a *preview* tab, which
   * the next click would replace — so pinning is what makes the menu item mean
   * anything different from a plain open. Dispatched after the open rather than
   * instead of it, because the reducer treats a pin of an unopened path as a
   * no-op by design.
   */
  const pin = useCallback((path: string) => {
    dispatch({ type: "opened", path, mode: "pinned" });
    dispatch({ type: "pinned", path });
  }, []);

  /**
   * Following a link, which is the one open that is neither a preview nor an
   * append.
   *
   * **Pinned**, because a followed link is a destination rather than a glance:
   * a preview tab would be replaced by the next thing opened, so walking three
   * links deep and pressing back twice would find the tabs gone. **Right of
   * the source tab**, because the note you were reading and the note it sent
   * you to are one train of thought.
   *
   * The dispatch happens while `state.activePath` is still the *source* note,
   * which is what makes `"afterActive"` mean what it says. `select` runs first
   * and its answer is honoured: the unsaved-draft guard can refuse, and a
   * refusal must not leave a tab in the strip for a note the editor never
   * opened. A background open never asks, because it never leaves the note
   * the guard is protecting.
   */
  const follow = useCallback(
    (path: string, mode: NoteLinkOpen) => {
      if (mode === "background") {
        dispatch({ type: "opened", path, mode: "pinned", at: "afterActive", activate: false });
        return;
      }
      if (!files.select(path)) return;
      dispatch({ type: "opened", path, mode: "pinned", at: "afterActive" });
    },
    [files],
  );

  /**
   * Closing the active tab has to move the editor, not just the strip.
   *
   * The reducer already picks the neighbour; this follows it. Without it the
   * strip highlights one note while the editor still holds the closed one,
   * which is the exact desync this hook's one-direction rule exists to prevent.
   */
  const active = state.activePath;
  /**
   * The tab that was active before this change, and whether the strip still
   * holds it. Only a close of the note **on screen** moves the editor: a
   * folder page opens no tab, so the last note's tab stays the active one
   * underneath it, and deleting that note from the folder's rows used to open
   * the neighbouring note over the folder (and push its address) for a tab
   * nobody was looking at.
   */
  const previous = useRef(active);
  useEffect(() => {
    const was = previous.current;
    previous.current = active;
    const wentAway = was !== null && !state.tabs.some((tab) => tab.path === was);
    if (wentAway && was !== files.editor.path) return;
    if (active === null || active === files.editor.path) return;
    /*
      Not while the editor is on its way there. A tab renamed on the press
      names a path the bucket does not have until the move lands, and the
      editor stays on the old one until then (`useRowCommands.rename`);
      selecting it now reads a note that is not there yet — "That file does
      not exist" over the page somebody was renaming. The rename's own
      `select` follows it once it lands, which is also why a selection
      already moving to the tab is left alone.
    */
    if (active === files.selectedPath) return;
    if (renamed !== null && renamed.to === active && renamed.from === files.editor.path) return;
    files.select(active);
    // `files.select` is stable enough to leave out; re-running on every browser
    // identity change would fight the selection it just made.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  /**
   * Closing the **last** tab has to move the editor too, and did not.
   *
   * `without` leaves `activePath` null when nothing is left, and the effect
   * above only follows a non-null one — so ⌘W on the last tab, or the × on the
   * last row of the mobile switcher this predates, emptied the strip and left
   * the note sitting in the editor. The control ran, the chrome updated, and
   * the thing it claimed to close was still on screen. "How do you close a note
   * here" was the honest question.
   *
   * Guarded on the *transition* rather than on `length === 0`, which is also
   * true at mount and on every render before anything opens. A cold load with
   * `?note=` in the URL puts a note in the editor before the strip has caught
   * up (`useNoteAddress`), and an ungated deselect would throw that away — the
   * bug wearing its own fix's clothes.
   *
   * A context switch reaches this too, through `reset`, and `deselect` there is
   * a no-op that costs nothing: `useFileBrowser` clears the selection on the
   * same key, in the same commit.
   */
  const hadTabs = useRef<readonly string[]>([]);
  useEffect(() => {
    const had = hadTabs.current;
    hadTabs.current = state.tabs.map((tab) => tab.path);
    /*
      Only when the last tab was the note on screen. A folder page opens no
      tab, so the strip can empty under one — the last note opened before it
      deleted from the folder's own rows — and deselecting then threw the
      person out of the folder to the context's root, replacing the folder's
      address with the root's (Dev2, 2026-10-14; `trashedFromFolderPage.test.ts`).
    */
    const editorPath = files.editor.path;
    if (state.tabs.length === 0 && had.length > 0 && editorPath !== null && had.includes(editorPath)) files.deselect();
    /*
      Keyed on the strip, not on the browser's identity (same reason as
      above), and on the strip rather than its count: a preview tab replaced
      by the next note keeps the count and changes which note the last tab is.
    */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.tabs]);

  return { state, activate, pin, follow, close, closeOthers, closeToRight, reopen };
}
