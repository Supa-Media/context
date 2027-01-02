import { visibilityTierForRole } from "../visibility";
import { useBotDirectory } from "../faces/useBotDirectory";
import { useEffect, useState, useSyncExternalStore } from "react";
import { isDrawingPath } from "@context/drawings";
import { View } from "react-native";
import { Reveal } from "../../design/components/Reveal";
import { useConsoleNav } from "../ConsoleNavContext";
import { anchorOnScreen } from "../followedAnchor";
import { useSurfacePadding } from "../../app/Screen";
import { useThemedStyles } from "../../design/theme";
import { ExplorerDialogs } from "../files/Explorer";
import { useReadMode } from "../files/readMode";
import { useDeclaredView } from "../files/viewMode";
import { isMarkdown, opensAsDocument } from "../files/paths";
import { isPagePath } from "@context/shared/src/pages/index.cjs";
import { entryAt } from "../files/tree";
import { atName } from "../format";
import { cloudIdOf } from "../cloudId";
import { selectedContext } from "../types";
import { opensLocalNotes } from "../files/device/localNotesDoor";
import { canHostLocally } from "../storage/useLocalHosting";
import { NEW_WORKSPACE_ROUTE } from "../../workspace/create";
import { classifyCommsPath } from "../communications/paths";
import { didntOpenOnScreen } from "./browsePane/DidntOpenNote";
import { BrowseDocument } from "./browsePane/BrowseDocument";
import { usePhoneShell } from "../phoneShell/PhoneShellContext";
import { PhoneTopPage } from "./browsePane/PhoneTopPage";
import { notFoundOnScreen } from "../files/notFound";
import { OlderEditPage } from "../files/olderEdits/OlderEditPage";
import { BrowseNoteHead } from "./browsePane/BrowseNoteHead";
import { NoteBar } from "./browsePane/NoteBar";
import { NoteBarExtra } from "./browsePane/NoteBarExtra";
import { trashedViewOf } from "../files/noteEditor/trashed";
import { saveChip } from "../files/status";
import { noteSays, ownerNameOf } from "../layout/noteSays";
import { useShowInNoteBar } from "../presence/noteBarPresence";
import { BrowseNotices } from "./browsePane/BrowseNotices";
import { BrowseShareDialog } from "./browsePane/BrowseShareDialog";
import { DocumentSurface } from "./browsePane/DocumentSurface";
import type { BrowsePaneProps } from "./browsePane/props";
import { makeStyles } from "./browsePane/styles";
import { useFirstNote } from "./browsePane/useFirstNote";
import { useBrowseNotices } from "./browsePane/useBrowseNotices";
import { useFolderListing } from "./browsePane/useFolderListing";
import { ListingMenu } from "./browsePane/ListingMenu";
import { useShownEntry } from "./browsePane/useShownEntry";
import {
  folderPageReady,
  pageCacheVersion,
  preloadFolderPage,
  preloadFronts,
  subscribePageCache,
} from "../files/folderPage/pageCache";
import { PRELOAD_AREAS } from "../files/folderPage/areaPreloadHere";
import { projectList } from "../plugins/appViews";
import { areasOnIn } from "../plugins/areasOn";
import { appInstalled } from "../plugins/contextPlugins";
import { areasFolderNow, inProjectsNow } from "../files/jobIcons/jobFoldersNow";
import { absentDataFolderEntry } from "../files/data/absentDataFolder";
import { NoteIntentContext, ShownNotesContext } from "../files/noteIntent";
import { FOLDERS_PAGE, useHomeView } from "../home/homeView";
import { usePhoneHistory } from "../home/phoneHistory";
import { goToLevel, HOME_LABEL } from "../home/phoneBack";
import { useMapRoute } from "../map/live/MapRouteContext";
import { useMailRoute } from "../appDoors/mail/route";
import { MeetingNoteFrame } from "../../meetings/host/MeetingNoteFrame";
import { useMeetingRoute } from "../meetingPage/MeetingRouteContext";
import { useOrgRoute } from "../appDoors/organization/address";

