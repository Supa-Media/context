import { useCallback, useMemo, useState } from "react";
import { cloudIdOf } from "../../cloudId";
import { useWindowDimensions } from "react-native";
import { densityFor } from "../../../app/frame";
import { isApplePlatform } from "../../../design/applePlatform";
import { writeClipboard } from "../../../design/clipboard";
import { runMenuAction, type ActionContext, type Dialog } from "../../files/actions";
import { bulkActions } from "../../files/bulkActions";
import type { FileBrowser } from "../../files/browser";
import { itemsFor, type MenuTarget } from "../../files/menu";
import { ancestorsOf, baseName, folderLabel, parentPath } from "../../files/paths";
import { canDrop as verdictFor, type DragSource } from "../../files/dnd";
import type { FolderDrag, FolderMenu } from "../../files/FolderView";
import { findEntry, treeRowFor, type TreeRow } from "../../files/tree";
import type { FileEntry } from "../../files/types";
import type { ConsoleData, selectedContext } from "../../types";
import type { FolderMenuState } from "./folderMenuState";
import { useBrowseEncryption } from "./useBrowseEncryption";
import { useHomePlaces } from "../../home/useHomePlaces";
import { useHomeAsk } from "../../home/useHomeAsk";
import { useHomeOnce } from "../../home/useHomeOnce";
import { useHomeSource } from "../../home/useHomeSource";
import { visibilityTierForRole } from "../../visibility";
import { useMacNotePaths } from "../../home/useMacNotePaths";
import { bulkTagTargets, folderTagTarget, listedIn } from "../../home/folderTags";
import { useFolderLists } from "../../../offline/useFolderLists";
import { workspaceSortNow } from "../../files/listingOrder";
import { folderMenuFacts } from "../../files/menuBuiltIn";

/** Select mode asked for on a folder page: from its •••, or from a row's hold with that row picked. */
export interface SelectAsk {
  folder: string;
  path?: string;
}

/**
 * The folder listing's right-click menu, the dialogs it leads to, and dragging
 * rows out of a listing — the state and the commands together, so
 * `react-hooks` can see the setters the commands call are stable.
 *
 * The note-encryption hooks and the pane's density have always run between
 * this state and these commands, so they are called from here, at that same
 * point, and handed back.
 */
