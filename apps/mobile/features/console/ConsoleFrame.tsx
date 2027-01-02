import {
  useCallback,
  useEffect,
  useState,
  type ComponentProps,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { useWindowDimensions } from "react-native";
import { FrameToastHost } from "../app/FrameToastHost";
import { OpeningNoticeDialog } from "./files/OpeningNoticeDialog";
import { AppFrame } from "../app/AppFrame";
import { densityFor } from "../app/frame";
import { SwitcherMenu } from "./SwitcherMenu";
import { useReferralMenu } from "../referrals/useReferralMenu";
import { WhatsNewHost, type WhatsNewEntry } from "./whatsNew/WhatsNewHost";
import { QuietBoundary } from "../app/QuietBoundary";
import { SharedEntryContext, SharedInboxHost, type SharedEntry } from "./shared/SharedInboxHost";
import { SHARED_HREF } from "./shared/sharedInbox";
import { onShared, sharedFrameSlots } from "./shared/sharedSlots";
import { TimeZoneSync } from "./routines/TimeZoneSync";
import { ConsoleDataProvider } from "./ConsoleDataContext";
import { CustomEmojiProvider } from "./emoji/CustomEmojiProvider";
import { ChatHomeTitlesProvider } from "./files/chatHomeTitles";
import { ConsoleNavProvider } from "./ConsoleNavContext";
import { PluginSuggestDialog } from "./plugins/PluginSuggestDialog";
import { PluginTextDialog } from "./plugins/PluginTextDialog";
import { PluginSettingsPane } from "./plugins/PluginSettingsPane";
import { EditorRegion } from "./EditorRegion";
import { type Dialog } from "./files/Explorer";
import { useSignOutFlow } from "./useSignOutFlow";
import { useTabs } from "./files/useTabs";
import { TabStrip } from "./files/TabStrip";
import { NO_PICK, type TreePick } from "./files/selection";
import { useUnsavedGuard } from "./files/useUnsavedGuard";
import { atName } from "./format";
import { NavBandProvider } from "./NavBand";
import { VoiceHostProvider } from "../voice/VoiceHost";
import { browseHref, hrefFor, noteHref, sameRoute, settingsHref, type ConsoleRoute, type settingsFromQuery } from "./nav";
import { useNavWithTags } from "./useNavWithTags";
import { SETTINGS_HOME } from "./settings/sections";
import { selectedContext, type ConsoleData, type VisitorActions } from "./types";
import { useReadMode } from "./files/readMode";
import { MEETINGS_ROUTE, type MeetingsPanelAsk } from "../meetings/route";
import { TEX_ROUTE } from "../tex/texComputer";
import { WELCOME_ROUTE } from "../onboarding/route";
import { NEW_WORKSPACE_ROUTE } from "../workspace/create";
import { OpenAsideOn } from "./layout/frameBridges";
import { VaultRouteProvider } from "./vault/route";
import { useTexSeen } from "../tex/chat/appChatSeen";
import { Shortcuts } from "./layout/Shortcuts";
import { Status } from "./layout/chrome";
import type { CheckoutOutcome } from "@context/shared";
import type { SetupAgent } from "../agentSetup/guides";
import type { ConsoleRouter } from "./layout/types";
import { useConsoleHistory } from "./layout/useConsoleHistory";
import { usePaletteSearch } from "./layout/usePaletteSearch";
import { useConsoleCommands } from "./layout/useConsoleCommands";
import { noteTargetsFor } from "./layout/noteTargets";
import { useConsoleAside } from "./layout/useConsoleAside";
import { consoleTopTrailing } from "./layout/topTrailing";
import { NoteActionsSheet } from "./layout/NoteActionsSheet";
import { useMenuAnchor } from "../design/components/menuAnchor";
import type { Anchor } from "../design/components/popoverPlacement";
import { noteActionItems } from "./layout/noteActions";
import { CreateButton } from "./CreateButton";
import { newNoteHere, quickNoteFolder } from "./ConsoleBottomBar";
import { isPagePath } from "@context/shared/src/pages/index.cjs";
import { usePageAsText } from "./files/pageView/pageText";
import { PAGE_VIEW_AVAILABLE } from "./files/pageView/PageView";
import {
  consoleAsidePanel,
  consoleBottomBar,
  consoleAccountSlot,
  homeBars,
  consoleExplorer,
  consoleSyncSlot,
  texBeside,
} from "./layout/slots";
import { consoleNavBandNodes } from "./layout/navBand";
import {
  consoleCloseTabConfirm,
  consoleAgentSetup,
  consoleSettings,
  consoleSyncSheet,
} from "./layout/sheets";
import { consoleBarDialogs } from "./layout/barDialogs";
import { ConsolePalette } from "./layout/ConsolePaletteEntry";
import { ChaosProvider, useConsoleChaos } from "../chaos/ChaosContext";
import { ChaosSheet } from "../chaos/ChaosPopover";
import { MapRouteAndSideProvider, useConsoleMapRoute } from "./map/live/MapRouteContext";
import { hasTrashPage, TrashRouteProvider, useConsoleTrashRoute } from "./trash/TrashRouteContext";
import { useMailFillsWindow } from "./appDoors/mail/entries";
import type { MailAddress } from "./appDoors/mail/address";
import type { OrgAddress } from "./appDoors/organization/address";
import { MeetingRouteProvider, tabCloser } from "./meetingPage/MeetingRouteContext"; import { MailRouteProvider, mailRouteFacts, mailTabLabel, openBeside, useConsoleMailRoute } from "./appDoors/mail/route";
import { OrgRouteProvider, useConsoleOrgRoute } from "./appDoors/organization/address";
import { mailOnIn, useLeaveOffPage } from "./plugins/mailOn"; import { organizationOnIn } from "./plugins/organizationOn";
import { useCleanUrls } from "../urls/cleanUrls";
import { useHomeView } from "./home/homeView";
import { commenterFor } from "./files/comments/model";
import { PhoneNoteMenu } from "./phoneShell/PhoneNoteMenu";
import { PhoneNotesKeys } from "./phoneShell/PhoneNotesKeys";
import { PhoneShell } from "./phoneShell/PhoneShell";
import { PhoneNoteKeys, PhoneTopLead, PhoneTopSearch } from "./phoneShell/phoneTop";
import { TapShield } from "./phoneShell/TapShield";
import { useMakes } from "./phoneShell/useMakes";
import { usePhoneShellState } from "./phoneShell/usePhoneShellState";
import { usePhoneWork } from "./phoneShell/usePhoneWork";
import { PhoneWorkLead } from "./phoneShell/PhoneWorkTop";
import { usePhoneHistoryEnd, usePreviousPage } from "./home/phoneHistory";
import { useSyncSheetRequests } from "./files/syncSheetRequest";

/**
 * The console's frame, with whatever data it is handed.
 *
 * This was the body of `app/(app)/(workspace)/_layout.tsx`, and it is still that
 * route's whole screen: the route file keeps what only a real console URL has
 * (the live Convex data, which context the address names, the quick note) and
 * renders this around its `<Slot/>`.
 *
 * It is its own module so there is one of it. The homepage renders this same
 * frame, tree, tabs, note header, status bar, `+` and account button over the
 * website's notes (`features/home/HomeShell.tsx`), in visitor mode, so a change
 * to the console's shell is a change to the homepage in the same commit. The
 * homepage used to compose `AppFrame` itself, and every piece it did not copy
 * was simply missing there — the account button, the eye, Share, `‹ ›`.
 *
 * `data.visitor` is what differs, and only where an account is the point:
 * Settings, the agent setup, Sign out and the right panel are not drawn, the
 * account button offers Sign in, and Share copies a link. See `VisitorActions`.
 */
export function ConsoleFrame({
  data,
  route,
  router,
  params,
  children,
}: {
  data: ConsoleData;
  /** Which console page this is. The homepage is always a context's Browse. */
  route: ConsoleRoute;
  router: ConsoleRouter;
  /** The query the console acts on — `useConsoleParams` on a real route. */
  params: {
    openSettingsSection: ReturnType<typeof settingsFromQuery>;
    openSettingsHome?: boolean; // `?settings=home`: Settings opened plainly, so it starts on the list
    changeUsername?: boolean; // `?change=username`: Profile opens on the new-username box
    checkoutReturn: CheckoutOutcome | null;
    connectAgent: SetupAgent | null;
    /** `?map=1`: the live map is open over Browse. */
    mapOpen?: boolean;
    /** `?trash=1`: the Trash page is open over Browse. */
    trashOpen?: boolean;
    meetingsOpen?: MeetingsPanelAsk; meetingAt?: string | null; vaultOpen?: boolean; mailOpen?: boolean; orgOpen?: boolean; texOpen?: boolean; // `?org=1`: the Organization app's address before it had its own; `?meetings=`, `?vault=1`: the right panel's tab, once; `?mail=1`: the Mail page's address before it had its own
    orgAt?: OrgAddress | null; // `/org/<workspace>`: the Organization app, and what it shows
    mailAt?: MailAddress | null; // `/mail/<workspace>/<note path>`: the Mail page, and what it shows
  };
  /** The pane: the route's `<Slot/>`, or the homepage's `BrowsePane`. */
  children: ReactNode;
}) {
  const { width } = useWindowDimensions();
  const { openSettingsSection, checkoutReturn, connectAgent } = params;
  /*
    Ending the session, asked for from either the rail's account block or the
    settings overlay's Sign out row. One flow, because it decides whether
    unsaved work is about to be discarded and two copies of that decision would
    be two answers to it.
  */
  const { requestSignOut, requestSignOutEverywhere, dialog: signOutDialog } = useSignOutFlow(data);
  const visitor = data.visitor;
  // Invite friends and Community: only for a signed-in person with a control
  // plane to ask — never the homepage visitor, the demo, or a fixture.
  const referrals = useReferralMenu(data.referrals === true && visitor === undefined && data.demo !== true);

  const [paletteOpen, setPaletteOpen] = useState(false);
  // "Search in Clients": set by a folder page's bottom bar, gone when search closes.
  const [searchScope, setSearchScope] = useState<string | null>(null);
  useEffect(() => {
    if (!paletteOpen) setSearchScope(null);
  }, [paletteOpen]);
  /*
    The phone's sync sheet, behind the pill in its header. A phone has no
    status strip, so this is where "which notes?" is answered there — see
    `SyncSheet.tsx`.
  */
  const [syncOpen, setSyncOpen] = useState(false);
  const closeSync = useCallback(() => setSyncOpen(false), []);
  useSyncSheetRequests(() => setSyncOpen(true));
  /*
    The toolbar's `+` raises the explorer's own dialog. Held here rather than
    inside `Explorer` because the toolbar is a sibling of the explorer, not a
    child of it — and `ExplorerDialogs` was already split out of `Explorer` for
    exactly this: "so the tree and the editor can drive the same set without
    either owning it".
  */
  const [barDialog, raiseBarDialog] = useState<Dialog>(null);
  /*
    A visitor has no workspace to share from, so Share is the one dialog they
    are never shown: the same press copies the page's public address instead.
    The phone's capsule, the tree's menu and the toolbar all raise it through
    this, so no way to the real dialog is left open.
  */
  const setBarDialog = useVisitorShare(raiseBarDialog, visitor);
  /*
    The tree's ⌘/shift-click pick. Held here rather than in `Explorer` for the
    reason `barDialog` is: `Shortcuts` is a sibling of the tree, and ⌘⇧⌫ has to
    act on the rows the tree draws selected — see `picked` in `rowCommand.ts`.
  */
  const [treePick, setTreePick] = useState<TreePick>(NO_PICK);
  /*
    The tab whose close is waiting on a confirm.

    `tabs.ts`'s `closed` case says a modal decision has no business inside a
    data structure and that "the UI confirms before dispatching". Nothing did:
    the tab's × and ⌘W both reached the reducer directly, so a dirty tab closed
    silently and the draft was gone. One state, so both routes ask.

    What they ask about is now much narrower. A draft autosave can write is
    written on the way out instead of being asked about — see `closeTab` — so
    this is raised only for a conflict or a failed save.
  */
  const [closingTab, setClosingTab] = useState<string | null>(null);

  /*
    The exit the app does not own. Opening another note and closing a tab both
    write the pending draft now; this is the one the app cannot do that for by
    itself, so on web it flushes when the tab is hidden or closed and prompts
    only for a draft nothing will ever write — a conflict, or a save that
    failed. Native is deliberately a no-op — see the hook.
  */
  useUnsavedGuard({ editor: data.files.editor, flush: data.files.flushAutosave });
  /*
    A menu or a dialog raised by the tree is an overlay too, not just the
    palette. Without this, ⌘K opens the palette *behind* an open context menu:
    `keymap.ts` enforces "nothing behind an overlay fires", but only for the
    scope it is told about.
  */
  const [treeOverlay, setTreeOverlay] = useState(false);
  /*
    Tabs are owned here rather than inside Browse because the keyboard is owned
    here: ⌘W, ⌘⇧T and ⌘1–9 are frame-level chords, and a tab model living one
    level down would have to be reached through a ref or duplicated.
  */
  // Keyed on the context, so switching workspaces empties the strip. Without
  // it, tabs from the previous context survived — pruning cannot close them,
  // because a subfolder of the context you left is never loaded in the one you
  // arrive at — and the strip showed one context's note names under another
  // context's name.
  const tabs = useTabs(data.files, data.selectedContextId, densityFor(width) === "compact");
  const texSeen = useTexSeen(data, () => tabs.state.tabs.map((t) => t.path));
  const { history, step } = useConsoleHistory({
    data,
    router,
    route,
    openSettingsSection,
    // Only where the map can be drawn (`useConsoleMapRoute` below): a visitor's `?map=1` is no page.
    mapOpen: params.mapOpen === true && !data.demo && visitor === undefined,
  });
  const current = selectedContext(data);
  /*
    Whether tabs are on screen at all. `TabStrip` is the pointer instrument and
    there is no thumb half any more — a phone gets Recent instead, over the same
    `history` its `‹ ›` already read. Read here rather than inside either,
    because it also decides which of the two the bottom toolbar carries.
  */
  const phone = densityFor(width) === "compact";
  const insideContext = route.kind === "context";
  const browsing = route.kind === "context" && route.view === "browse";
  const sharedHere = onShared(route);
  const { search, paletteItems, recent, places } = usePaletteSearch({
    data, insideContext, current, paletteOpen, history, scope: searchScope, phone,
  });
  const { nav: layoutNav, closeTab } = useConsoleCommands({ tabs, step, history, data, setClosingTab });
  const nav = useNavWithTags(layoutNav, data, phone, router);

  /*
    A visitor's one workspace is named by its display name: the homepage's is
    "@context", and a shared link's is "Shared with you", which is not a
    handle and must not read as one (`features/share/SharedConsole.tsx`).
  */
  const contextLabel =
    visitor !== undefined && current?.displayName ? current.displayName : atName(current?.slug ?? "your context");
  // The chaos score, for the surfaces that draw it; absent-as-nothing everywhere else.
  const chaos = useConsoleChaos(data.chaos, data.files.select);
  // The live map (`?map=1`), over Browse in the same slot; leaves the same way.
  const mapRoute = useConsoleMapRoute(router, params.mapOpen === true, {
    available: !data.demo && visitor === undefined,
    selectedPath: data.files.selectedPath,
  });
  // Inbox or Folders, for the ‹ on Folders (`home/homeView.ts`).
  const homeView = useHomeView();
  const previousPage = usePreviousPage();
  usePhoneHistoryEnd();
  const trashRoute = useConsoleTrashRoute(router, params.trashOpen === true, { // `?trash=1`, in the same slot
    available: hasTrashPage({ demo: data.demo === true, visiting: visitor !== undefined, hosting: current?.hosting }),
    workspaceId: data.selectedContextId,
    selectedPath: data.files.selectedPath,
  });
  const mailFacts = mailRouteFacts(data, visitor);
  const mailRoute = useConsoleMailRoute(router, params.mailAt ?? (params.mailOpen === true ? true : null), { ...mailFacts, available: mailFacts.available && mailOnIn(data.contextPlugins) }, openBeside(params)); // `/mail/<workspace>`, same slot
  const mailWhole = useMailFillsWindow(mailRoute); // Agent Mail leaves only the right rail and the bottom bar, and on a phone nothing.
  const orgRoute = useConsoleOrgRoute(router, params.orgAt ?? (params.orgOpen === true ? true : null), { ...mailFacts, available: mailFacts.available && organizationOnIn(data.contextPlugins), ...(current ? { role: current.role } : {}) }); // `/org/<workspace>`, same slot
  const cleanUrls = useCleanUrls();
  useLeaveOffPage({ mail: mailFacts.slug !== undefined && (params.mailAt != null || params.mailOpen === true), organization: mailFacts.slug !== undefined && (params.orgAt != null || params.orgOpen === true) }, data.contextPlugins, () =>
    router.replace(mailFacts.selectedPath === null ? browseHref(mailFacts.slug!, { cleanUrls }) : noteHref(mailFacts.slug!, mailFacts.selectedPath, undefined, { cleanUrls })));
  const whole = mailWhole || orgRoute?.open === true; // The Organization app fills the window as Agent Mail does.
  const oneNote = visitor?.oneNote === true; // A public link: this note, and nothing to move between.
  const openSearch = oneNote ? undefined : () => setPaletteOpen(true);

  const { selectedEntry } = noteTargetsFor({ data });
  const reading = useReadMode();
  /*
    The phone's ••• over the open note or folder: its actions as a bottom
    sheet (`NoteActionsSheet`). Drawn only where there is at least one row
    this person may use — `noteActionItems` decides, so the button and the
    sheet cannot disagree about whether there is anything behind it.
  */
  const [actionsOpen, setActionsOpen] = useState(false);
  // The ••• button's rect, so the sheet opens from the button that was pressed.
  const actionsButton = useMenuAnchor();
  const [actionsAt, setActionsAt] = useState<Anchor | undefined>(undefined);
  /*
    A note's only. A folder page draws its own ••• under its title (board 07,
    `PhoneFolderHead`), so a second one in the corner was two buttons for one
    menu on the same screen (owner's retest, 2026-10-01).
  */
  const actionsEntry =
    phone && browsing && !oneNote && selectedEntry !== null && selectedEntry.kind === "file" &&
    noteActionItems({
      entry: selectedEntry,
      canEdit: data.files.canEdit,
      canShare: data.files.canShare,
      visitor: visitor !== undefined,
      reading,
    }).length > 0
      ? selectedEntry
      : null;
  /*
    The note the phone's bar is over (`PhoneNoteBar`), and `null` where the note is not what is on screen: under the
    map or the Mail page, or a page, whose bar is nothing but ‹ and ••• over its cover (owner, 2026-10-27).
  */
  const phoneNote =
    phone && browsing && selectedEntry?.kind === "file" && mapRoute?.open !== true && mailRoute?.open !== true
      ? selectedEntry
      : null;
  const asText = usePageAsText(phoneNote?.path);
  const paperNote = phoneNote !== null && !(PAGE_VIEW_AVAILABLE && isPagePath(phoneNote.path) && !asText) ? phoneNote : null;
  // A phone's bar is on the page's own paper everywhere in Browse, but over a page's cover and the map.
  const overCover = mapRoute?.open === true || (phoneNote !== null && paperNote === null);
  useEffect(() => {
    if (actionsEntry === null) setActionsOpen(false);
  }, [actionsEntry]);

  /*
    The phone as four tabs and two drawers (`phoneShell/PhoneShell.tsx`). `phonePage` is what the console is on:
    Home's list, a page of the Work tab, an open note, or a page that brings its own way back.
  */
  const { work, goHome } = usePhoneWork({ data, router, mail: mailRoute, org: orgRoute });
  const mapped = mapRoute?.open === true || trashRoute?.open === true || orgRoute?.open === true || params.vaultOpen === true;
  const phonePage = browsing && work.at !== null && (work.at === "org" || !mapped) ? "work" : !browsing || mapped || mailRoute?.open === true ? "other" : phoneNote !== null ? "note" : (data.files.selectedPath ?? "") === "" ? "list" : "other";
  const shell = usePhoneShellState({ phone, signedIn: visitor === undefined && !data.demo, page: `${data.selectedContextId}/${data.files.selectedPath ?? ""}/${mailRoute?.open === true}` });
  const shellBar = shell.on && browsing && !mapped && mailRoute?.open !== true;

  const {
    meetingsAt, showMeetings, vaultAt, texAt, vaultIn, vaultRoute, contextHrefFrom, meetingSheet, startMeeting, meetingRoute, goToMeeting,
    meetingsOn, joinMeeting, canCreate, openAsideAt, approvals, resumeRow, voiceHost,
  } = useConsoleAside({ data, router, phone, insideContext, current, selectedEntry, meetingsAsked: params.meetingsOpen ?? null, meetingAt: params.meetingAt ?? null, whole, vaultAsked: params.vaultOpen === true, texAsked: params.texOpen === true, approvalsOnPhone: shell.on });

  /**
   * Where the control is and where a press takes it.
   *
   * Computed unconditionally so the two never disagree about which entry they
   * describe — a `scope` read from the selection and a `next` read from
   * somewhere else is how a control ends up publishing the wrong note. The
   * button is not drawn when there is no target, so the fallbacks are never
   * rendered.
   *
   * A folder has two positions, not three: `createLinkShare` is note-only, so
   * offering a third would be a press that always fails. `scope.ts` states it.
   */

  /*
    What's new: the newest devlog week, for a signed-in person only. The host
    mounts below and reports the row it wants; only the live console asks for
    it, so the homepage's visitor and the demo never mount it
    (`whatsNew/WhatsNewHost.tsx`).
  */
  const whatsNewShown = data.whatsNew === true && visitor === undefined && !data.demo;
  const [whatsNewEntry, setWhatsNewEntry] = useState<WhatsNewEntry | null>(null);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  // @shared's row: the host reports whether anything is new, and loads the list only where it shows.
  const sharedShown = data.sharedInbox === true && visitor === undefined && !data.demo;
  const [sharedEntry, setSharedEntry] = useState<SharedEntry>({ unseen: 0 });
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);

  /*
    One set of handlers, two triggers.

    The account button at the foot of the tree opens this menu and so does the
    avatar the status bar carries while the tree is folded away, and they have
    to open the *same* list: every row in it is
    conditional on something — the claim offer, "New workspace", Leave on a
    context you do not own — and a second element built at the other call site is
    how one of those conditions quietly goes missing from one of them. See
    `SwitcherMenu`'s `trigger` prop.
  */
  const switcherProps: ComponentProps<typeof SwitcherMenu> = visitor !== undefined ? {
    data,
    label: contextLabel,
    onOpenContext: () => {},
    onSignIn: visitor.signIn,
    onCreateAccount: visitor.createAccount,
    onOpenApp: visitor.openApp,
  } : {
    data,
    label: sharedHere ? "Shared with me" : insideContext ? contextLabel : "Your context",
    onOpenContext: (slug: string) => {
      const next: ConsoleRoute = { kind: "context", slug, view: "browse" };
      if (sameRoute(next, route)) return;
      /*
        On a phone, back to where you were in that workspace — the job the
        workspace strip did (`contextHrefFrom` resolves the device's log at
        press time, and falls back to the root). The strip is gone and this
        sheet is how a phone switches now, so the resume moved with it. A
        pointer layout keeps opening the root, as it always has.
      */
      router.replace(phone ? contextHrefFrom(slug) : hrefFor(next));
    },
    // A phone has no right panel, so its Meetings is the list; elsewhere, the panel's tab.
    onOpenMeetings: data.demo || !meetingsOn ? undefined : phone ? () => router.push(MEETINGS_ROUTE) : showMeetings,
    onOpenTex: data.demo ? undefined : () => router.push(TEX_ROUTE),
    onClaimContext: data.demo ? undefined : () => router.push(WELCOME_ROUTE),
    onNewWorkspace: data.demo ? undefined : () => router.push(NEW_WORKSPACE_ROUTE),
    /*
      Inside a context the note stays in the URL, so `setParams`. From Map,
      Connections or the landing there is no context route to set a param on,
      and the press opened nothing (SB-096): push the settings href for the
      context whose menu this is, as the top chip does.
    */
    onOpenSettings: () => {
      if (insideContext || current === null) router.setParams({ settings: SETTINGS_HOME });
      else router.push(settingsHref(current.slug));
    },
    onOpenHosting: () => {
      if (insideContext || current === null) router.setParams({ settings: "storage" });
      else router.push(settingsHref(current.slug, "storage"));
    },
    /*
      Leave, on the context you are standing in and only where the server would
      allow it: `leaveWorkspace` refuses an owner (`OWNER_CANNOT_LEAVE`), so a
      row offered on your own workspace would be a press whose only outcome is
      an error. Fire-and-watch, exactly as the rail's row was — the membership
      row deleting is what takes the context out of the list, through the
      subscription — and then land on `/console` so nobody is left standing in a
      context they just left.
    */
    onLeaveContext:
      current === null || current.role === "owner" || data.leaveContext === undefined
        ? undefined
        : () => {
            void data.leaveContext?.(current.id);
            router.replace("/console");
          },
    ...referrals.props,
    onSignOut: requestSignOut,
    whatsNew:
      whatsNewShown && whatsNewEntry !== null
        ? { ...whatsNewEntry, onOpen: () => setWhatsNewOpen(true) }
        : undefined,
    shared: sharedShown ? { unseen: sharedEntry.unseen, here: sharedHere, onMenu: setAccountMenuOpen, onOpen: () => router.push(SHARED_HREF) } : undefined,
  };

  const aside = consoleAsidePanel({ data, meetingsAt, vaultAt, texAt, vaultIn, router, approvals, joinMeeting, onSearch: insideContext ? () => setPaletteOpen(true) : null, texSeen, warmTex: !whole, onNewMeeting: startMeeting, resume: resumeRow, meetingsOn });
  // An account's own surface, and a visitor has no account.
  const settingsSurface = visitor === undefined ? consoleSettings({ openSettingsSection, openSettingsHome: params.openSettingsHome === true, changeUsername: params.changeUsername === true, data, checkoutReturn, router, requestSignOut, requestSignOutEverywhere }) : null;
  const openSettings = switcherProps.onOpenSettings ?? (() => {});
  const makes = useMakes({ data, setBarDialog, onRecord: startMeeting });
  const openActions = () => {
    actionsButton.measure(setActionsAt);
    setActionsOpen(true);
  };
  const askWhere = () => setBarDialog({ kind: "newNoteWhere" });
  const createNamed = (name: string) => {
    setPaletteOpen(false);
    const folder = quickNoteFolder(data);
    if (folder === null) askWhere();
    else data.files.createNote(folder, name);
  };
  return (
    <ConsoleDataProvider value={data}>
      <ChaosProvider value={chaos}>
      <MapRouteAndSideProvider value={mapRoute}>
      <TrashRouteProvider value={trashRoute}><MailRouteProvider value={mailRoute}><OrgRouteProvider value={orgRoute}><VaultRouteProvider value={vaultRoute}><MeetingRouteProvider value={meetingRoute}>
      <ConsoleNavProvider value={oneNote ? null : nav}>
      <VoiceHostProvider value={voiceHost}>
      {/*
        The open workspace's own emoji, at console scope because the editor's
        `:` menu and Settings › Emoji both reach it, and the Add emoji dialog it
        draws can be asked for from either. See `CustomEmojiProvider`.
      */}
      <CustomEmojiProvider workspaceId={data.demo ? null : data.files.contextId} canEdit={data.files.canEdit}>
      <ChatHomeTitlesProvider workspaceId={data.demo ? null : data.files.contextId}>
      {data.pluginRuntime?.host}
      {/*
        Beside the host and at console scope for the same reason: a plugin can
        ask for its dialog from a command pressed on any pane, so the surface
        that draws it cannot belong to one of them. It renders nothing until a
        plugin actually asks.
      */}
      {whatsNewShown ? (
        <QuietBoundary>
          <WhatsNewHost
            open={whatsNewOpen}
            onClose={() => setWhatsNewOpen(false)}
            onEntry={setWhatsNewEntry}
          />
        </QuietBoundary>
      ) : null}
      {sharedShown && (sharedHere || accountMenuOpen) ? <QuietBoundary><SharedInboxHost onEntry={setSharedEntry} /></QuietBoundary> : null}
      {/* The time zone routines fall back to, kept in step with this device (`routines/TimeZoneSync.tsx`). */}
      {data.routines === true && visitor === undefined && !data.demo ? <QuietBoundary><TimeZoneSync /></QuietBoundary> : null}
      <PluginSuggestDialog runtime={data.pluginRuntime} />
      <PluginTextDialog runtime={data.pluginRuntime} />
      <PluginSettingsPane runtime={data.pluginRuntime} />
      <PhoneShell
        shell={shell}
        data={data}
        page={phonePage}
        work={work}
        goHome={goHome}
        mail={mailRoute}
        files={{ onSearch: () => setPaletteOpen(true), switcherProps }}
        tools={{ tex: texBeside({ data, approvals, router, texSeen }), author: commenterFor(data.viewer.name, false) }}
        you={{
          shared: sharedShown ? { unseen: sharedEntry.unseen, onOpen: () => router.push(SHARED_HREF) } : undefined,
          onWorkspace: (slug) => {
            if (slug === current?.slug) shell.setOver(null);
            else shell.awayWithPage();
            switcherProps.onOpenContext(slug);
          },
          onSettings: openSettings,
        }}
        onNewWorkspace={switcherProps.onNewWorkspace}
        makes={makes}
      >
      <AppFrame
        /*
          The account button, when the file tree is not on screen.

          Its home is the foot of the tree (`consoleExplorer`'s `workspaces`
          slot). `AppFrame` draws this one at the leading end of the status
          bar only while the tree is folded away or the route has none, so
          folding the tree never takes the workspaces, Settings and the only
          pointer sign-out with it. Each callback keeps the navigation the
          rail entry had, including which of `push` and `replace` it used — a
          claim, a new workspace and Meetings all leave the console, so Back
          has to be the way home.
        */
        account={oneNote && visitor?.signIn !== undefined ? undefined : <SwitcherMenu {...switcherProps} trigger="avatar" />} // A public link says Sign in on the note's bar instead.
        /*
          The open notes, in the title bar — see `AppFrame`'s `tabs` prop.

          `browsing && !phone` is exactly the condition `EditorRegion` applied
          when it drew the strip itself: tabs are Browse's, and they are a
          pointer instrument. The emptiness check moved here with them, so a
          route with nothing open passes `undefined` and the frame draws no
          slot rather than an empty one.
        */
        tabs={
          browsing && !phone && !whole && !oneNote && tabs.state.tabs.length > 0 ? (
            <TabStrip
              state={tabs.state}
              onActivate={tabs.activate}
              onClose={tabCloser(meetingRoute, tabs.state.activePath, closeTab)}
              onCloseOthers={tabs.closeOthers}
              onCloseToRight={tabs.closeToRight}
              onReopen={tabs.reopen}
              relabel={mailTabLabel(mailRoute, tabs.state.activePath, data.files.titleEdit, meetingRoute.label)}
            />
          ) : undefined
        }
        wholePage={whole || (oneNote && !phone)}
        explorerWithPage
        topTrailing={whole ? undefined : shellBar ? (
          phonePage === "list" ? <PhoneNotesKeys data={data} makes={makes} onSearch={() => setPaletteOpen(true)} /> : phoneNote === null ? <PhoneTopSearch onSearch={() => setPaletteOpen(true)} /> : (
            <PhoneNoteKeys data={data} onActions={actionsEntry === null ? undefined : openActions} actionsRef={actionsButton.ref} />
          )
        ) : consoleTopTrailing({
          phone, goToMeeting, data, insideContext, current, router,
          onOpenActions: actionsEntry === null ? undefined : openActions,
          actionsRef: actionsButton.ref,
          note: paperNote === null ? null : { entry: paperNote, contextLabel, setBarDialog },
        })}
        // Search is on the right rail where there is one (Dev2, 2026-11-20).
        onSearch={insideContext && aside === undefined ? openSearch : undefined}
        syncSlot={consoleSyncSlot({ phone, browsing, data, setSyncOpen, note: paperNote })}
        paperBar={phone && browsing && !overCover && !shellBar}
        homeBar={phone && browsing && !shellBar ? homeBars({ data, switcherProps, setSyncOpen, setPaletteOpen, setSearchScope, canCreate, setBarDialog }) : undefined}
        /*
          The phone's top-left account slot: one component for a member and a
          visitor, opening the switcher's own rows as a bottom sheet — see
          `SwitcherMenu`'s `"phone"` trigger. It was two: `AccountBlock`'s menu
          for a member and this popover for a visitor, which is how the two
          drifted (the visitor's had no workspaces, the member's had no
          switching, and neither could say the other's rows). On any page below
          Home it is ‹ back instead, naming where it goes (owner, 2026-10-01).
        */
        accountSlot={shellBar && phonePage === "work" ? <PhoneWorkLead /> : shellBar ? <PhoneTopLead data={data} list={phonePage === "list"} previous={previousPage} /> : consoleAccountSlot({ phone, browsing, data, switcherProps, map: mapRoute, view: homeView, previous: previousPage, overCover })}
        /*
          `browsing`, not `insideContext`.

          Settings is inside a context, so gating on that shipped Browse's
          whole toolbar to a screen with no notes on it: a file tree, a `+`
          that wrote a note you could not see, a Save with nothing to save, and
          a Recent key whose sheet selected notes behind the settings pane.
          Tapping a note in that drawer selected it and closed the drawer with
          no visible change at all.
        */
        aside={aside}
        {...(sharedHere ? sharedFrameSlots(sharedEntry, router, <SwitcherMenu {...switcherProps} />) : {
          explorer: whole || oneNote ? undefined : consoleExplorer({ browsing, data, contextLabel, treePick, setTreePick, tabs, setTreeOverlay, switcherProps, router, setBarDialog }),
          status: <Status data={data} aboutNote={!whole} onOpenSync={browsing ? () => setSyncOpen(true) : undefined} />,
        })}
        bottomBar={shellBar ? undefined : consoleBottomBar({
          browsing, data, setPaletteOpen, setSearchScope, canCreate, setBarDialog, mapOpen: mapRoute?.open === true,
          noteOpen: phoneNote !== null,
        })}
      >
        <Shortcuts
          files={data.files}
          tabs={tabs}
          nav={nav}
          onCloseTab={tabCloser(meetingRoute, tabs.state.activePath, closeTab)}
          onDialog={setBarDialog}
          picked={treePick}
          onPickSpent={() => setTreePick(NO_PICK)}
          onSearch={openSearch ?? (() => {})}
          paletteOpen={
            paletteOpen ||
            treeOverlay ||
            syncOpen ||
            actionsOpen ||
            openSettingsSection !== null ||
            connectAgent !== null
          }
        />
        {/*
          The context you are in, at the head of the path, built here and
          drawn inside whatever scroller the surface below owns — Browse's on
          a note or a folder, `EditorRegion`'s on Map, Connections and
          Settings. See `NavBand`. (The row of other workspaces that used to
          lead it went into the account sheet, 2026-09-27.)

          `phone` gates it because at every other density the breadcrumb
          carries the path. Building it here rather than at the leaf is what
          keeps one context pill in the app: it needs the router and the
          recently-visited log, and a second copy assembled where it is drawn
          is how one of them ends up with a handler the other does not have.
        */}
        <NavBandProvider
          nodes={consoleNavBandNodes({
            phone, current, route, router, data, contextHrefFrom,
          })}
        >
          <EditorRegion browse={browsing || sharedHere} failure={data.failure} phone={phone}>
            <SharedEntryContext.Provider value={sharedEntry}>{children}</SharedEntryContext.Provider>
          </EditorRegion>
        </NavBandProvider>

        {consoleSyncSheet({
          syncOpen, browsing, data, setSyncOpen, closeSync,
        })}

        {/*
          Settings is a full page over the whole window at every width: no
          explorer, no right rail, no tabs, and one way back (Sayo, 2026-12-19,
          replacing the Dec 9 page drawn where the note is).
        */}
        {settingsSurface}
        {visitor === undefined ? consoleAgentSetup({ connectAgent, data, router }) : null}

        {visitor === undefined ? signOutDialog : null}
        {referrals.host}

        {consoleCloseTabConfirm({ closingTab, tabs, setClosingTab })}

        {shellBar ? <TapShield up={actionsOpen} /> : null}
        {actionsOpen && actionsEntry !== null ? shellBar && paperNote !== null ? (
          <PhoneNoteMenu
            data={data}
            entry={actionsEntry}
            {...(actionsAt === undefined ? {} : { anchor: actionsAt })}
            contextLabel={contextLabel}
            setBarDialog={setBarDialog}
            onDismiss={() => setActionsOpen(false)}
          />
        ) : (
          <NoteActionsSheet
            data={data}
            entry={actionsEntry}
            {...(actionsAt === undefined ? {} : { anchor: actionsAt })}
            contextLabel={contextLabel}
            setBarDialog={setBarDialog}
            onNewNote={() => newNoteHere(data, () => setBarDialog({ kind: "newNoteWhere" }))}
            {...(insideContext && openSearch !== undefined ? { onSearch: openSearch } : {})}
            onDismiss={() => setActionsOpen(false)}
          />
        ) : null}

        {consoleBarDialogs({
          data, barDialog, setBarDialog, startMeeting, resumeRow, current,
          insideContext, router,
        })}

        {/*
          The way back from a move, a rename or an archive.

          Mounted here rather than beside the notice line in `BrowsePane`,
          because the operations that raise it are reachable from the tree, the
          toolbar and the keyboard — and a toast that lives inside the pane
          would be absent on the one layout where the tree is a drawer over it.

          Clear of the phone's floating toolbar: see `FrameToastHost`.
        */}
        <FrameToastHost toasts={data.files.toasts} onDismiss={data.files.dismissToast} />
        {/* Not on a page that fills the window, where Agent Mail's Send is, nor on the demo, visitor console included. */}
        {phone || whole || mailRoute?.open === true || !browsing || oneNote || data.demo ? null : <CreateButton makes={makes} />}
        {/* Here for the toast's reason: every way of moving something can raise it. */}
        <OpeningNoticeDialog notice={data.files.openingNotice} />

        {/*
          The panel, opened by anything above the frame that cannot reach
          `useFrame` — today a meeting starting. It renders nothing;
          it exists to be *inside* `AppFrame`, which is where the command is.
        */}
        <OpenAsideOn at={openAsideAt} />

        <ConsolePalette
          paletteOpen={paletteOpen} paletteItems={paletteItems} recent={recent} search={search}
          setPaletteOpen={setPaletteOpen} router={router} data={data}
          scope={searchScope} setScope={setSearchScope}
          places={phone ? { ...places, rootLabel: current?.displayName ?? "Your workspace" } : undefined}
          findOrCreate={shell.on ? { onCreate: data.files.canEdit ? createNamed : undefined } : undefined}
        />
        {/*
          The meeting sheet, rendered once and inside the frame so it sits over
          the console the way every other overlay here does. It is `null` until
          the microphone key is pressed, and it is what opens the microphone —
          not the key.
        */}
        {meetingSheet}
        {/* The chaos panel, from a folder page's line or the phone's Home. */}
        <ChaosSheet />
      </AppFrame>
      </PhoneShell>
      </ChatHomeTitlesProvider>
      </CustomEmojiProvider>
      </VoiceHostProvider>
      </ConsoleNavProvider>
      </MeetingRouteProvider></VaultRouteProvider></OrgRouteProvider></MailRouteProvider></TrashRouteProvider>
      </MapRouteAndSideProvider>
      </ChaosProvider>
    </ConsoleDataProvider>
  );
}

/** `setBarDialog`, with Share turned into the visitor's copy-a-link. */
function useVisitorShare(
  raise: Dispatch<SetStateAction<Dialog>>,
  visitor: VisitorActions | undefined,
): Dispatch<SetStateAction<Dialog>> {
  const share = visitor?.share;
  return useCallback(
    (next: SetStateAction<Dialog>) => {
      if (share === undefined || typeof next === "function") return raise(next);
      if (next !== null && next.kind === "share") return share(next.path);
      raise(next);
    },
    [raise, share],
  );
}