/**
 * Browse — the note, and nothing between you and it.
 *
 * The tab strip is *not* here. It is chrome belonging to the editor region, so
 * the layout draws it above this pane — which also keeps one tab state in the
 * app rather than one per pane that mounts.
 *
 * ## What this pane used to be
 *
 * The whole file editor: a 246px tree beside the note, a "New note / New
 * folder" toolbar above the tree, a pane heading with a paragraph explaining
 * what markdown is, and — above every document — a card header carrying the
 * file name, two chips and a byte count, and beneath *that* a row of seven
 * buttons: Rename, Move, Duplicate, Copy, Cut, Archive, Delete…
 *
 * All of it is gone, and every operation still exists. The tree became a region
 * of the frame (`files/Explorer.tsx`); the buttons became the row's own
 * right-click menu and long-press sheet; the card header became a one-line
 * breadcrumb at the top of the region.
 *
 * On a phone even that line has gone, because Obsidian spends nothing on it:
 * the note names itself with an inline title inside the document, its
 * visibility is a Properties row, and Share is in the top bar's trailing
 * group. What is left at that density is one full-bleed scroll surface with
 * the document on it and the chrome floating over both ends. A pointer layout
 * keeps the tab strip and the breadcrumb — there the line is a region header
 * that also carries folder navigation, which an inline title cannot.
 *
 * ## Why the note is no longer in a card
 *
 * A bordered, rounded, inset card is right for a *widget on a page* and wrong
 * for the primary surface of an application. It cost 16px of padding, a border
 * and a radius on all four sides of the thing people actually came to read, and
 * it drew a boundary around the one element that should extend to the edges of
 * its region. The editor now fills what it is given.
 */
