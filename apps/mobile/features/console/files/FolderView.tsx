/**
 * A folder, as somewhere you are rather than a settings panel about it.
 *
 * What was here before: the folder's path, one sentence about visibility, a
 * "Make this folder private" button, and then a screenful of nothing. On a
 * phone that is most of the screen empty, and it was the *only* thing a folder
 * did — the notes inside it were reachable only through the tree drawer, which
 * is the one surface a phone makes hardest to get at.
 *
 * So the contents are the screen now, and everything that was here is a header
 * above them. That also makes a folder navigable without the drawer: tap a
 * folder, see what is in it, tap a note.
 *
 * ## It is the tree, in the other place
 *
 * A folder listing and the file tree are the same thing shown twice, so they
 * are drawn the same way: the 36pt pitch, the chevron gutter, the stripped
 * extension, the exception mark. They had drifted into two idioms — the tree
 * drew plain rows and this drew full-width grey cards with borders and 10pt of
 * padding, printed `README.md` where the tree printed `README`, and marked a
 * folder with a trailing `/` where the tree marks it with a chevron. Eight
 * files rendered as eight form fields, which reads as a settings screen rather
 * than as a place with notes in it.
 *
 * ## Its two controls are the frame's, not its own
 *
 * A "Share…" pill in the heading and a full-width "Make this folder private"
 * beneath it used to be the first two things on the screen, and they were the
 * same two capabilities a *note* offers through a different pair of controls in
 * a different place. They are one pair now — a lock and a share, in the group
 * the frame draws — so a folder and a note are acted on identically. See
 * `shareTarget` and `visibilityTarget` in `app/(app)/console/_layout.tsx`, and
 * the note head in `BrowsePane` for the pointer layout.
 *
 * The visibility *sentence* stays. It is the one thing here that says something
 * a lock cannot: what `team` means for the notes inside this folder.
 *
 * `displayName` is shared with the tree rather than reimplemented, so "what a
 * row is called" cannot come to have two answers. The **order** is the
 * server's — folders first, then files, each case-insensitively alphabetical —
 * for the reason `buildTreeRows` gives: re-sorting here would only introduce a
 * second opinion.
 *
 * ## What it deliberately does not do
 *
 * **It does not list what the caller cannot see.** The rows come from the same
 * `listings` the tree draws, which the server already filtered at the caller's
 * scope — a private note is absent for a member rather than present and
 * refused, and this must not invent a count that says otherwise. An empty
 * folder and a folder full of notes somebody may not read look identical here,
 * which is the point.
 *
 * **It does not list the folder's placeholder either.** The `README.md` that
 * makes the prefix exist is plumbing rather than a note, and a folder holding
 * nothing else reads as empty here. The filter is `listedEntries`, shared with
 * the tree so the two cannot come to disagree about what is in a folder.
 *
 * ## The foot, and why only the root page has one
 *
 * `foot` is where `storage · index · counts` lands on a phone — the line that
 * used to be the file tree's footer and lost its home when a phone stopped
 * having a file tree. (It was `explorer-vault-detail` there, a testID that no
 * longer exists anywhere; what survives on a pointer layout is the counts-only
 * remnant of that footer, `explorer-counts`.) `BrowsePane` supplies it for the
 * **context root and nothing else**, and that is a decision rather than an
 * accident of where it was easy to put:
 *
 *  - Those three facts are about the *context*, not about a folder. The root is
 *    the one folder page that **is** the context — this file already takes a
 *    `contextLabel` for exactly that reason — so under its heading they read as
 *    a caption on the thing they describe.
 *  - The counts are `loadedCounts` over every listing that has been read, not
 *    over this folder. Printed under `3-resources`' own eight rows they would
 *    be read as a count *of* `3-resources`, and would be wrong — a line that is
 *    accurate and misread is worse than one that is absent.
 *  - A caption repeated under forty folder pages is chrome, and the same
 *    argument against saying a thing twice applies to saying it forty times.
 *
 * It is a string rather than a node, and it is composed by `contextFoot.ts`
 * rather than here, because this file has no business knowing what a storage
 * binding or a backfill is — the same split `Explorer` made for the same line.
 */

