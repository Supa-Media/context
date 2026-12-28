import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { Icon, type IconName } from "../../../design/components/Icon";
import { Menu } from "../../../design/components/Menu";
import { useMenuAnchor } from "../../../design/components/menuAnchor";
import type { Anchor } from "../../../design/components/popoverPlacement";
import { Text } from "../../../design/components/Text";
import { isApplePlatform } from "../../../design/applePlatform";
import { describeBinding } from "../../../design/keymap";
import { useColors, useThemedStyles } from "../../../design/theme";
import type { FileBrowser } from "../browser";
import { SORT_CHOICES } from "../sortChoices";
import type { ListingSort } from "@context/shared/src/listingSort.cjs";
import type { MenuItem } from "../menu";
import { baseName, folderLabel } from "../paths";
import { dataSourceDetail, startDataSource } from "../dataSource";
import { shopifyInstallWaitsFor } from "../data/shopifySync";
import { useOptionalConsoleData } from "../../ConsoleDataContext";
import { selectedContext } from "../../types";
import { JobIcon } from "../jobIcons/JobIcon";
import { IconButton } from "./IconButton";
import { makeStyles } from "./styles";
import type { ExplorerState } from "./useExplorer";
import { useMapRoute } from "../../map/live/MapRouteContext";
import { FrameContext } from "../../../app/appFrame/context";
import { NOT_A_HANDLE } from "../../../engine/dragHandle";

type NewId = "new-note" | "new-folder" | "new-drawing" | "new-sheet" | "data-source";
type ViewId = `sort-${ListingSort}` | "sort-default" | "collapse";

/**
 * The column's header: `Notes`, then three buttons that never move.
 *
 * ## It is the same header with the pointer over it and without
 *
 * It used to draw on approach. Entering the column faded `Notes` out, gave an
 * invisible filter field underneath it a box, and faded in two more buttons —
 * so the header redrew every time somebody reached for a note, and two of its
 * controls could not be found by anyone who had not moused over the tree. The
 * owner's word for the fix was that the UI needs to stay the same, and the
 * design they chose (2026-09-26) is this one: a label and three buttons, drawn
 * once. Hovering a button lights that button and nothing else.
 *
 * - **No filter field.** The magnifier that opened one went when search
 *   became one bar (leadership weekly, 2026-10-17): ⌘K's Tab narrows the
 *   tree instead, and while it is narrowed the label's place says so, with
 *   Clear.
 * - **New** is a menu — note, folder, drawing, table — naming the folder it
 *   makes them in, each with the mark the tree draws for it. ⌘N still makes a
 *   note in one step. In a shared workspace it ends with **Data source…**,
 *   which makes the data folder the first time (`dataSource.ts`, the data
 *   sources boards, 13).
 * - **View** is a menu — sort order, and collapse every folder. Collapse-all
 *   used to be a button drawn as a pane with a band, which read as "hide the
 *   sidebar" (that is ⌘B and the top bar's toggle); in a menu it has a name.
 *
 * Sort and collapse are about the *panel* rather than about the context, so
 * View is not gated on `canEdit`; New is, and a reader's header is two buttons.
 *
 * ## In the title row, it has no label
 *
 * Where the title bar has a row over the column, these tools are drawn there
 * (`inBar`, see `columnTools.ts`): the owner's option A (2026-09-28), which
 * fills what was an empty row and lets the tree start one row higher. There
 * is no `Notes` in that row, because the tree under it says what it is. The
 * narrowed line takes the label's place, which up there is the room before
 * the buttons.
 */
