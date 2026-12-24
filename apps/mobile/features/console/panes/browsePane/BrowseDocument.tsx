import { useCallback, useMemo, type ReactNode } from "react";
import type { useConsoleNav } from "../../ConsoleNavContext";
import { contextFootLine, footNeedsSaying } from "../../files/contextFoot";
import { atName } from "../../format";
import type { FileBrowser } from "../../files/browser";
import { ConflictResolver } from "../../files/ConflictResolverEntry";
import { OrganizationBrowserPage } from "../../files/OrganizationBrowserPage";
import { organizationFolderContext } from "../../files/organizationFolderContext";
import { FolderView } from "../../files/FolderView";
import { NoteEditor } from "../../files/NoteEditor";
import { noteRefOf, useMentionables, useTexInNote } from "../../files/comments/tex/useTexInNote";
import { texChatTarget } from "../../layout/slots";
import { trashedViewOf } from "../../files/noteEditor/trashed";
import { RoutineProvider } from "../../routines/RoutineHost";
import { commenterFor } from "../../files/comments/model";
import { entryAt, findEntry } from "../../files/tree";
import { canEditActivity, capabilitiesForRole } from "../../capabilities";
import type { ConsoleData, selectedContext } from "../../types";
import { ChannelDayView } from "../../communications/ChannelDayView";
import type { classifyCommsPath } from "../../communications/paths";
import { Empty } from "./Empty";
import { LayingOutPage } from "./LayingOutFolders";
import { UnreadableNote } from "./UnreadableNote";
import { DidntOpenNote, didntOpenOnScreen } from "./DidntOpenNote";
import { NotFoundPage } from "./NotFoundPage";
import { notFoundOnScreen } from "../../files/notFound";
import { followOrMake, useLinkedNote } from "../../files/useLinkedNote";
import { WhichNoteMenu } from "../../files/WhichNoteMenu";
import { searchHref } from "../../nav";
import { DocumentPage } from "./DocumentPage";
import { NoteLoading } from "./NoteLoading";
import { preloadFronts } from "../../files/folderPage/pageCache";
import { useProjectCommentsHost, useProjectLifecycleHost } from "../../files/folderPage/projects/useProjectCommentsHost";
import { noteNameEdit } from "./nameEdit";
import { isMarkdown, opensAsDocument, parentPath } from "../../files/paths";
import type { BrowsePaneProps } from "./props";
import type { BrowseEncryption } from "./useBrowseEncryption";
import type { BrowseNoticeState } from "./useBrowseNotices";
import type { FolderListingState } from "./useFolderListing";
import { useTaskHost } from "./useTaskHost";
import { folderCounts } from "../../home/folderHead";
import { phoneRows } from "../../home/folderRows";
import { PhoneFolderButtons, PhoneFolderHead } from "../../home/PhoneFolderHead";
import { PhoneHome } from "../../home/PhoneHome";
import { folderTagTarget } from "../../home/folderTags";
import { showTagOnHome } from "../../home/homeTag";
import type { HomeSource } from "../../home/useHomeSource";
import { useRecordOpen, useRecordRecent } from "../../home/useHomePlaces";
import { usePeekEditing } from "./usePeekEditing";
import { useMapRoute } from "../../map/live/MapRouteContext";
import { useAnnounceOpenNote } from "../../map/live/announce";
import { MapPage } from "../../map/live/ui/MapPageEntry";
import { TrashPage } from "../../trash/TrashPage";
import { useTrashRoute } from "../../trash/TrashRouteContext";
import { useMailSlot } from "../../mailPage/MailSlot";
import { useOrgSlot } from "../../orgPage/OrgSlot";
import { useVaultPage } from "../../vault/VaultPage";
import { PhoneInbox } from "../../home/PhoneInbox";
import { PhoneNotes } from "../../phoneShell/PhoneNotes";
import { usePhoneShell } from "../../phoneShell/PhoneShellContext";
import { useDownloadRows, useSteadyDownloadRow } from "../../files/Downloads";
import { requestSyncSheet } from "../../files/syncSheetRequest";
import { downloadedLine } from "../../../offline/downloadSummary";
import type { HoldPoint } from "../../home/homeRows";
import type { InboxActivity } from "../../home/inboxModel";

import { useHomeView } from "../../home/homeView";
import { ownPersonalContext } from "../../identity";
import { isHistoryView } from "../../files/ledgerDownload";
import { HistoryFileView } from "../../../tex/history/HistoryFileView";
import { useSeatIO } from "../../files/folderPage/areas/useSeatIO";
import { useBotRunIO } from "../../files/folderPage/areas/useBotRunIO";