import { orderByRank } from "./folderPage/rankOrder";
import { useEffect, useState, type ReactNode } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import { Reveal } from "../../design/components/Reveal";
import { Text } from "../../design/components/Text";
import { EmptyState } from "../../design/components/EmptyState";
import { useArrivals } from "../../design/useArrivals";
import { useDepartures } from "../../design/useDepartures";
import { radii, space } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { densityFor } from "../../app/frame";
import { documentMargin } from "../panes/browsePane/DocumentPage";
import type { DragModifier } from "./dnd";
import { FolderPage, type FolderPageHost } from "./folderPage/FolderPage";
import { DataFolderPage, isDataPage } from "./data/DataFolderPage";
import { areaTitle } from "./folderPage/areas/seat";
import { phoneSections, type PhoneRows } from "../home/folderRows";
import { FolderRow } from "./FolderRow";
import { NestedRows, useOpenRows, type RowNesting } from "./NestedRows";
import { FolderSelectBar, useFolderSelection } from "./folderSelect";
import { showSelectBar, type BulkActions } from "./selectActions";
import { sortOfListing, useWorkspaceSort } from "./listingOrder";
import { baseName, folderLabel } from "./paths";
import type { SyncMark } from "./pendingMarks";
import { useRightClick } from "./rightClick";
import { aboutNoteOf, listedEntries } from "./tree";
import { ContactsIndex } from "../communications/ContactsIndex";
import { contactsIndex } from "../communications/contactPages";
import type { FileEntry, FolderListing } from "./types";

/**
 * The folder listing's menu wiring.
 *
 * Supplied by the pane rather than built here, for the reason every other
 * decision in this file is: this component draws a folder and knows nothing
 * about a `FileBrowser`, a clipboard or who is allowed to do what. Both
 * handlers report whether they actually opened a menu — see `rightClick.web.ts`
 * for why the answer is what decides whether the browser's own menu is
 * suppressed.
 *
 * Absent on a read-only console, and the listing then has no gesture at all
 * rather than one that does nothing.
 *
 * ## `onBackground` is still the web's alone; `onRow` is not
 *
 * The *background* gesture is a right-click on empty space, which a
 * touchscreen has no spelling for — `rightClick.ts` is a no-op on native and
 * this goes on being pointer-only.
 *
 * A **row** is the opposite, and this is the half that was missing. The rows
 * here went through `useRightClick` as well, which meant that on the native
 * build — where this pane is the *only* browse surface, since there is no file
 * tree at compact density — a folder or a note had no menu at all. Every verb
 * the tree offers by long press was unreachable on a phone: rename, move,
 * duplicate, visibility, archive, delete. They go through `useRowInteractions`
 * now, which is the same hook the tree's rows use, so the gesture forks per
 * platform exactly once and the two surfaces cannot drift again.
 */
export interface FolderMenu {
  onRow: (entry: FileEntry, anchor: { x: number; y: number }) => boolean;
  onBackground: (anchor: { x: number; y: number }) => boolean;
  /**
   * The tree's multi-selection menu over several picked rows — the phone's
   * select mode (`folderSelect.tsx`). Absent where there is none, and a phone
   * then draws no Select button.
   */
  onSelection?: (entries: readonly FileEntry[], anchor: { x: number; y: number }) => boolean;
  /**
   * Board 16's bottom bar for the picked rows: Move, Tags, Pin, Archive and
   * More (`selectActions.ts`). With it, select mode is entered from the
   * folder's ••• or a row's hold menu, and the line over the listing is Cancel,
   * the count and Select all.
   */
  bulk?: (entries: readonly FileEntry[]) => BulkActions;
}

/**
 * Dragging rows out of, and into, a folder listing.
 *
 * The tree has had this since `dnd.ts` was written and the listing never did,
 * which is the other half of the same complaint: a folder you could reorganise
 * by dragging while it was a row in the sidebar became inert the moment you
 * opened it. Same shape as `TreeDragHandlers`, keyed on a `FileEntry` rather
 * than a `TreeRow` because that is what a listing has — and deliberately not
 * one type over both, since a `TreeRow` carries `loading` and `empty` kinds
 * this surface has no rows for.
 *
 * The *rules* are not here and are not duplicated: the pane hands both
 * surfaces to the same `verdictFor`, so a drop this refuses is refused
 * identically in the tree and a drop it allows lands in the same place.
 *
 * Absent on a read-only console, and rows then carry no `draggable` at all —
 * a row that can be picked up and never dropped is worse than one that cannot
 * be picked up, because there is nothing on screen to say why.
 */