export function ExplorerToolbar({
  files,
  selectedFolder,
  setDialog,
  workspaceSort,
  query,
  closeFilter,
  inBar = false,
  dataSource = false,
}: {
  files: FileBrowser;
  selectedFolder: ExplorerState["selectedFolder"];
  setDialog: ExplorerState["setDialog"];
  workspaceSort: ExplorerState["workspaceSort"];
  query: string;
  closeFilter: ExplorerState["closeFilter"];
  /** Drawn in the title row over the column rather than at its head. */
  inBar?: boolean;
  /** The New menu offers "Data source…" (`dataSourceOffered`). */
  dataSource?: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const glyph = (name: IconName) => <Icon name={name} size={14} />;
  // A Shopify install approved on Shopify and picked for this workspace (`/data/shopify/callback`): its data folder
  // opens (made the first time, as Data source… makes it) once the top level has listed, and the Data page there
  // offers to connect the store (`useDataMaking.tsx`).
  const data = useOptionalConsoleData();
  const here = data === null ? null : (selectedContext(data)?.id ?? null);
  const rootListed = files.listings[""] !== undefined;
  const openedForShopify = useRef(false);
  useEffect(() => {
    if (!dataSource || !rootListed || here === null || openedForShopify.current || !shopifyInstallWaitsFor(here)) return;
    openedForShopify.current = true;
    startDataSource(files);
  }, [dataSource, rootListed, here, files]);
  const [open, setOpen] = useState<"new" | "view" | null>(null);
  const [anchor, setAnchor] = useState<Anchor | undefined>(undefined);
  const newAt = useMenuAnchor();
  const viewAt = useMenuAnchor();

  /** A query from ⌘K's Tab is narrowing the tree. */
  const filtering = query !== "";

  /**
   * Open a menu from its own button's rect (UI guide 3-components, Menu).
   *
   * Measured at press time: the anchor is a hint, `measureInWindow` answers
   * asynchronously (and never under jsdom), so the menu opens outside the
   * callback and `Menu` falls back to its own margin when no measurement
   * landed.
   */
  const openMenu = useCallback((which: "new" | "view") => {
    setOpen(which);
    (which === "new" ? newAt : viewAt).measure(setAnchor);
  }, [newAt, viewAt]);

  const dismiss = useCallback(() => {
    setOpen(null);
    setAnchor(undefined);
  }, []);

  const where = selectedFolder === "" ? "the top level" : folderLabel(baseName(selectedFolder));
  const newNoteChord = describeBinding("newNote", isApplePlatform());
  const dataSourceLine = dataSourceDetail(files.listings);
  const dataSourceItem: MenuItem<NewId> = {
    id: "data-source",
    label: "Data source…",
    ...(dataSourceLine === undefined ? {} : { detail: dataSourceLine }),
    // The data folder's own drawn mark, in the menu's quiet glyph colour like the rows above (board 13).
    leading: <JobIcon job="data" size={14} ink={colors.chromeMuted} />,
    separatorBefore: true,
    testID: "explorer-data-source",
  };
  const newItems: MenuItem<NewId>[] = [
    {
      id: "new-note",
      label: "New note",
      detail: `In ${where}.`,
      ...(newNoteChord === null ? {} : { shortcut: newNoteChord }),
      leading: glyph("file"),
      testID: "explorer-new-note",
    },
    { id: "new-folder", label: "New folder", leading: glyph("folder"), testID: "explorer-new-folder" },
    { id: "new-drawing", label: "New drawing", leading: glyph("pencil"), testID: "explorer-new-drawing" },
    { id: "new-sheet", label: "New table", leading: glyph("table"), testID: "explorer-new-sheet" },
    ...(dataSource ? [dataSourceItem] : []),
  ];
  /*
    The top level's Sort setting, saved for everybody in the workspace and drawn
    by every folder with none of its own (owner, 2026-11-04;
    `docs/decisions/app-and-console/folder-sort.md`). It changes what everybody
    sees, so it is offered to an editor only, like every other write here.
  */
  const sortItems: MenuItem<ViewId>[] =
    files.canEdit && files.setFolderSort !== undefined
      ? [
          {
            id: "sort-default",
            label: "Default order",
            detail: "Built-in folders first, then by name.",
            checked: workspaceSort === null,
            testID: "explorer-sort-default",
          },
          ...SORT_CHOICES.map(({ sort, label, groupStart }) => ({
            id: `sort-${sort}` as const,
            label,
            checked: workspaceSort === sort,
            ...(groupStart === true ? { separatorBefore: true } : {}),
            testID: `explorer-sort-${sort}`,
          })),
        ]
      : [];
  const viewItems: MenuItem<ViewId>[] = [
    ...sortItems,
    {
      id: "collapse",
      label: "Collapse all folders",
      separatorBefore: sortItems.length > 0,
      testID: "explorer-collapse",
    },
  ];

  const chooseNew = (id: NewId) => {
    dismiss();
    if (id === "new-note") files.createUntitled(selectedFolder, "note");
    if (id === "new-drawing") files.createUntitled(selectedFolder, "drawing");
    if (id === "new-sheet") files.createUntitled(selectedFolder, "sheet");
    if (id === "new-folder") setDialog({ kind: "newFolder", folder: selectedFolder });
    if (id === "data-source") startDataSource(files);
  };

  const chooseView = (id: ViewId) => {
    dismiss();
    if (id === "sort-default") files.setFolderSort?.("", null);
    else if (id.startsWith("sort-")) files.setFolderSort?.("", id.slice("sort-".length) as ListingSort);
    if (id === "collapse") files.collapseAll();
  };

  // Where the frame draws the right rail, the map's button is there instead (Dev2, 2026-11-20).
  const railShown = (useContext(FrameContext)?.regions.aside ?? "hidden") !== "hidden";
  const route = useMapRoute();
  const mapRoute = railShown ? undefined : route;
  return (
    <View style={inBar ? styles.toolbarInBar : styles.toolbar} testID="explorer-header">
      {filtering ? (
        /*
          The tree narrowed by ⌘K's Tab (`treeFilter.ts`): one plain line in
          the label's place saying what it shows, and Clear (board A3). The
          tree's own field and magnifier went when search became one bar
          (leadership weekly, 2026-10-17).
        */
        <View style={[styles.narrowed, inBar && styles.noDrag]} {...(inBar ? NOT_A_HANDLE : null)} testID="explorer-narrowed">
          <Text variant="treeMeta" numberOfLines={1} style={styles.narrowedText}>
            {`Names with “${query}”`}
          </Text>
          <Text
            variant="treeMeta"
            role="button"
            accessibilityLabel="Clear, and show the whole tree"
            onPress={closeFilter}
            style={styles.narrowedClear}
            testID="explorer-filter-clear"
          >
            Clear
          </Text>
        </View>
      ) : (
        <View style={styles.label}>{inBar ? null : <Text variant="eyebrow">Notes</Text>}</View>
      )}
      <View style={[styles.tools, inBar && styles.noDrag]} {...(inBar ? NOT_A_HANDLE : null)}>
        {/*
          Up in the title row the field shares a narrow run with the window's
          buttons, so while it is open New and View step aside for it.
        */}
        {files.canEdit && !(inBar && filtering) ? (
          <View ref={newAt.ref}>
            <IconButton
              label="New"
              icon="plus"
              menu
              on={open === "new"}
              onPress={() => openMenu("new")}
              testID="explorer-new"
            />
          </View>
        ) : null}
        {inBar && filtering ? null : (
          <View ref={viewAt.ref}>
            <IconButton
              label="View options"
              icon="more"
              menu
              on={open === "view"}
              onPress={() => openMenu("view")}
              testID="explorer-view"
            />
          </View>
        )}
        {/*
          The live map: a page in the document slot (`?map=1`), lit while it
          is open, and the same press closes it. Only inside the console
          layout, which is the only place that provides the route.
        */}
        {mapRoute !== undefined && !(inBar && filtering) ? (
          <IconButton
            label={mapRoute.open ? "Close the map" : "Map"}
            icon="liveMap"
            on={mapRoute.open}
            onPress={mapRoute.toggle}
            testID="explorer-map"
          />
        ) : null}
      </View>

      {open === "new" ? (
        <Menu<NewId>
          {...(anchor === undefined ? {} : { anchor })}
          title="New"
          items={newItems}
          onSelect={chooseNew}
          onDismiss={dismiss}
        />
      ) : null}
      {open === "view" ? (
        <Menu<ViewId>
          {...(anchor === undefined ? {} : { anchor })}
          title="View"
          items={viewItems}
          onSelect={chooseView}
          onDismiss={dismiss}
        />
      ) : null}
    </View>
  );
}