export function BrowsePane({
  data,
  presence,
  drawingCollaboration,
  /**
   * Opens this context's settings. Absent where there is nowhere to go, and the
   * control is then not rendered rather than rendered dead.
   */
  onOpenSettings,
  pendingNote,
  anchor,
  onNavigate,
  onConnectAgent,
  summary,
}: BrowsePaneProps) {
  const styles = useThemedStyles(makeStyles);
  const files = data.files;
  // Following a link, and the breadcrumb's `‹ ›`. `null` outside a console
  // layout — the landing page's demo pane — see `ConsoleNavContext`.
  const nav = useConsoleNav();
  const current = selectedContext(data);
  const contextLabel = atName(current?.slug ?? "your context");

  /*
    `entryAt`, not `findEntry`: a folder reached by a link, a restored tab or a
    reload with the tree collapsed has no parent listing to be found in, and
    this pane used to answer that with its "choose a note" empty state — over a
    folder whose contents had already arrived. See `entryAt`.
  */
  const known =
    files.selectedPath === null
      ? null
      : entryAt(files.listings, files.selectedPath, files.editor);
  /*
    The data folder not made yet (`data/absentDataFolder.ts`): its listing
    answers not-found, which used to take the selection with it, so the Data
    page drew for a moment and went. Drawn as that folder's Data page instead.
  */
  const absentData = files.selectedPath === null || known !== null ? null : absentDataFolderEntry(files.listings, files.selectedPath);
  const target = known ?? absentData;

  /**
   * Whether the file browser is talking about the context the console is on.
   *
   * They differ for the commits between pressing another context and the
   * browser resetting under it — the same lag `noteAddress.ts` waits out, from
   * the other end. Everything else in this pane is drawn from the browser's own
   * state and is therefore internally consistent while that happens; the
   * **breadcrumb is not**, because its head is `CurrentContextPill`, which is
   * built from the console's selection and moves first.
   *
   * So for those commits the band would read `@supa / 1-projects / a-note-in-seyi`
   * — one context's pill over another context's path, which is a sentence that
   * has never been true. Nothing rather than a stale path: the pill alone is
   * honest, it is where the switch is going, and the path arrives with the
   * listing a moment later.
   *
   * **The pointer layout's region header gets the same guard**, because it has
   * the same seam for the same reason: its leading segment is `contextLabel`,
   * which comes from the console, over folders that come from the browser. It
   * takes the note's action row with it, which is right rather than incidental
   * — Share and the scope lock act on the open note, and for those commits the
   * open note belongs to the context being left.
   */
  const settled = files.contextId === data.selectedContextId;

  /**
   * The note the share dialog is open for, or `null`.
   *
   * Held here rather than lifted into `Explorer`'s dialog union: that state
   * belongs to the *tree*, and this is the editor region. Two entry points to
   * one dialog is not two dialogs — `ShareDialog` holds nothing of its own
   * beyond a draft recipient.
   */
  /*
    Reading mode, from the bus the layout's eye writes to. `NoteEditor` takes
    it as a prop and reaches for nothing itself — see the comment on `reading`
    there, and `files/readMode.ts` for why this is a bus and not the route.
  */
  const reading = useReadMode();
  /*
    …and the other half of it: what the note itself asked for. A page built
    around a `form` fence is only usable while it is read, so its author can say
    so in the frontmatter and everybody who opens it lands on the form rather
    than on the code fence that draws it. `files/viewMode.ts` holds the reader,
    the vocabulary and the rule that the person's own press outranks the file.

    The identity passed is the **context and the path together**: this pane is
    reconciled with no `key` across a context switch (see the share dialog
    below), so two contexts' `1-projects/plan.md` are one string apart, and
    under PARA conventions that is a collision waiting rather than a hypothesis.
    `editor.path` moves only when a body arrives with it — `useFileBrowser`
    dispatches `opened` with the note — so there is no frame in which this is
    asked about a note whose text has not landed.
  */
  useDeclaredView(
    files.editor.path === null ? null : `${files.contextId ?? ""}:${files.editor.path}`,
    files.editor.draft,
    files.editor.path,
  );
  const [sharing, setSharing] = useState<string | null>(null);
  /**
   * How wide the note's column is, so the breadcrumb can start where its text
   * does.
   *
   * Measured rather than derived from the window: this row is inside the
   * editor region, and how much of the window that region gets depends on the
   * explorer's width, which somebody drags. `0` until the first layout, which
   * `noteGutterFor` floors to the plain gutter — the same answer as a window
   * too narrow for the measure, so the first frame is never wrong in a
   * direction anybody sees.
   */
  const [headWidth, setHeadWidth] = useState(0);

  const {
    folderMenu,
    setFolderMenu,
    folderDialog,
    setFolderDialog,
    encryption: {
      noteEncryption,
      announceNoteLock,
      lockBusy,
      setLockBusy,
      lockError,
      setLockError,
    },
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
    holdSelect,
  } = useFolderListing({ files, contextLabel, settled, current, data, onShare: files.canShare ? setSharing : undefined });
  // The workspace's bots and their logos, so a comment, an activity line or a face in the pile names the bot (`faces/botIdentity.ts`).
  const tier = visibilityTierForRole(data.contexts?.find((each) => each.id === data.selectedContextId)?.role);
  useBotDirectory(folderLists, data.visitor !== undefined ? null : cloudIdOf(selectedContext(data)), tier === "unknown" ? null : tier);
  /*
    A folder page is drawn from three reads besides its listing (`pageCache`):
    until they land the page on screen stays, and the press that chose the
    folder has already started them. Re-rendered as each one lands.
  */
  useSyncExternalStore(subscribePageCache, pageCacheVersion, pageCacheVersion);
  const folderPending =
    compact &&
    absentData === null &&
    target !== null &&
    target.kind === "folder" &&
    classifyCommsPath(target.path) === null &&
    (!inProjectsNow(target.path) || (projectList !== undefined && appInstalled(data.contextPlugins, projectList.app))) &&
    !folderPageReady(folderLists, target.path);
  const pendingFolder = folderPending && target !== null ? target.path : null;
  useEffect(() => {
    if (pendingFolder === null) return;
    const controller = new AbortController();
    preloadFolderPage(folderLists, pendingFolder, { priority: "page", signal: controller.signal });
    return () => controller.abort();
  }, [pendingFolder, folderLists]);
  // A note takes the region at once; a folder page waits until it is ready to
  // swap in. See `useShownEntry`.
  const workTab = usePhoneShell()?.work.at === "projects";
  const { entry: selected, holding } = useShownEntry({
    target,
    contextId: files.contextId,
    selectedPath: files.selectedPath,
    opening: files.opening,
    editorPath: files.editor.path,
    // The phone's bar already says Projects, so what is under it can't go on being Home.
    waiting: folderPending && !workTab,
  });
  /*
    The Areas folder's page waits on its notes and each area's metrics.csv,
    where the Projects List is drawn from the listing at hand: so they are read
    as soon as the workspace is listed (`areas/preloadAreas.ts`). A personal workspace's
    Areas folder is the plain listing and reads none of it, nor does one with Areas off.
  */
  const rootListing = files.listings[""];
  const areasRoot = rootListing?.entries.some((each) => each.kind === "folder" && each.path === areasFolderNow()) ? areasFolderNow() : null;
  const readsAreas = current !== null && current.kind !== "personal" && areasOnIn(data.contextPlugins) === true;
  useEffect(() => {
    if (!readsAreas || areasRoot === null || PRELOAD_AREAS === null) return;
    const controller = new AbortController();
    PRELOAD_AREAS(folderLists, areasRoot, { priority: "readAhead", signal: controller.signal });
    return () => controller.abort();
  }, [readsAreas, areasRoot, folderLists]);
  // Reading the workspace root is not an instruction to enumerate Projects.
  // The navigation preload above shares a single read with the selected page.
  // Whatever the listing on screen names, its folders' front notes are read ahead (`preloadFronts`).
  const shownListing = files.listings[selected?.kind === "folder" ? selected.path : ""];
  useEffect(() => {
    if (!compact || shownListing === undefined) return;
    const controller = new AbortController();
    preloadFronts(
      folderLists,
      shownListing.entries.filter((each) => each.kind === "folder").map((each) => each.path),
      { priority: "readAhead", signal: controller.signal },
    );
    return () => controller.abort();
  }, [compact, shownListing, folderLists]);
  /*
    The two bands the floating chrome occupies, spent as content padding at
    both ends.

    Nothing in this region is pushed clear of the chrome any more. The region
    runs full-bleed from the top of the glass to the bottom, the bars lie over
    it, and the scroller inside pays for them in `contentContainerStyle` — so
    the first line and the last can both be scrolled out from under, and
    everything in between passes behind. That is the whole of what
    `FrameApi.contentInsets` is for, and until this change only the bottom half
    of it was being used: the top band carried a breadcrumb, so the region was
    padded down past the chrome and the note began underneath it.
  */
  const padding = useSurfacePadding();
  const olderEdits = files.olderEdits?.open == null ? null : files.olderEdits;

  const {
    noStorage,
    setup,
    layingOut,
    storageMigration,
    missingFolders,
    intro,
    introAnswer,
    introVisible,
    hasNotice,
  } = useBrowseNotices({
    data,
    files,
    current,
    compact,
    onNote: selected?.kind === "file",
    // The not-found page is the one message on screen (Dev, 2026-11-03).
    quiet: notFoundOnScreen(files.notFound, files.selectedPath, pendingNote),
  });

  // These pages replace the folder surface, so the folder notice alignment does not apply to them.
  const mapPage = useMapRoute()?.open === true && current != null;
  const mailPage = useMailRoute()?.open === true;
  const orgPage = useOrgRoute()?.open === true;
  const meetingPage = (useMeetingRoute()?.at ?? null) !== null;
  useFirstNote({ data, files, current, pageOpen: pendingNote != null || mapPage || mailPage || orgPage || meetingPage });

  /**
   * What this pane has to say about the note, above it.
   *
   * A node rather than inline JSX because on a phone it belongs **inside** the
   * scroll surface — it is part of the document's flow, not a band pinned above
   * it — and the scroller a note lives in belongs to `NoteEditor` (see the
   * `notices` prop there and `NoteAccessory` for why). A pointer layout keeps
   * it where it was, above a region that scrolls itself.
   */
  const notices = (
    <Reveal open={hasNotice}>
    {!hasNotice ? null : (
    <BrowseNotices
      data={data}
      files={files}
      current={current}
      compact={compact}
      onOpenSettings={onOpenSettings}
      onNavigate={onNavigate}
      onConnectAgent={onConnectAgent}
      setup={setup}
      introVisible={introVisible}
      intro={intro}
      introAnswer={introAnswer}
      storageMigration={storageMigration}
      missingFolders={missingFolders}
      onNote={selected?.kind === "file"}
      onFolder={selected?.kind === "folder" && !mapPage && !mailPage && !orgPage && !meetingPage}
    />
    )}
    </Reveal>
  );

  /**
   * The three things that can be in front of somebody, built once.
   *
   * They are placed differently at the two densities — a phone scrolls a folder
   * listing as a page and hands a note its own scroller — and building them
   * here rather than in each branch is what stops the two placements drifting
   * into two sets of props.
   */
  // The editor holds the note on screen: the room, the text and the trash state are then this note's.
  const held = selected?.kind === "file" && files.editor.path === selected.path;
  // On a phone the bar over the note is the frame's, so who else is here is handed up to it.
  useShowInNoteBar(compact && held ? (presence ?? null) : null);

  /**
   * What a selected path is, for the communications console — or `null` when
   * it is an ordinary note or folder. Computed once and read three times
   * below rather than three separate calls, so all three branches agree with
   * each other by construction.
   */
  const commsRoute = selected === null ? null : classifyCommsPath(selected.path);
  /*
    An Excalidraw note open in the editor fills the region the way the map
    does: no reading margin around the canvas (owner, 2026-10-30). Only once
    its body is the editor's, and not while a conflict or an encrypted note's
    envelope stands where the canvas would be. A phone keeps its own page.
  */
  const drawingPage =
    !compact &&
    selected?.kind === "file" &&
    isDrawingPath(selected.path) &&
    files.editor.path === selected.path &&
    !files.editor.encrypted &&
    files.conflict?.path !== selected.path;
  // Not a chat's history, a sheet, a page or two versions side by side: those draw inside the region's own margin.
  const writtenNote =
    selected?.kind === "file" &&
    commsRoute === null &&
    isMarkdown(selected.path) &&
    !isPagePath(selected.path) &&
    files.conflict?.path !== selected.path;
  // Inbox or Folders, when nothing is open on a phone (`home/homeView.ts`).
  const homeView = useHomeView();
  // Every page a phone shows, in order, so ‹ goes back to the one before (`phoneHistory.ts`).
  usePhoneHistory(compact && !mapPage && !mailPage && !orgPage && !meetingPage ? (selected?.path ?? (homeView === "folders" ? FOLDERS_PAGE : "")) : null, files.contextId ?? null);

  const openDocument = (
    <BrowseDocument
      data={data}
      files={files}
      current={current}
      selected={selected}
      settled={settled}
      compact={compact}
      contextLabel={contextLabel}
      pendingNote={pendingNote}
      // The address's own anchor, else a followed link's (`followedAnchor.ts`).
      anchor={anchorOnScreen(selected?.path ?? null, anchor ?? null, nav?.followed ?? null)}
      presence={presence}
      drawingCollaboration={drawingCollaboration}
      reading={reading}
      nav={nav}
      commsRoute={commsRoute}
      folderMenuFor={folderMenuFor}
      folderDrag={folderDrag}
      setFolderDialog={setFolderDialog}
      places={places}
      homeSource={homeSource}
      openFolderActions={openFolderActions}
      folderLists={folderLists}
      selectAsked={selectAsked}
      takeSelect={takeSelect}
      noteEncryption={noteEncryption}
      notices={notices}
      layingOut={layingOut}
      noStorage={noStorage ? {
        local: current?.hosting === "local",
        host: data.macHost,
        macApp: canHostLocally() && !opensLocalNotes(),
        owner: current?.role === "owner" && data.members?.actions?.iAmOwner !== false,
        onConnect: onOpenSettings ? () => onOpenSettings("storage") : undefined,
      } : null}
      onNavigate={onNavigate}
      holding={holding}
    />
  );

  const opening = files.opening ?? pendingNote ?? "";
  const didntOpen = didntOpenOnScreen(files);
  const noteComing =
    selected === null
      ? didntOpen !== null ? didntOpen : !holding && opensAsDocument(opening) ? opening : null
      : selected.kind === "file" && commsRoute === null && files.opening === selected.path && files.editor.path !== selected.path ? selected.path : null;

  return (
    <NoteIntentContext.Provider value={files.prefetch}>
    <ShownNotesContext.Provider value={files.prefetchShown}>
    <View style={styles.region}>
      {/*
        The breadcrumb is drawn for a selected *folder* too, not only a note —
        **and only on a pointer layout.**

        It used to be `kind === "file"` only, and `FolderView` prints the
        folder's own name with no path — so two folders called `notes` were the
        same screen, and there was nowhere that said which one you were in. That
        matters beyond orientation: the toolbar's `+` writes into the selected
        folder, and this line is what names it.

        ## Why a phone has none

        Obsidian on iOS has no breadcrumb, and that is not an omission: the note
        names itself with an inline title at the top of its own text, and a full
        path pinned *above* the document is a second band of chrome under a bar
        that is already floating there — the two rows this branch exists to
        collapse into one — costing the note its first screen.

        So at `compact` the three things this row carried have each gone
        somewhere they belong rather than being deleted: the note's name is the
        inline title inside the document (`NoteEditor`), the visibility chip is
        a Properties row (also `NoteEditor` — `visibility:` is filing metadata),
        and Share is in the top bar's trailing group (`_layout`, where Obsidian
        puts the ⋯ container).

        **The fourth thing it carried was folder navigation.** On a phone that
        is the ‹ back button at the top left, naming the folder above
        (`home/phoneBack.ts`, owner's review 2026-10-01) — the path row that did
        it before is gone, and who else is here is in the frame's bar over the note.
      */}
      {/* Not over the map: it names the note under it, which is not on screen. */}
      {selected === null || !settled || compact || mapPage || mailPage || orgPage || meetingPage ? null : selected.kind === "file" ? (
        <NoteBar
          data={data}
          files={files}
          entry={selected}
          contextLabel={contextLabel}
          {...(held && presence !== undefined ? { presence } : {})}
          you={data.viewer?.name ?? null}
          say={noteSays({
            sync: files.sync,
            save: held ? saveChip({ editor: files.editor, now: Date.now(), trashed: files.trashed != null }) : null,
            canEdit: files.canEdit,
            readOnly: selected.readOnly === true,
            owner: ownerNameOf(data.members.members),
            wide: true,
          })}
          {...(held && trashedViewOf(files) !== undefined ? { trashed: trashedViewOf(files, data.members?.members) } : {})}
          onShare={
            // The homepage's visitor copies a link; see `VisitorActions`.
            data.visitor !== undefined ? data.visitor.share : files.canShare ? setSharing : undefined
          }
          openCrumbMenu={openCrumbMenu}
          setDialog={setFolderDialog}
          extra={held ? <NoteBarExtra files={files} path={selected.path} presence={presence} summary={summary} /> : null}
        />
      ) : (
        <BrowseNoteHead
          files={files}
          selected={selected}
          nav={nav}
          headWidth={headWidth}
          setHeadWidth={setHeadWidth}
          onShare={
            // The homepage's visitor copies a link; see `VisitorActions`.
            data.visitor !== undefined ? data.visitor.share : files.canShare ? setSharing : undefined
          }
          openCrumbMenu={openCrumbMenu}
        />
      )}

      {/*
        The dialog is pinned to the note it names, and to the capability that
        opened it, because neither of those holds still while it is on screen.

        `<Slot/>` in `app/(app)/(workspace)/_layout.tsx` reconciles this pane by
        component type with **no `key`**, so `sharing` survives
        `/console/@a` → `/console/@b` — the same mechanism `Explorer.tsx`
        documents for its own callbacks. Left unchecked, the dialog stayed open
        across a context switch still titled after the old context's note, and
        submitting called the *new* context's `share` with the *old* context's
        path. `createShare` checks `requireWorkspaceRole(owner)` and the path's
        syntax, never that the path exists in that workspace — so under PARA
        conventions, where `1-projects/plan.md` plausibly exists in both, the
        owner grants a recipient read access to a note they did not aim at.

        `files.canShare` is re-checked for the reason the button reads it
        inline: it is `canEdit && isOwner`, so it moves independently, and this
        codebase treats a control that is present and refused as the defect
        rather than the refusal.

        It closes the keyboard route as a side effect, and that is worth
        knowing rather than rediscovering. `BrowsePane` reports no
        `onOverlayChange`, so `scopeForFocus` answers `global` with this dialog
        open and every GLOBAL binding in `keymap.ts` still fires behind it —
        ⌘K can change the selection under the dialog. Pinned to the selection,
        the dialog closes rather than acting on a stale path. The missing
        overlay channel is filed separately; this is not a substitute for it.

        `!selected.readOnly` is an **equivalent mutant** today and is kept
        anyway: dropping it fails nothing, because the button that sets
        `sharing` already requires it and `readOnly` is `key === PRIVACY_KEY`,
        so a note cannot acquire it while staying the selected one. It mirrors
        the button rather than reasoning from what `readOnly` happens to mean,
        and it stops being equivalent the day anything else is read-only. Said
        plainly because "sabotaging it fails nothing" is otherwise indis-
        tinguishable from an untested guard, which is what this file's
        neighbours keep turning out to be.
      */}
      {sharing !== null && files.canShare && selected?.path === sharing && !selected.readOnly ? (
        <BrowseShareDialog
          data={data}
          files={files}
          current={current}
          selected={selected}
          sharing={sharing}
          setSharing={setSharing}
          onOpenSettings={onOpenSettings}
          noteEncryption={noteEncryption}
          announceNoteLock={announceNoteLock}
          lockBusy={lockBusy}
          setLockBusy={setLockBusy}
          lockError={lockError}
          setLockError={setLockError}
        />
      ) : null}

      {olderEdits != null && compact ? <OlderEditPage older={olderEdits} compact /> : null}
      {olderEdits != null && !compact ? (
        <OlderEditPage older={olderEdits} compact={false} />
      ) : (
        <MeetingNoteFrame
          note={selected?.kind === "file" && held && !meetingPage && !mapPage && !mailPage && !orgPage && current != null && current.hosting !== "local" ? { path: selected.path, markdown: files.editor.baseline, contextSlug: current.slug, canEdit: files.canEdit && !files.editor.readOnly && !files.editor.encrypted } : null}
          summary={summary}
          wide={!compact}
        >
          <DocumentSurface
            workspace={data.selectedContextId ?? ""}
            selected={selected}
            compact={compact}
            commsRoute={commsRoute}
            padding={padding}
            openDocument={openDocument}
            notices={notices}
            fill={mapPage || mailPage || orgPage || meetingPage || drawingPage}
            flush={writtenNote}
            centred={didntOpen !== null}
            grows={layingOut !== null || (noStorage && compact)}
            noteComing={noteComing}
            topPage={homeView === "folders" ? FOLDERS_PAGE : ""}
            home={
              <PhoneTopPage
                data={data}
                files={files}
                current={current}
                contextLabel={contextLabel}
                places={places}
                homeSource={homeSource}
                folderLists={folderLists}
                openFolderActions={openFolderActions}
                folderMenuFor={folderMenuFor}
                setFolderDialog={setFolderDialog}
                holding={false}
                view="inbox"
              />
            }
            onSwipeHome={data.visitor?.oneNote === true ? undefined : selected !== null || homeView === "folders" ? () => goToLevel({ folder: null, label: HOME_LABEL, view: "inbox" }, files) : undefined}
          />
        </MeetingNoteFrame>
      )}

      {/*
        The listing's menu and the questions it leads to.

        At the end of the region rather than inside the scroller: the popover is
        positioned against the viewport (`Menu.web.tsx` measures and flips), so
        a parent that scrolls would carry it away from the pointer.

        A second `ExplorerDialogs` beside the console layout's own is the
        established shape here rather than a smell — `Explorer` renders one for
        the tree's `+` and the layout renders one for the toolbar's, each
        driven by its own state, because a dialog belongs to the surface that
        raised it.
      */}
      <ListingMenu
        menu={folderMenu}
        setMenu={setFolderMenu}
        actions={menuActions}
        notes={homeSource.notes}
        paths={homeSource.paths}
        folders={homeSource.folders}
        holdSelect={holdSelect}
      />

      <ExplorerDialogs
        files={files}
        dialog={folderDialog}
        onClose={() => setFolderDialog(null)}
        places={{
          folders: homeSource.folders,
          rootLabel: current?.displayName ?? contextLabel,
          personal: current?.kind === "personal",
          onStartBusiness: onNavigate === undefined ? undefined : () => onNavigate(NEW_WORKSPACE_ROUTE),
          notes: homeSource.notes,
          ...(saveTags === undefined ? {} : { saveTags }),
        }}
      />
    </View>
    </ShownNotesContext.Provider>
    </NoteIntentContext.Provider>
  );
}