export interface FolderDrag {
  onDragStart: (path: string) => void;
  onDragOver: (path: string, modifiers: readonly DragModifier[]) => void;
  onDragLeave: (path: string) => void;
  onDrop: (path: string, modifiers: readonly DragModifier[]) => void;
  onDragEnd: () => void;
  canDrag: (entry: FileEntry) => boolean;
  canDrop: (entry: FileEntry) => boolean;
  /** The row under a drag, washed to say the drop would land there. */
  target: string | null;
}

export function FolderView({
  entry,
  listing,
  canSetVisibility,
  contextLabel,
  foot,
  onSelect,
  menu,
  drag,
  pendingStateFor,
  page,
  phoneHead,
  phoneButtons,
  phoneRows,
  iconOf,
  askSelect = false,
  onAskTaken,
  nesting,
  opening = null,
}: {
  entry: FileEntry;
  /** The note being opened from this page, if any: its row shows it loading (`RowOpening.tsx`). */
  opening?: string | null;
  /** The folder's own listing, or `undefined` while it loads. */
  listing: FolderListing | undefined;
  /**
   * Owner-only, like every visibility control — and all this decides now is
   * which sentence the empty state gets, since the control itself moved to the
   * frame. Kept rather than derived from `canShare` at the call site: they are
   * two different server rules and the day they diverge is not the day to find
   * out this file guessed.
   */
  canSetVisibility: boolean;
  /**
   * What the context is called, for the one folder that has no name of its own.
   *
   * The root is `""`, so `baseName` gives nothing and the heading was blank —
   * which nothing reached until the phone's path bar made the root pressable.
   * A context's root folder *is* the context, so it says so.
   */
  contextLabel: string;
  /**
   * `storage · index · counts`, for the one folder page that is the context.
   *
   * Absent everywhere else, and absent on a pointer layout, where the status
   * strip and the top bar's chip already carry the same three facts. See the
   * file header for why the root page and not every folder page.
   */
  foot?: string;
  onSelect: (path: string) => void;
  /** Right-click and long press. Absent where there is nothing to offer. */
  menu?: FolderMenu;
  /** Pick-up and drop. Absent on a read-only console — see `FolderDrag`. */
  drag?: FolderDrag;
  /**
   * Whether a note's latest edit has reached the bucket — see `pendingMarks`.
   * Absent on a console with no offline layer, which marks nothing.
   */
  pendingStateFor?: (path: string) => SyncMark | null;
  /**
   * Where the page reads and changes its children's properties, for the List
   * and Board views and a project's property line. Absent where this device
   * keeps no copy to read, and the page is the Files listing alone.
   */
  page?: FolderPageHost;
  /** On a phone, what goes under the title in place of that sentence (`home/PhoneFolderHead.tsx`). */
  phoneHead?: ReactNode;
  /** On a phone, the folder's New folder and ••• (`PhoneFolderButtons`), on the title's row. */
  phoneButtons?: ReactNode;
  /** What a phone row says beside its name; with it, Folders and Notes are drawn apart. */
  phoneRows?: PhoneRows;
  /** A folder's own emoji, from "Set icon…". Absent draws every folder with the plain icon. */
  iconOf?: (path: string) => string | null;
  /** Other folders' listings, so a row's arrow can open its folder in place (`NestedRows.tsx`). Absent: the arrow only marks a folder. */
  nesting?: RowNesting;
  /**
   * "Select notes" was chosen from this folder's ••• (board 16), or Select from
   * a row's hold with that row (`path`) picked: enter select mode, then say so.
   */
  askSelect?: false | { path?: string };
  onAskTaken?: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  /*
    The document's own side margin, on the density where nothing else supplies
    one. `BrowsePane` runs the phone's scroll surface full-bleed so a note can
    keep its own reading margin, which left this listing's title and its first
    row hanging on the edge of the glass. On a pointer layout the pane pads
    itself and this must not pay twice.
  */
  const compact = densityFor(useWindowDimensions().width) === "compact";
  /*
    `listedEntries` rather than the listing itself, so this page and the tree
    agree about what is in a folder — including the folder placeholder, which
    neither of them draws. See `tree.ts`. No `keep` here: the open thing on
    this screen is the folder, so there is no note to hold visible.

    The sort is the *same* answer the tree is drawn with: the folder's own
    setting on its listing, else the workspace's from `listingOrder.ts`. A sort
    that reached the sidebar and left the very same folder, drawn as a page
    beside it, in another order was this page's first defect, and "it is the
    tree, in the other place" is this file's first claim about itself.
  */
  const workspaceSort = useWorkspaceSort();
  const rows = listedEntries(listing?.entries ?? [], {
    sort: sortOfListing(listing, workspaceSort),
    parent: listing?.path ?? "",
    aboutDrawn: true,
  });
  // The contacts folder: its letter folders as an A–Z index, everything else
  // as rows (`communications/ContactsIndex.tsx`). `null` for every other folder.
  const contacts = contactsIndex(entry.path, rows);
  const [ranks, setRanks] = useState<ReadonlyMap<string, number> | null>(null); // Projects redesign: ranked rows first.
  const listedRows = orderByRank(contacts?.rest ?? rows, ranks);
  /*
    A note added or deleted while the folder is open eases in or out, as the
    tree's rows do (`Reveal`), rather than the rows under it leaping by a
    row's height (the owner, 2026-10-14). A folder opened, switched or
    renamed in is drawn at once; see `useArrivals` and `useDepartures`.
  */
  const arrived = useArrivals(listedRows.map((row) => row.path));
  const shown = useDepartures(listedRows, pathOfRow);
  /*
    The phone's select mode: a Select button over the listing and a long
    press on a row as the way in. Only on a phone — a pointer layout has the
    tree beside this, with its own multi-selection — and only where there is a
    selection menu to act through. See `folderSelect.tsx`.
  */
  const selection = useFolderSelection(rows, entry.path);
  // Folders opened in place by their arrow, on a pointer layout only.
  const opened = useOpenRows(entry.path, compact ? undefined : nesting);
  const onSelection = menu?.onSelection;
  const canSelect = compact && onSelection !== undefined && rows.length > 0;
  const selecting = canSelect && selection.selecting;
  const bulk = compact ? menu?.bulk : undefined;
  const start = selection.start;
  useEffect(() => {
    if (askSelect === false) return;
    // A folder opened from a hold's Select may not have its rows yet: wait for them rather than drop the ask.
    if (!canSelect && listing === undefined) return;
    if (canSelect) start(askSelect.path);
    onAskTaken?.();
  }, [askSelect, canSelect, start, onAskTaken, listing]);
  /*
    Board 16: while rows are picked, their actions are the bottom bar's. The
    bar is another region, so it is left in `selectActions.ts` and taken
    back when the mode ends or this page goes.
  */
  const picked = selection.picked;
  useEffect(() => {
    if (!selecting || bulk === undefined) return;
    showSelectBar({ count: picked.length, actions: bulk(picked) });
    return () => showSelectBar(null);
  }, [selecting, bulk, picked]);

  /*
    The background gesture is on the **whole view**, not on a filler strip under
    the last row.

    Right-clicking the heading, the visibility line, or the space beside a short
    name is a right-click on this folder in every file manager there is, and a
    listing that answered only below its last row would be a target you have to
    find. Rows stop propagation on a gesture they answer (`rightClick.web.ts`),
    so a row's own menu still wins where there is one — this catches exactly
    what is left, which is the folder itself.
  */
  const background = useRightClick(menu === undefined ? undefined : menu.onBackground);
  // How wide the page is, for the one view allowed past the note's measure: a board.
  const [pageWidth, setPageWidth] = useState(0);

  return (
    <View
      style={[styles.folder, compact && styles.folderCompact]}
      ref={background.ref}
      collapsable={false}
      onLayout={(event) => setPageWidth(event.nativeEvent.layout.width)}
    >
      {/*
        The page, in the note's own column.

        A folder listing is a page in the same frame as a note, and it was laid
        out by a different rule: rows pinned to the left edge of a 900pt pane
        with the rest of it empty, beside a note that is a centred measure. The
        width is `noteColumnWidth` rather than a number of this file's own, so
        the folder's first character lands exactly where the note's first line
        starts — which is also where the breadcrumb above both pages is indented
        to, since `noteGutterFor` is this same centring with the editor's padding
        named separately.

        It is the *contents* that are centred and not the view: the right-click
        background is the outer view above, and a folder you can only aim at
        within the measure would be a target that shrinks as the window grows.

        Inert on a phone, where 342pt of screen is far short of the measure and
        `folderCompact`'s margin goes on governing — the same floor the editor's
        `max(0, …)` has.
      */}
      <View style={styles.column} testID="folder-column">
        {/*
          The folder names itself the way a note does — an inline title at the top
          of its own content — rather than under a `FOLDER` eyebrow. The route
          already said which folder you asked for, so the eyebrow was labelling
          the obvious in the space where the first row should be.

          `folderLabel` and not `displayName`: this is a folder, so the sort
          number goes and the extension rule must not, or a folder somebody
          called `notes.md` would be titled `notes` on its own page while every
          row and crumb naming it says `notes.md`. Both contain the name they
          return — this is a heading in the app's own voice, over a name out of
          somebody's bucket. It is the *fallback* now: a folder whose front note
          has a title is titled by it, and the title opens that note — see
          `folderPage/FolderPage.tsx`, which also draws the Files · List · Board
          switch and a project's property line around the listing below.
        */}
        {/*
          No sentence about who can read the folder: it went with the about
          redesign (the owner, 2026-10-09), as it went from note pages before.
          Who can read what is said where somebody goes looking for it, in
          Share. A phone keeps its own line under the title (`phoneHead`).
        */}
        {page !== undefined && nesting !== undefined && isDataPage(entry.path) ? (
          /*
            The data folder and the folders in it are drawn as the Data page,
            a source's page and the metrics page (`data/`), found by the
            folder's job like the Areas folder's seats.
          */
          <DataFolderPage
            folder={entry.path}
            host={page}
            nesting={nesting}
            compact={compact}
            pageWidth={pageWidth}
            onSelect={onSelect}
            {...(menu === undefined ? {} : { onMore: (anchor: { x: number; y: number }) => void menu.onBackground(anchor) })}
          />
        ) : (
        <FolderPage
          folder={entry.path}
          rows={rows}
          aboutPath={aboutNoteOf(listing?.entries ?? [])}
          host={page}
          fallbackTitle={folderLabel(baseName(entry.path)) || contextLabel}
          workspaceName={areaTitle(contextLabel.replace(/^@/, ""))}
          workspaceHandle={contextLabel}
          icon={entry.path === "" ? null : (iconOf?.(entry.path) ?? null)}
          compact={compact}
          pageWidth={pageWidth}
          onSelect={onSelect}
          titleActions={compact ? phoneButtons : undefined}
          {...(nesting === undefined ? {} : { listings: nesting })} onRanks={setRanks}
          rule={compact && phoneHead !== undefined ? phoneHead : null}
          files={
            <>
              {listing === undefined ? (
                <Text variant="meta" style={styles.aside}>
                  Loading…
                </Text>
              ) : rows.length === 0 ? (
                /*
                  "Nothing you can see", not "nothing here". A member reading a
                  folder whose notes are all private would otherwise be told the
                  folder is empty, which is a different and untrue statement — and
                  the one the visibility rules exist to avoid making.
                */
                canSetVisibility ? (
                  <EmptyState testID="folder-empty" headline="Nothing here yet" />
                ) : (
                  <EmptyState
                    testID="folder-empty"
                    headline="Nothing shared"
                    detail="Nothing in this folder is shared with you."
                  />
                )
              ) : (
                /*
                  ONE CARD, NOT EIGHT — AND NOT LOOSE ROWS EITHER.

                  `Phone-Browse.dc.html` draws a grouped list: a single 18pt card
                  holding every row, with a hairline between them inset past the
                  icons. That is the idiom this phone already uses for settings, and
                  `radii.sheet` is documented as "a grouped list card" for exactly
                  it.

                  It does **not** reverse this file's own "it is the tree, in the
                  other place". What that argued against was "full-width grey cards
                  with borders and 10pt of padding" — a card *per row*, eight files
                  rendered as eight form fields. One card containing a list is the
                  opposite move: it is what stops a listing on a phone reading as
                  text floating in a page, which is what it does today.

                  Pointer layouts keep the tree's own drawing, because there the
                  tree is on screen beside this and the two really are one thing
                  shown twice.
                */
                <>
                {canSelect ? (
                  <FolderSelectBar
                    selection={selection}
                    actionsBelow={bulk !== undefined}
                    onActions={(picked) => void onSelection!(picked, { x: 0, y: 0 })}
                  />
                ) : null}
                {contacts === null ? null : (
                  <ContactsIndex letters={contacts.letters} onSelect={onSelect} compact={compact} />
                )}
                {groupsOf(shown.items, compact ? phoneRows : undefined).map((group) => (
                <View key={group.label ?? "all"} style={group.label === null ? undefined : styles.group}>
                {group.label === null ? null : (
                  <Text variant="eyebrow" style={styles.groupLabel} accessibilityRole="header">
                    {group.label}
                  </Text>
                )}
                <View style={compact ? styles.card : undefined}>
                  {group.rows.map((row, index) => (
                    <Reveal key={row.path} open={!shown.leaving.has(row.path)} appear={arrived.has(row.path)}>
                      {/*
                        The separator is its own element, not a border on the row.

                        It was `borderTopWidth` plus a `marginLeft` to inset it —
                        and a margin on a row moves the ROW, so every ruled row sat
                        16pt to the right of the first one. React Native has no
                        `::before` to hang an inset rule on, so the rule that is
                        inset has to be a view that is inset. It also keeps a row's
                        hover fill full-bleed, which a margin would have notched.
                      */}
                      {compact && index > 0 ? <View style={styles.rowRule} /> : null}
                      <FolderRow
                        row={row}
                        onSelect={selecting ? selection.toggle : onSelect}
                        menu={menu}
                        drag={selecting ? undefined : drag}
                        card={compact}
                        sync={row.kind === "file" ? (pendingStateFor?.(row.path) ?? null) : null}
                        picked={selecting ? selection.pickedOf(row.path) : undefined}
                        // Outside select mode a hold is the row's own menu, drawn on a
                        // phone as Apple Notes' lifted preview, whose Select is the way in
                        // (the owner's board, 2026-10-16).
                        onHold={selecting ? selection.toggle : undefined}
                        phone={compact ? phoneRows?.(row) : undefined}
                        opening={opening != null && row.path === opening}
                        folderIcon={iconOf?.(row.path) ?? null}
                        expanded={opened.paths.has(row.path)}
                        onToggle={opened.toggle === undefined || row.kind !== "folder" ? undefined : () => opened.toggle?.(row.path)}
                      />
                      {/* A folder opened in place by its arrow eases open, and shut. */}
                      <Reveal open={nesting !== undefined && opened.toggle !== undefined && row.kind === "folder" && opened.paths.has(row.path)}>
                      {nesting !== undefined && opened.toggle !== undefined ? (
                        <NestedRows
                          parent={row.path}
                          depth={1}
                          nesting={nesting}
                          open={opened.paths}
                          onToggle={opened.toggle}
                          workspaceSort={workspaceSort}
                          rowProps={(child) => ({
                            onSelect,
                            menu,
                            drag,
                            sync: child.kind === "file" ? (pendingStateFor?.(child.path) ?? null) : null,
                            opening: opening != null && child.path === opening,
                          })}
                          {...(iconOf === undefined ? {} : { iconOf })}
                        />
                      ) : null}
                      </Reveal>
                    </Reveal>
                  ))}
                </View>
                </View>
                ))}
                </>
              )}
              {listing?.truncated ? (
                <Text variant="treeMeta" style={styles.aside}>
                  This folder has more in it than is shown here.
                </Text>
              ) : null}
            </>
          }
        />
        )}

        {/*
          The context's own caption, under its listing.

          Below the rows rather than above them, for the reason the tree put it at
          its foot: it is a caption on what you have just read, and a phone's
          first screen belongs to the notes rather than to a line about them. It
          scrolls with the page — this whole view is inside `BrowsePane`'s
          scroller on a phone — so it costs nothing permanent.
        */}
        {foot === undefined ? null : (
          <Text variant="treeMeta" style={styles.foot} testID="context-foot">
            {foot}
          </Text>
        )}
      </View>
    </View>
  );
}


const makeStyles = (colors: Colors) => StyleSheet.create({
  /**
   * `flexGrow` so the listing *is* the pane, not just the rows in it.
   *
   * The right-click target is this whole view (see the render), and without
   * this the view is exactly as tall as its content — so on a folder with three
   * notes in it the large empty area underneath belonged to the pane rather
   * than to the folder, and a right-click there went on reaching the browser.
   * That area is most of the screen on most folders, and it is the obvious
   * place to aim for "new note here".
   *
   * Inert where it should be: on a phone this sits inside `BrowsePane`'s
   * scroller, whose content container does not stretch its children, so the
   * page goes on being as long as what is in it.
   *
   * On a pointer layout it is inside a scroller too now — `document-scroll`,
   * which is what lets a fifty-row folder be read past the bottom of the
   * window. That one's content container carries `flexGrow: 1` so this goes on
   * growing to the region: without it the background would hug the rows again
   * and the empty area below them would stop answering a right-click, which is
   * the thing this style exists for.
   */
  folder: { flexGrow: 1 },
  /*
    No ground here. It belongs to `BrowsePane`'s listing scroller — this view
    sits inside that scroller's content, which does not stretch its children, so
    a background set here stops where the rows do and leaves a seam across the
    middle of the screen. See that scroller's own note.
  */
  folderCompact: documentMargin.compact,
  /**
   * The document column: the note's measure, centred in what is left.
   *
   * The gap lives here rather than on `folder` because this is the stack of
   * the page's own parts; `folder` is the region behind it, and its only job
   * now is to be the thing a right-click lands on. See the render.
   */
  column: { ...documentMargin.column, gap: space.x2 },

  /**
   * The phone's grouped card. See the listing for why it is one card.
   *
   * `overflow: "hidden"` so a row's own hover or press fill is clipped by the
   * card's corners rather than squaring them off — the first and last rows are
   * the ones that show it, and they are the ones a thumb lands on most.
   */
  card: {
    /*
      `surface2`, not `surface`.

      The canvas draws a near-white card on a warm grey page. This page is not
      warm grey — a phone's note ground is `ground`, which in the paper palette
      IS `surface` (`#FFFDF9` both), so a `surface` card was a card the exact
      colour of the page behind it: separators and chevrons appeared, the card
      did not. Measured in the browser, which is the only way that shows.

      `surface2` was the next try and was not enough either: on graphite the
      page and `surface2` are neighbours, so the card read as a slightly
      different dark rather than as a card.

      The canvas's answer is not a different card, it is a different *page*.
      `Phone-Browse.dc.html` grounds the browse screen in `#F4F1EA` — chrome —
      and draws the card in `#FFFDF9` — page. `Phone-Note.dc.html` keeps the
      note on the page surface, because a note IS the page. So the two screens
      have different grounds on purpose, and the pair this codebase already
      names for exactly that relationship is `chromeSurface` / `pageSurface`:
      the page is lighter than the chrome around it, in both worlds.

      So the card was `pageSurface` and `BrowsePane`'s listing scroller
      grounded the screen in `chromeSurface`. Since 2026-10-16 those two are
      one shade on a phone (the owner wanted no two-toned backgrounds there), so
      the card is `cardSurface`: `pageSurface` on a pointer layout, and on a
      phone the gray Apple Notes raises its cards in.
    */
    backgroundColor: colors.cardSurface,
    borderRadius: radii.sheet,
    overflow: "hidden",
  },
  /*
    The separator, inset past the card's gutter so the rules start where the
    row's glyph does rather than cutting the whole card into bands — which is
    what `Phone-Browse.dc.html` draws, and the one thing that makes a card read
    as a grouped list.

    **The inset was written down here for a while and never applied**: the
    comment described it while the style had only a `borderTopWidth`, so every
    rule ran the card's full width. Applying it as `marginLeft` on the row was
    worse and visibly so — a margin moves the row, so every ruled row sat 16pt
    right of the first. It is a view between the rows now. Drawn between rather
    than on the last row, which is the one whose rule would sit on the card's
    rounded edge.
  */
  rowRule: { height: 1, marginLeft: space.x4, backgroundColor: colors.line },
  /** A phone's Folders and Notes, each its own card under Home's eyebrow. */
  group: { gap: space.x2, marginBottom: space.x4 },
  groupLabel: { paddingHorizontal: space.x1 },

  aside: { paddingVertical: space.x2 },
  /** The caption at the foot of the context's own page. See the file header. */
  foot: { marginTop: space.x4, color: colors.muted },
});

/** One unlabelled card, or a phone's Folders then Notes (board 07), empty ones left out. */
const pathOfRow = (row: FileEntry) => row.path;

function groupsOf(rows: readonly FileEntry[], phoneRows: PhoneRows | undefined) {
  if (phoneRows === undefined) return [{ label: null, rows }];
  const { folders, notes } = phoneSections(rows, phoneRows);
  return [
    { label: "Folders", rows: folders },
    { label: "Notes", rows: notes },
  ].filter((group) => group.rows.length > 0);
}