/** Filed today before `activity.md` has answered: nothing, one array so Inbox does not redraw. */
const NO_ENTRIES: readonly InboxActivity[] = [];

/**
 * Whatever is in front of somebody: the empty state or the phone's landing
 * page, a communications view, a folder, a conflict, or the note. Where it is
 * placed — and in which scroller — is `DocumentSurface`'s.
 */
export function BrowseDocument({
  data,
  files,
  current,
  selected,
  settled,
  compact,
  contextLabel,
  pendingNote,
  anchor,
  presence,
  drawingCollaboration,
  reading,
  nav,
  commsRoute,
  folderMenuFor,
  folderDrag,
  places,
  homeSource,
  openFolderActions,
  folderLists,
  selectAsked,
  takeSelect,
  setFolderDialog,
  noteEncryption,
  notices,
  layingOut,
  onNavigate,
  holding = false,
}: {
  data: ConsoleData;
  files: FileBrowser;
  current: ReturnType<typeof selectedContext>;
  selected: ReturnType<typeof entryAt>;
  settled: boolean;
  compact: boolean;
  contextLabel: string;
  pendingNote: BrowsePaneProps["pendingNote"];
  anchor: BrowsePaneProps["anchor"];
  presence: BrowsePaneProps["presence"];
  drawingCollaboration: BrowsePaneProps["drawingCollaboration"];
  reading: boolean;
  nav: ReturnType<typeof useConsoleNav>;
  commsRoute: ReturnType<typeof classifyCommsPath> | null;
  folderMenuFor: FolderListingState["folderMenuFor"];
  folderDrag: FolderListingState["folderDrag"];
  /** This person's pins and opens, for the phone's Home. */
  places: FolderListingState["places"];
  /** Every note and folder in this workspace, on a phone (`useHomeSource`). */
  homeSource: HomeSource;
  /** The ••• on a phone's folder page. */
  openFolderActions: FolderListingState["openFolderActions"];
  /** This device's copy, where folder pages and lists read and write notes. */
  folderLists: FolderListingState["folderLists"];
  /** "Select notes" asked from a folder page's ••• (board 16). */
  selectAsked: FolderListingState["selectAsked"];
  takeSelect: FolderListingState["takeSelect"];
  /** The pane's dialogs — a List's Archive opens the console's own. */
  setFolderDialog: FolderListingState["setFolderDialog"];
  noteEncryption: BrowseEncryption["noteEncryption"];
  notices: ReactNode;
  /** The folders after "Start fresh": being written, or just written. */
  layingOut: BrowseNoticeState["layingOut"];
  /** Where the not-found page's Search goes: the search page, for the name's words. */
  onNavigate?: BrowsePaneProps["onNavigate"];
  /**
   * The page drawn is the one already on screen, kept while the selection is
   * read (`useShownEntry`). With nothing selected that is a phone's Home, which
   * stays rather than giving way to the loading bars.
   */
  holding?: boolean;
}) {
  // Where a folder list in the open note reads its notes: this device's copy.
  // The homepage brings its own (the visitor's copy of the site), and asks nothing of a device or the server.
  const local = data.folderLists;
  /*
    The same source, handed to a folder page: its List and Board views and a
    project's property line read and change properties exactly as a list block
    in a note does. The workspace's people, by name, are what an owner menu and a sheet's person cells offer.
  */
  const people = data.members?.members;
  const memberNames = useMemo(() => (people ?? []).map((member) => member.name ?? "").filter((name) => name !== ""), [people]);
  // Tex in this note: the person's own Tex and the open note's log; its @ menu the people (who can't open it marked), then the bots (`comments/tex/`).
  const texInNote = useTexInNote({ tex: texChatTarget(data), note: noteRefOf(current?.id, files.editor), people: useMentionables(people, folderLists, { workspaceId: data.visitor !== undefined ? null : data.selectedContextId, slug: current?.slug, path: files.editor.path }) });
  // Adding, nesting and moving a project's tasks, through the console's own writes (undefined for who may not write).
  const tasks = useTaskHost(files, local === undefined ? current?.id : undefined, folderLists, setFolderDialog);
  // The one editor, lent to a folder page's side peek: the note typed in there is the editor's note, in its room.
  const editing = usePeekEditing(files, presence);
  // A folder row's arrow opens it in place from the tree's own listings (`files/NestedRows.tsx`).
  const { listings, ensureListing } = files;
  const folderNesting = useMemo(() => ({ listingOf: (path: string) => listings[path], loadListing: (path: string) => ensureListing(path) }), [listings, ensureListing]);
  const commentsHost = useProjectCommentsHost(current?.id, (data.viewer as typeof data.viewer | undefined)?.name, data.visitor !== undefined, people), lifecycleHost = useProjectLifecycleHost(current?.id, data.visitor !== undefined, people); // project comments and lifecycle, on for everyone
  // The bots page's delegate bar asks the gateway, which knows whether the seat is on for this reader (SUPA-194).
  const seat = useSeatIO(data.visitor !== undefined ? undefined : current?.id);
  // The bot runner on the bots page (SUPA-208), on for everyone (Dev, 2026-12-11): the gateway's answer says whether it runs here.
  const botRun = useBotRunIO(data.visitor !== undefined ? undefined : current?.id);
  const folderPage = useMemo(
    () =>
      folderLists === undefined || current?.id == null
        ? undefined
        : {
            source: folderLists,
            workspaceId: current.id,
            people: memberNames,
            // Who "Mine" is on a project's List: this viewer's name and address, never written anywhere.
            me: (people ?? [])
              .filter((member) => member.isMe)
              .flatMap((member) => [member.name ?? "", member.email ?? ""])
              .filter((word) => word !== ""),
            ...(tasks === undefined ? {} : { tasks }),
            ...(seat === undefined ? {} : { seat }),
            ...(botRun === undefined ? {} : { botRun }),
            ...(editing === undefined ? {} : { editing }), personal: current.kind === "personal", ...(commentsHost === undefined ? {} : { comments: commentsHost }), ...(lifecycleHost === undefined ? {} : { lifecycle: lifecycleHost }),
          },
    [folderLists, current?.id, current?.kind, people, memberNames, tasks, seat, botRun, editing, commentsHost, lifecycleHost],
  );
  /**
   * Where a phone starts, when nothing has been opened yet.
   *
   * `Empty` says "choose a note … right-click any row", which was true while
   * the tree was a drawer one press away. There are no rows on a phone now
   * until you are standing in a folder, so that sentence named a gesture with
   * nothing to perform it on and the pane was a dead end: `/console/@seyi` with
   * no `?note=` had no route to a single note in the context.
   *
   * The context's root folder *is* the context, so it is the page. This is a
   * render fallback and deliberately **not** a `select("")` — a selection
   * written here would be a third writer of the thing `useNoteAddress` owns
   * two directions of, and `noteAddress.ts` exists because that relationship
   * oscillates when more than one thing drives it.
   *
   * `null` before the root's listing has arrived, and the pane then draws
   * nothing rather than the empty state: a bucket that has not answered is not
   * a context with nothing in it, which is the rule `ConsoleData.storage` needs
   * three values for one layer up. A pointer layout keeps `Empty`, where
   * "choose a note" names a tree that is on the screen.
   */
  const landing = compact ? entryAt(files.listings, "") : null;

  /**
   * Whether what is about to be drawn is the context's own page.
   *
   * One expression rather than a check at each of the two `FolderView`s: they
   * are the same page reached two ways — selected, or landed on — and two
   * copies of "is this the root" is how a caption ends up on one and not the
   * other.
   */
  const atContextRoot = compact && (selected === null ? landing !== null : selected.path === "");

  /**
   * `R2 · notes-bucket · 62% indexed · 12 notes, 8 folders`, for the context's own
   * page.
   *
   * **This line lost its home and is being given one.** It was the file tree's
   * footer, and it was on a phone *because* a phone has no status strip — at
   * `compact` the frame draws a bottom toolbar and no status bar
   * (`features/app/frame.ts`), so without it the only way to learn how far a
   * backfill had got was to open settings, which is the state that made a stuck
   * backfill and a working one look identical for hours. A phone has no file
   * tree at all now, so the line went with the tree and the phone lost the
   * feature outright; nothing about the reason it existed changed.
   *
   * The foot of the context root page is where it lands, and `FolderView`'s
   * header carries the argument for why the root page and not every folder
   * page. Composed by `contextFootLine` so the words are still decided in one
   * place — `describeIndexProgress` is the owner-only gate as well as the
   * phrasing, and a second composition here is how a member ends up shown a
   * figure the server withheld.
   *
   * Compact only. A pointer layout says all three of these in the status strip
   * and the top bar's chip already.
   */
  const contextFoot = atContextRoot
    ? contextFootLine({
        storage: data.storage,
        fastSearch: data.fastSearch.status,
        listings: files.listings,
        // The phone's whole share of this feature: it has no file tree, so the
        // line at the foot of the context's own page is the only place a
        // number of updates can sit. Opening `activity.md` is how it is read.
        activity: data.activity,
        noteLimit: data.noteLimit,
      })
    : undefined;

  /*
    The phone's Home (2026-09-30, Apple Notes style): the workspace's own page
    at compact, in place of the root folder listing it used to be. Pinned, You
    open most, Recent and All folders — see `home/PhoneHome.tsx`. A pointer
    layout keeps the listing: its tree is on the screen beside it.
  */
  const mapRoute = useMapRoute();
  const trashRoute = useTrashRoute();
  const mailSlot = useMailSlot(compact, files.select, { presence, folderLists }); // The Mail page, in this slot
  const orgSlot = useOrgSlot(compact, { ...(folderPage === undefined ? {} : { host: folderPage }), listings: folderNesting, onSelect: files.select }); // `?org=1`: the Org chart page, in this slot
  const vaultPage = useVaultPage();
  // The phone's first page is Inbox, and All opens Folders (`home/homeView.ts`).
  const homeView = useHomeView();
  const ownSlug = ownPersonalContext(data.contexts)?.slug ?? null;
  const isMe = useCallback((by: string) => ownSlug !== null && by === `@${ownSlug}`, [ownSlug]);
  const rowHold =
    data.visitor === undefined
      ? (path: string, at: HoldPoint) => {
          // The row's own menu, as a hold on a folder page's row opens it. A row whose
          // folder this device has not listed yet has no entry to build one from.
          const entry = findEntry(files.listings, path);
          if (entry != null) folderMenuFor(parentPath(path)).onRow(entry, at);
        }
      : undefined;
  // How much of this workspace is on the device, under the Notes title (2026-10-18).
  const downloadRows = useDownloadRows(data.contexts);
  const downloadRow = useSteadyDownloadRow(downloadRows.find((row) => row.workspaceId === data.selectedContextId));
  const inShell = usePhoneShell() !== null;
  const inboxReady = (data.activity?.loaded ?? true) && (homeSource.notes.length > 0 || landing !== null);
  const phoneInbox = inShell ? (
    <PhoneNotes
      source={homeSource}
      pins={places.pins}
      recents={places.recents}
      opened={places.opened}
      entries={data.activity?.entries ?? NO_ENTRIES}
      isMe={isMe}
      ready={inboxReady}
      opening={holding ? files.selectedPath : null}
      onOpen={files.select}
      onHold={rowHold}
      onShownNotes={files.prefetchShown}
    />
  ) : (
    <PhoneInbox
      downloaded={downloadedLine(downloadRow)}
      downloading={downloadRow?.state === "downloading"}
      ledeSource={folderLists}
      onDownloads={requestSyncSheet}
      source={homeSource}
      pins={places.pins}
      recents={places.recents}
      opened={places.opened}
      entries={data.activity?.entries ?? NO_ENTRIES}
      isMe={isMe}
      onOpen={files.select}
      // Drawn at once on opening, from the phone's copy; grey rows until the edits are known.
      ready={inboxReady}
      onActions={(at) => void openFolderActions("", at)}
      onHold={rowHold}
      iconOf={files.iconOf}
      opening={holding ? files.selectedPath : null}
      onPreload={(folders) => preloadFronts(folderLists, folders)}
      onShownNotes={files.prefetchShown}
    />
  );
  // Every note and folder in this workspace, for Home and a folder page's counts: a phone only.
  const phoneFolders = (
    <PhoneHome
      title={current?.displayName ?? contextLabel}
      source={homeSource}
      pins={places.pins}
      opened={places.opened}
      recents={data.visitor === undefined ? places.recents : null}
      onShown={places.refresh}
      onOpen={files.select}
      onNewFolder={files.canEdit ? () => setFolderDialog({ kind: "newFolder", folder: "" }) : undefined}
      onHold={rowHold}
      iconOf={files.iconOf}
      onAddFolder={files.canEdit ? () => setFolderDialog({ kind: "addFolder" }) : undefined}
      handle={current?.slug == null ? undefined : atName(current.slug)}
      foot={
        contextFoot !== undefined &&
        footNeedsSaying({ storage: data.storage, fastSearch: data.fastSearch.status, noteLimit: data.noteLimit })
          ? contextFoot
          : undefined
      }
      opening={holding ? files.selectedPath : null}
      onPreload={(folders) => preloadFronts(folderLists, folders)}
      onShownNotes={files.prefetchShown}
    />
  );
  // A visitor on the homepage has no Inbox: their page is the workspace's own.
  const onNotes = data.visitor === undefined && (inShell || homeView === "inbox");
  const phoneHome = onNotes ? phoneInbox : phoneFolders;
  // What a phone's folder rows say beside their names: counts, dates, first lines, pins.
  const phoneRowsFor = useMemo(
    () =>
      compact
        ? phoneRows({ notes: homeSource.notes, folders: homeSource.folders, pins: places.pins, now: Date.now() })
        : undefined,
    [compact, homeSource, places.pins],
  );
  // What a phone draws under a folder's title: counts, faces and the latest change.
  const phoneHead = (folder: string) =>
    !compact ? undefined : (
      <PhoneFolderHead
        folder={folder}
        counts={folderCounts(
          homeSource.notes.map((note) => note.path),
          homeSource.folders,
          folder,
        )}
        entries={data.activity?.entries}
        onOpen={files.select}
        tags={folderTagTarget(folder, homeSource.notes)?.tags}
        onTag={(tag) => {
          showTagOnHome(tag);
          files.deselect();
        }}
      />
    );
  // Count this arrival for You open most: the folder on screen, or a note's folder.
  useRecordOpen(
    current?.id,
    data.visitor === undefined && current?.role !== undefined && settled,
    selected === null ? null : { path: selected.path, kind: selected.kind },
  );
  // And for Recent: the note on screen, again while this person types in it.
  useRecordRecent(
    current?.id,
    data.visitor === undefined && current?.role !== undefined && settled,
    selected?.kind === "file" ? selected.path : null,
    files.editor.path === selected?.path && files.editor.draft !== files.editor.baseline ? files.editor.draft : null,
  );

  // In storage but can't be opened: drawn with no editor, so nothing saves over it.
  const unreadable = files.unreadable ?? null;
  // The server never got to it: one page with Try again, never an empty editor under a notice.
  const didntOpen = didntOpenOnScreen(files);
  // Asked for and not there (or not shared): drawn as one page, never a notice over a skeleton.
  const notFound = notFoundOnScreen(files.notFound, files.selectedPath, pendingNote) ? (files.notFound ?? null) : null;
  // Pressing a link to a note that isn't there makes it, for who may add notes (`useLinkedNote.ts`).
  const linked = useLinkedNote({
    files,
    from: notFound ?? files.editor.path,
    follow: nav?.follow,
    onSearch: onNavigate === undefined ? undefined : (words) => onNavigate(searchHref(words, current?.slug == null ? [] : [current.slug])),
    allowed: files.canEdit && data.visitor === undefined && (notFound !== null || !files.editor.readOnly),
  });
  const whichNote = linked.asked === null ? null : <WhichNoteMenu name={linked.asked.name} paths={linked.asked.paths} anchor={linked.asked.at} onPick={linked.pick} onDismiss={linked.dismiss} />;
  // Tell the people and tools on the map which note this person has open.
  useAnnounceOpenNote(
    current?.id,
    settled && selected?.kind === "file" && mapRoute !== undefined ? selected.path : null,
    files.editor.path === selected?.path && files.editor.draft !== files.editor.baseline,
  );
  const openDocument =
    vaultPage ?? (trashRoute?.open ? (
      /*
        The Trash page (`?trash=1`), where a note would be: the tree stays
        beside it, and opening a trashed note shows it read-only with Restore.
      */
      <DocumentPage>
        <TrashPage
          workspaceId={trashRoute.workspaceId}
          compact={compact}
          onOpen={(path) => {
            trashRoute.closeTrash();
            files.select(path);
          }}
          onClose={trashRoute.closeTrash}
        />
      </DocumentPage>
    ) : mailSlot !== null ? mailSlot : orgSlot !== null ? orgSlot : mapRoute?.open && current !== null && current !== undefined ? (
      /*
        The live map (`?map=1`), where a note would be, filling the slot: the
        tree stays beside it. A note in this workspace opens as the tree opens
        one, which leaves the map; a note in another opens at its own address.
      */
      <MapPage
        data={data}
        compact={compact}
        onOpenNote={(workspaceId, path) => {
          if (workspaceId === current.id) {
            files.select(path);
            mapRoute.closeMap();
            return;
          }
          const slug = data.contexts.find((c) => c.id === workspaceId)?.slug;
          if (slug !== undefined) mapRoute.openNoteIn(slug, path);
        }}
      />
    ) : current && files.selectedPath && isHistoryView(files.selectedPath) ? (
      // A chat's history file opens as the chat's history, never as its JSON (`tex/history/`). It owns its scroller and margin.
      <HistoryFileView path={files.selectedPath} workspace={current} own={ownPersonalContext(data.contexts)} />
    ) : unreadable !== null && unreadable === files.selectedPath ? (
      <UnreadableNote
        onRetry={() => files.select(unreadable)}
        notices={compact ? notices : null}
      />
    ) : didntOpen !== null ? (
      <DidntOpenNote path={didntOpen} trying={files.opening === didntOpen} onRetry={() => files.select(didntOpen)} />
    ) : notFound !== null ? (
      // With no entry for it, the surface draws the band and path itself (`DocumentSurface`); passing them too doubled them.
      <NotFoundPage path={notFound} files={files} slug={current?.slug} contextLabel={contextLabel} compact={compact} nav={nav}
        onCreate={linked.create !== undefined && isMarkdown(notFound) ? (at) => linked.create?.(notFound, at) : undefined}
        onNavigate={onNavigate} notices={compact && selected !== null ? notices : null} />
    ) : selected === null ? (
      /*
        Nothing, rather than "Choose a note", while something is on its way.

        Reported from a hard refresh of `/console/@seyi?note=…`: this region
        drew the context's name in a heading over a line telling somebody to
        choose a note — on a URL that had already chosen one. A round trip's
        worth of the opposite of what is about to happen, and then a jump.
        Blank is not a nice state either; it is a quiet one, and it is honest
        about a document that is on its way.

        **There are two gaps, and the first fix only closed one of them.**
        `pendingNote` covers the URL being read before the browser has acted on
        it, and it is `null` again the instant `select` lands — after which
        `selectedPath` names a note whose *body* is still a Convex action away,
        `entryAt` has nothing to answer with, and the empty state came back for
        the whole read. Filmed on a phone: about a tenth of a second of the
        first gap and a quarter of a second of the second. `files.opening` is
        the browser's own answer to "the selection has not arrived yet", and it
        clears on a failed read — so a note that genuinely will not open lands
        back here, under its notice, instead of on a blank page.
      */
      (pendingNote == null && files.opening === null) || (holding && compact && landing !== null) ? (
        layingOut !== null ? (
          /*
            The folders "Start fresh" promised, being written — drawn here,
            where a note would be, in the column beside the sidebar. It was a
            card in the notice band first, which spanned the whole pane and
            pushed the workspace it was announcing off the screen.
          */
          <LayingOutPage
            contextLabel={contextLabel}
            done={layingOut === "done"}
            standard={current?.structureTemplate !== "custom"}
            shared={current?.kind === "shared"}
          />
        ) : !compact ? (
          <Empty />
        ) : landing === null && !onNotes ? null : (
          // Notes draws at once on opening, its header and grey rows standing in
          // for what is still on its way (Dev2, 2026-10-18: "when I open the app,
          // it's just a blank black screen").
          phoneHome
        )
      ) : opensAsDocument(files.opening ?? pendingNote ?? "") ? (
        // A note on its way with nothing yet to draw it from: say so. The surface
        // draws the band itself with nothing selected, so it is not passed in twice.
        <NoteLoading />
      ) : null
    ) : commsRoute?.kind === "channel-day" ? (
      /*
        Not in a DocumentPage: a channel's day owns its scroller, to scroll to
        an anchored message on open, and pads its own page, as a note does. A
        wrapper here would take the height that scroller needs. See
        `documentOwnsScroller` in DocumentSurface.
      */
      <ChannelDayView
        key={selected.path}
        channel={commsRoute.channel}
        account={commsRoute.account}
        date={commsRoute.date}
        path={selected.path}
        files={files}
        anchor={anchor}
      />
    ) : selected.kind === "folder" && atContextRoot ? (
      phoneHome
    ) : selected.kind === "folder" ? (
      <OrganizationBrowserPage context={organizationFolderContext(data, selected)} compact={compact} {...(folderPage === undefined ? {} : { host: folderPage })} listings={folderNesting} onSelect={files.select}>
        <FolderView
          entry={selected}
          listing={files.listings[selected.path]}
          canSetVisibility={files.canSetVisibility}
          contextLabel={contextLabel}
          // `undefined` for every folder but the root — see `atContextRoot` and
          // `FolderView`'s header.
          foot={contextFoot}
          onSelect={files.select}
          // The row pressed shows it is opening while this page is kept for it (`useShownEntry`).
          opening={holding ? files.selectedPath : files.opening}
          menu={folderMenuFor(selected.path)}
          drag={folderDrag}
          pendingStateFor={files.pending?.stateFor}
          page={folderPage}
          phoneHead={phoneHead(selected.path)}
          phoneButtons={
            compact ? (
              <PhoneFolderButtons
                onNewFolder={files.canEdit ? () => setFolderDialog({ kind: "newFolder", folder: selected.path }) : undefined}
                onActions={(at) => void openFolderActions(selected.path, at)}
              />
            ) : undefined
          }
          phoneRows={phoneRowsFor}
          iconOf={files.iconOf}
          nesting={folderNesting}
          askSelect={selectAsked?.folder === selected.path ? { ...(selectAsked.path === undefined ? {} : { path: selectAsked.path }) } : false}
          onAskTaken={takeSelect}
        />
      </OrganizationBrowserPage>
    ) : files.opening === selected.path && files.editor.path !== selected.path ? (
      /*
        A note the listing names, whose body is still on its way. The editor
        here would be empty, with its "Write in markdown…" placeholder, over a
        note that is not — see `NoteLoading`. Every note open draws this
        (Dev, 2026-12-21): `useShownEntry` no longer keeps the last note or
        Notes home up while a note is read. On a phone the surface draws the
        path and the notices above it (`noteComing`).
      */
      <NoteLoading />
    ) : files.conflict?.path === selected.path ? (
      /*
        A conflict takes the region.

        Not a strip under the note and not a modal over it: answering one means
        reading two versions and, where a merge is possible, editing a proposed
        third before anything is saved. That is a document-sized surface, and
        putting it anywhere but here would mean two places to make one decision.

        Pinned to `selected.path` for the reason the share dialog is: this pane
        is reconciled with no `key` across a context switch, and a resolver
        still showing the previous note's two versions would offer to write one
        of them at the path now selected.

        Everything else stays reachable — the tree, the tabs and the rail are
        outside this region — so the conflict never strands anybody on a train
        the way blocking the whole editor would.
      */
      <ConflictResolver
        review={files.conflict}
        onKeepTheirs={files.useTheirs}
        onResolveWith={files.resolveWith}
      />
    ) : (
      routineNote(
      <NoteEditor
        state={files.editor}
        canEdit={files.canEdit}
        reading={reading}
        presence={presence}
        drawingCollaboration={drawingCollaboration}
        visibility={selected?.kind === "file" ? selected.visibility : undefined} say={files.say}
        /*
          `activity.md` is drawn as a list rather than as its own source — see
          `ActivityPage`. Passed from here because this is where the console's
          data and the note on screen meet; the editor decides nothing about
          which context it is in.
        */
        activity={data.activity}
        // Name the bucket only where the owner brought one (SUPA-199 copy call).
        ownBucket={data.storage != null && data.storage.managed !== true}
        // A person signs with their handle; a visitor comments locally, like they edit.
        commenter={commenterFor(data.viewer?.name, data.visitor !== undefined)}
        // An owner may delete anyone's comments; everyone else only their own.
        commentModerator={data.visitor === undefined && capabilitiesForRole(current?.role).isOwner}
        texInNote={texInNote}
        onSignInToComment={data.visitor?.signIn}
        // A visitor's edits stay in their tab; the foot must not say "bucket".
        local={data.visitor !== undefined}
        activityShared={(data.members?.members?.length ?? 1) > 1}
        /*
          Owner-only, and the rule is `capabilities.ts`'s rather than this
          expression's. Editing the activity file by hand is editing the record
          of who changed what — the authority Share and visibility are, not the
          "may write notes" an editor has. The server refuses everyone else
          anyway: the file is private, so a member or an editor never reads it
          and is served the filtered rendering instead.
        */
        activityEditable={canEditActivity(capabilitiesForRole(current?.role))}
        onOpenNote={(path) => files.select(path)}
        /*
          The one write a `member` gets. `canEdit` above is false for that role
          and this is still passed: a form block is how somebody who cannot
          write notes files a bug in a workspace they are a read-only member
          of, which is the case the feature was built for.
        */
        /*
          Plugin completions. Absent for anyone whose runtime has no actions —
          a non-owner, or a console with no plugin running — and the editor then
          installs no completion extension at all.
        */
        onSuggest={data.pluginRuntime?.actions?.askSuggestions}
        onPickSuggestion={data.pluginRuntime?.actions?.applySuggestion}
        onPreviewLinks={data.pluginRuntime?.actions?.askPreviews}
        onSubmitForm={files.submitForm}
        onReadFormResponses={files.readFormResponses}
        onVoteForm={files.voteForm}
        onUpdateFormResponse={files.updateFormResponse}
        onRetractFormResponse={files.retractFormResponse}
        folderLists={folderLists}
        people={memberNames}
        /*
          Images in the note: where the bytes come from, where a pasted one
          goes, and where a refusal is said. All three from `files`, because the
          note on screen is the one it already knows about — see `loadImage`.
        */
        onLoadImage={files.loadImage}
        onStoreImage={files.storeImage}
        onImageProblem={files.say}
        notices={compact ? notices : null}
        onChange={files.setDraft}
        onSave={files.save}
        onTitleCaret={files.setTitleCaret}
        titleNote={files.titleEdit?.path === files.editor.path ? files.titleEdit.note : null}
        titleFocus={files.titleFocus}
        // In the trash: read-only, Restore the way back (`trashed.tsx`).
        trashed={trashedViewOf(files, people)}
        nameEdit={trashedViewOf(files) === undefined ? noteNameEdit(files, files.editor.path, files.editor.readOnly) : undefined}
        onDiscard={files.discard}
        onUseTheirs={files.useTheirs}
        onKeepMine={files.keepMine}
        /*
          FOLLOWING A LINK IS NOT THE SAME OPERATION AS TAPPING A NOTE IN THE
          TREE, AND TREATING IT AS ONE IS WHAT LOST THE NOTE YOU CAME FROM.

          This was `files.select`, on the argument that one navigation path
          means one unsaved-changes guard, one URL mirror and one remembered
          place. All three of those are still true — `nav.follow` calls the
          same `select` and honours the same refusal — and the argument was
          missing the tab: a selection opens a *preview* tab, which the next
          selection REPLACES, so following a link from A to B and then B to C
          left one tab and no way back to A but the tree.

          `nav.follow` pins it and puts it right of the tab it came from, and
          `"background"` (⌘-click) opens it without moving anybody. See
          `useTabs` and `ConsoleNavContext`.

          `undefined` where there is no console layout above this pane — the
          landing page's demo — and the editor then draws links as plain text
          rather than as a control that does nothing.
        */
        onOpenLink={followOrMake(nav?.follow, linked.press, files)}
        onMissingNote={linked.press === undefined ? undefined : (target, at) => linked.press?.(target, undefined, at)}
        // A drawn `#tag` shows the notes carrying it; see `ConsoleNav.openTag`.
        onOpenTag={nav?.openTag}
        // The file tree's own listings, unioned with the search index's
        // docmap — see `linkPaths` on `FileBrowser` and "L1" in
        // `docs/decisions/app-and-console.md`. `knownNotePaths(files.listings)`
        // alone was the whole answer before the index existed, and was blind
        // to every note in a folder nobody had expanded — which on a phone,
        // where no file tree is drawn at all, was close to every note.
        notePaths={files.linkPaths}
        notePathsWhole={files.notePathsIndexed === true}
        /*
          Absent wherever there is no context to run the passphrase machinery
          against — `noteEncryption` refuses cleanly with no workspace, but a
          console with no router or no context at all (the landing page's
          demo) has nowhere for a write to land anyway, and `undefined` here
          is what falls a passphrase note back to the plain envelope treatment
          every other encrypted note gets.
        */
        encryption={
          !settled || current?.id === undefined
            ? undefined
            : {
                controller: noteEncryption,
                onWritten: () => files.select(selected.path),
              }
        }
      />,
      )
    ));

  // Always the one wrapper: a picker that added it would mount the editor again and lose the caret.
  return <>{openDocument}{whichNote}</>;

  /*
    A routine note's run bar and recent runs ask the control plane through this
    provider (`routines/RoutineHost.tsx`). Only the live console has one to
    ask, so the demo's editor is handed over bare and draws neither.
  */
  function routineNote(editor: ReactNode) {
    return data.routines === true ? (
      <RoutineProvider workspaceId={current?.id} shared={current?.kind === "shared"} path={files.editor.path} canEdit={files.canEdit}>
        {editor}
      </RoutineProvider>
    ) : (
      editor
    );
  }
}