export function useFolderListing({
  files,
  contextLabel,
  settled,
  current,
  data,
  onShare,
}: {
  files: FileBrowser;
  contextLabel: string;
  settled: boolean;
  current: ReturnType<typeof selectedContext>;
  data: ConsoleData;
  /** Opens the pane's own share sheet, with who has access, for the selected path. */
  onShare?: (path: string) => void;
}) {
  /* ------------------------------------------------------------------ */
  /*                   the folder listing's right-click                  */
  /* ------------------------------------------------------------------ */

  /**
   * The menu `FolderView` raises, and the dialogs it leads to.
   *
   * This pane owns both because `FolderView` is a drawing of a folder and
   * knows nothing about a `FileBrowser` — the same split `Explorer` makes with
   * `FileTree`. What was here before was nothing at all: the listing bound no
   * pointer gesture, so a right-click on the largest surface in the console
   * reached the document and opened the *browser's* menu over somebody's notes.
   */
  const [folderMenu, setFolderMenu] = useState<FolderMenuState>(null);
  const [folderDialog, setFolderDialog] = useState<Dialog>(null);
  /**
   * What is being dragged out of the listing, and what it is over.
   *
   * The tree has had this since `dnd.ts` was written; a folder *page* had
   * nothing, so a folder you could reorganise by dragging while it was a row
   * in the sidebar went inert the moment you opened it — and on a phone, where
   * there is no sidebar at all, there was no drag anywhere.
   *
   * Held here rather than in `FolderView` for the reason its menu is: the
   * component draws a folder and knows nothing about a `FileBrowser`. The
   * state is the same pair `Explorer` keeps, and the verdict comes from the
   * same `dnd.ts` call, so a drop the tree refuses is refused identically
   * here.
   */
  const [folderDragSource, setFolderDrag] = useState<DragSource | null>(null);
  const [folderDropTarget, setFolderDropTarget] = useState<string | null>(null);

  const encryption = useBrowseEncryption({ settled, current, data, files });

  /*
    The note runs to the edges of the glass on a phone, and the padding that
    used to sit here belongs to the document instead — see `NoteEditor`. A
    16pt frame around a note *plus* the note's own reading margin is 36pt of
    gutter on a 390pt screen, and it is what made the measure wrap every six
    words in the before shot.
  */
  const compact = densityFor(useWindowDimensions().width) === "compact";

  /*
    The person's own pins and opens, for the phone's Home and for "Pin to
    Home" in these menus. A phone only, and never the homepage's visitor, who
    has no account to keep them on.
  */
  const places = useHomePlaces(
    cloudIdOf(current),
    compact && data.visitor === undefined && current?.role !== undefined,
    visibilityTierForRole(current?.role),
  );
  // Every note and folder in this workspace, for Home, a folder page's counts and New folder's picker: a phone only.
  const { paths: macPaths, retry: retryNotes, asking: askingNotes } = useMacNotePaths(files, compact && files.onAMac === true);
  const homeAsk = useHomeAsk({
    names: files.deviceNames, listings: files.listings, places, entries: data.activity?.entries,
    tagged: folderDialog?.kind === "tags" || folderDialog?.kind === "tagsMany",
    held: folderMenu?.hold === true && folderMenu.target.kind === "row" && folderMenu.target.row.kind === "folder" ? folderMenu.target.row.path : undefined,
  });
  const read = useHomeSource(compact ? cloudIdOf(current) ?? undefined : null, current?.role, files.listings, macPaths, homeAsk);
  const listed = useHomeOnce(data.selectedContextId ?? "", read, places, data.activity?.loaded ?? true);
  const homeSource = useMemo(() => (retryNotes === undefined ? listed : { ...listed, retry: retryNotes, asking: askingNotes }), [listed, retryNotes, askingNotes]);
  // Where a folder page and a folder list read and write notes: this device's copy. The homepage brings its own.
  const local = data.folderLists;
  const device = useFolderLists(local === undefined ? cloudIdOf(current) : undefined, current?.role);
  const folderLists = local ?? device;
  /**
   * A folder's Tags sheet writes the folder's front note (board 14). Empty
   * tags on a note that would have to be made write nothing: there is no
   * `overview.md` worth creating to say "no tags".
   */
  const setProperties = folderLists?.setProperties;
  const saveTags = useMemo(
    () =>
      setProperties === undefined
        ? undefined
        : async (path: string, tags: readonly string[], create: boolean) => {
            if (create && tags.length === 0) return null;
            return setProperties(path, [["tags", tags.length === 0 ? null : [...tags]]], create ? { create: true } : undefined);
          },
    [setProperties],
  );
  /**
   * "Select notes" from a folder page's ••• (board 16): which folder asked,
   * until its page has entered select mode and taken the ask.
   */
  const [selectAsked, setSelectAsked] = useState<SelectAsk | null>(null);
  const takeSelect = useCallback(() => setSelectAsked(null), []);
  const togglePin = places.togglePin;
  const setPin = places.setPin;
  const pinnedPaths = places.pins;
  const isPinned = useCallback(
    (path: string) => pinnedPaths.some((pin) => pin.path === path),
    [pinnedPaths],
  );

  /**
   * Build the menu for one target, or decline.
   *
   * Returns whether it opened — `rightClick.web.ts` suppresses the browser's
   * own menu only on a `true`, so an empty list here leaves the platform menu
   * alone rather than eating the gesture and showing nothing.
   */
  const homeNotes = homeSource.notes;
  const homeFolders = homeSource.folders;
  const itemsOf = useCallback(
    (target: MenuTarget) => {
      // A phone's own folder page, for someone who may change it: its Tags and Select notes (boards 14 and 16).
      const pageOnPhone = target.kind === "page" && compact && files.canEdit;
      return itemsFor({
        target,
        canEdit: files.canEdit,
        canSetVisibility: files.canSetVisibility,
        // Offered here exactly as it is in the tree: downloading is a read of
        // the row you right-clicked, so it needs none of the per-note state
        // the share dialog below does.
        canDownload: files.canDownload,
        /*
          Deliberately false, and this is the one item the listing offers less
          of than the tree does.

          Sharing a note opens a dialog about *that note's* access, and the
          members, groups and removal routes it needs are assembled in this
          pane for the **selected** note — a row you have right-clicked in a
          listing is not that. `ExplorerDialogs` would happily draw the dialog
          without them, and a share sheet that cannot show who currently has
          access is worse than no share sheet in a product where `team` means
          named people. So the item is absent rather than half-working, and
          sharing stays where it already is: open the note, use the frame's
          own share control.

          The one exception is that control itself: a phone's folder page is
          the selected folder, its ••• under the title is the only one on the
          screen (board 15), and its Share opens the pane's full sheet through
          `onShare` rather than the listing's bare dialog.
        */
        canShare:
          onShare !== undefined &&
          files.canShare &&
          ((pageOnPhone && target.row.path === files.selectedPath) ||
            // A phone row's hold (the owner's board, 2026-10-16): Share opens
            // the row first, so the sheet is about the selected path as it
            // must be, and then the pane's full sheet over it.
            (compact && target.kind === "row")),
        clipboard: files.clipboard,
        // The root's names, each folder's job and its place among its siblings (`menuBuiltIn.ts`).
        ...folderMenuFacts(files, workspaceSortNow()),
        /*
          The `touch` arm's first real caller, and exactly what it was kept for.

          This pane *is* the phone's browse surface — there is no file tree at
          compact density (`frame.ts`) and no tab strip either — so a menu here
          must print no keyboard chords and must not offer "Open in new tab".
          A phone browser raises `contextmenu` on a long press, so the gesture
          genuinely arrives; without this it would arrive at a pointer menu.
        */
        platform: compact ? "touch" : "web",
        apple: isApplePlatform(),
        ...(togglePin === null ? {} : { pinned: isPinned }),
        // What the row would be visible to with no setting of its own, so
        // "use the folder's setting" can say what it means.
        ...(target.kind === "row" || target.kind === "page"
          ? { inherited: findEntry(files.listings, target.row.path)?.inherited }
          : {}),
        ...(pageOnPhone && saveTags !== undefined
          ? { tagsOf: (path: string) => folderTagTarget(path, homeNotes, listedIn(files.listings, path, files.deviceNames?.paths))?.tags ?? null }
          : {}),
        // Nothing to pick in an empty folder.
        ...(pageOnPhone && (files.listings[target.row.path]?.entries.length ?? 0) > 0 ? { selectable: true } : {}),
      });
    },
    [files, compact, togglePin, isPinned, saveTags, homeNotes, onShare],
  );
  const openFolderTarget = useCallback(
    (target: MenuTarget, title: string, anchor: { x: number; y: number }) => {
      const items = itemsOf(target);
      if (items.length === 0) return false;
      // A row's hold on a phone is Apple Notes' lifted preview (`HoldMenu.tsx`).
      setFolderMenu({ target, title, anchor, items, ...(compact && target.kind === "row" ? { hold: true } : {}) });
      return true;
    },
    [itemsOf, compact],
  );

  /**
   * The dispatcher's world for this pane.
   *
   * No `openPinned`, no `reveal`, no `closeTabs`: the tab strip and the file
   * tree are other regions, and `menu.ts` withholds every item that would need
   * one. `runMenuAction` degrades rather than throwing if that ever stops being
   * true, and `menuActions.test.ts` holds it to that.
   */
  const menuActions = useMemo<ActionContext>(
    () => ({
      files,
      contextLabel,
      select: files.select,
      setDialog: (dialog) => {
        if (dialog?.kind !== "share" || onShare === undefined) return setFolderDialog(dialog);
        // The pane's sheet is about the selected path only, so a row shared
        // from its hold menu is opened first.
        if (dialog.path !== files.selectedPath) files.select(dialog.path);
        onShare(dialog.path);
      },
      writeClipboard: (text) => void writeClipboard(text),
      /**
       * Put the tree on a folder: open every ancestor, then select it.
       *
       * `toggleFolder` *toggles*, so an ancestor that is already open would be
       * closed by a blind call — the check is what makes this "reveal" rather
       * than "flip everything on the way down". `ancestorsOf` owns the path
       * arithmetic, as it does for every other caller.
       *
       * Select last, so the row it lands on is one the tree has been told to
       * draw.
       */
      reveal: (path) => {
        for (const ancestor of ancestorsOf(path)) {
          if (!files.expanded.has(ancestor)) files.toggleFolder(ancestor);
        }
        files.select(path);
      },
      inheritedOf: (path) => findEntry(files.listings, path)?.inherited ?? "private",
      ...(togglePin === null ? {} : { togglePin }),
      startSelect: (folder) => setSelectAsked({ folder }),
    }),
    [files, contextLabel, togglePin, onShare],
  );

  /**
   * Right-click on a breadcrumb segment.
   *
   * The fastest route to a parent folder's verbs, and it offered none of them.
   * Same menu the tree gives that folder, minus what you must not do to the
   * ground you are standing on — see `crumbItems` in `menu.ts`.
   */
  const openCrumbMenu = useCallback(
    (folder: string, anchor: { x: number; y: number }) =>
      openFolderTarget(
        { kind: "crumb", folder },
        // Titled the way the crumb it opened from is drawn — see `crumbsFor`.
        folderLabel(baseName(folder)) || contextLabel,
        anchor,
      ),
    [openFolderTarget, contextLabel],
  );

  /**
   * The ••• on a phone's folder page (board 08): everything this folder's own
   * row offers in the tree, Pin to Home included, for the folder you stand in.
   */
  const openFolderActions = useCallback(
    (folder: string, anchor: { x: number; y: number }) => {
      // Home is the workspace's top, which has no entry of its own to find.
      const top = files.listings[""]?.folderDefault ?? "private";
      const entry: FileEntry | null | undefined =
        folder === ""
          ? { kind: "folder", path: "", name: "", visibility: top, inherited: top, exception: false, readOnly: false }
          : findEntry(files.listings, folder);
      if (entry == null) return false;
      const row = treeRowFor(entry, files.listings[parentPath(folder)]?.folderDefault ?? "private");
      // The folder you are standing in, so the sheet is the page's, not a row's (board 08).
      return openFolderTarget({ kind: "page", row }, folder === "" ? "Home" : folderLabel(baseName(folder)), anchor);
    },
    [openFolderTarget, files.listings],
  );

  /** The tree's multi-selection menu, over rows picked on `folder`'s page. */
  const selectionMenu = useCallback(
    (folder: string, entries: readonly FileEntry[], anchor: { x: number; y: number }) => {
      const folderDefault = files.listings[folder]?.folderDefault ?? "private";
      const rows = entries.map((entry) => treeRowFor(entry, folderDefault));
      return openFolderTarget(
        { kind: "selection", rows },
        rows.length === 1 ? folderLabel(baseName(entries[0]!.path)) : `${rows.length} items`,
        anchor,
      );
    },
    [openFolderTarget, files.listings],
  );

  /**
   * The pair of handlers one folder's listing needs.
   *
   * Built per folder rather than once, because "where does a new note go" is
   * the folder being *drawn* — the landing page draws the root, a selected
   * folder draws itself, and a single shared handler would have to guess which.
   */
  const folderMenuFor = useCallback(
    (folder: string): FolderMenu => ({
      onRow: (entry, anchor) => {
        // The listing's own default, so the row's marker — which is what
        // `menu.ts` reads to decide which visibility is in force — is the same
        // one the tree would have computed for it.
        const row = treeRowFor(entry, files.listings[folder]?.folderDefault ?? "private");
        // Named the way the row it came out of is — see `openMenu` in
        // `Explorer.tsx`, which titles the tree's own menu the same way.
        return openFolderTarget(
          { kind: "row", row },
          folderLabel(baseName(entry.path)),
          anchor,
        );
      },
      onBackground: (anchor) =>
        openFolderTarget(
          { kind: "background", folder },
          folderLabel(baseName(folder)) || contextLabel,
          anchor,
        ),
      /*
        The phone's select mode (`files/folderSelect.tsx`): the tree's own
        multi-selection menu, over the rows picked on this page. Same
        `menu.ts` target, same `runMenuAction` on the way out, so a phone is
        offered exactly what a pointer's ⌘-click selection is.
      */
      onSelection: (entries, anchor) => selectionMenu(folder, entries, anchor),
      /*
        Board 16: the picked rows' Move, Tags, Pin and Archive on the bottom
        bar, for someone who may change them. The same selection target as
        More, so neither offers what the other would refuse.
      */
      ...(compact && files.canEdit
        ? {
            bulk: (entries: readonly FileEntry[]) => {
              const folderDefault = files.listings[folder]?.folderDefault ?? "private";
              const target: MenuTarget = {
                kind: "selection",
                rows: entries.map((entry) => treeRowFor(entry, folderDefault)),
              };
              return bulkActions({
                entries,
                offered: new Set(itemsOf(target).map((item) => item.id)),
                run: (id) => runMenuAction(id, target, menuActions),
                // Only where one of them has tags this device knows, so the sheet never opens on nothing.
                ...(saveTags === undefined ||
                bulkTagTargets(entries.map((entry) => entry.path), homeNotes, homeFolders, (at) =>
                  listedIn(files.listings, at, files.deviceNames?.paths),
                ).length === 0
                  ? {}
                  : { tags: () => setFolderDialog({ kind: "tagsMany", paths: entries.map((entry) => entry.path) }) }),
                ...(setPin === null ? {} : { setPin }),
                isPinned,
                say: files.say,
                more: (anchor) => void selectionMenu(folder, entries, anchor),
              });
            },
          }
        : {}),
    }),
    [
      files,
      contextLabel,
      compact,
      itemsOf,
      menuActions,
      saveTags,
      setPin,
      isPinned,
      selectionMenu,
      openFolderTarget,
      homeNotes,
      homeFolders,
    ],
  );

  /**
   * Picking a row up out of a listing and dropping it on another.
   *
   * Built once rather than per folder, unlike `folderMenuFor`: a drag carries
   * its source with it and every rule below is asked of the *row*, so there is
   * nothing here that depends on which folder is being drawn.
   *
   * What is deliberately the same as the tree:
   *
   *  - **The verdict.** `dnd.ts`'s `canDrop` decides, over `files.listings`,
   *    exactly as it does for `Explorer` — so a folder dropped into itself,
   *    a name that would collide, and a read-only `privacy.md` are refused
   *    with the same sentence on both surfaces. This file re-deriving any of
   *    that is how the two come to disagree about what the same product does.
   *  - **`copyTo` and not `copy` + `paste`.** Those two are a state setter and
   *    a callback closing over that state, so back to back in one tick the
   *    paste reads the *previous* clipboard — with a cut pending it moved a
   *    file nobody had touched. `Explorer` learned this; the copy of the loop
   *    here must not unlearn it.
   *  - **A refusal is said out loud.** `files.say` is the transient line a
   *    refused paste already uses. A row that springs back in silence teaches
   *    nothing, which is most of why people try the same illegal drop twice.
   *
   * Absent entirely on a read-only console, so nothing carries `draggable` —
   * see `FolderDrag`.
   */
  const folderDrag = useMemo<FolderDrag | undefined>(() => {
    if (!files.canEdit) return undefined;
    return {
      // `privacy.md` is generated, so the row that draws it is never a source.
      canDrag: (entry) => !entry.readOnly,
      canDrop: (entry) => entry.kind === "folder",
      onDragStart: (path) =>
        setFolderDrag({
          paths: [path],
          readOnly: findEntry(files.listings, path)?.readOnly ?? false,
        }),
      onDragOver: (path) => setFolderDropTarget(path),
      onDragLeave: (path) =>
        setFolderDropTarget((current) => (current === path ? null : current)),
      onDragEnd: () => {
        setFolderDrag(null);
        setFolderDropTarget(null);
      },
      onDrop: (path, modifiers) => {
        const source = folderDragSource;
        setFolderDrag(null);
        setFolderDropTarget(null);
        if (source === null) return;
        const verdict = verdictFor(source, { kind: "folder", path }, modifiers, files.listings);
        if (!verdict.ok) return files.say(verdict.reason);
        for (const move of verdict.moves) {
          const destination = parentPath(move.to);
          if (verdict.action === "copy") files.copyTo(move.from, destination);
          else files.move(move.from, destination);
        }
      },
      target: folderDropTarget,
    };
  }, [files, folderDragSource, folderDropTarget]);

  /**
   * The hold menu's Select (the owner's board, 2026-10-16), or `undefined`
   * where it would have nothing to pick among. A note picks itself on the
   * folder page it was held on; a folder opens and starts picking its notes.
   * Home is no folder page, so a note held there has no Select.
   */
  const holdSelect = useCallback(
    (row: TreeRow): (() => void) | undefined => {
      if (row.kind === "file") {
        const folder = parentPath(row.path);
        if (folder === "" || folder !== files.selectedPath) return undefined;
        return () => setSelectAsked({ folder, path: row.path });
      }
      if (row.kind !== "folder") return undefined;
      const prefix = `${row.path}/`;
      const known = files.listings[row.path]?.entries.length;
      const any = known === undefined ? (homeSource.paths ?? homeNotes.map((note) => note.path)).some((path) => path.startsWith(prefix)) : known > 0;
      if (!any) return undefined;
      return () => {
        files.select(row.path);
        setSelectAsked({ folder: row.path });
      };
    },
    [files, homeNotes, homeSource.paths],
  );

  return {
    holdSelect,
    folderMenu,
    setFolderMenu,
    folderDialog,
    setFolderDialog,
    encryption,
    compact,
    menuActions,
    openCrumbMenu,
    folderMenuFor,
    folderDrag,
    places,
    homeSource,
    openFolderActions,
    folderLists,
    saveTags,
    selectAsked,
    takeSelect,
  };
}

/** What `useFolderListing` hands back. */
export type FolderListingState = ReturnType<typeof useFolderListing>;
