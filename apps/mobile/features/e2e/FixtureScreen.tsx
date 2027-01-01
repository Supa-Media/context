import { ConvexProvider, type ConvexReactClient } from "convex/react";
import { LinkPagesFixture } from "./LinkPagesFixture";
import { AgentGuideFixture } from "./AgentGuideFixture";
import { StaffConsoleFixture } from "./StaffConsoleFixture";
import { ManagedSetupFixture } from "./ManagedSetupFixture";
import { LAYOUT_WRITING_WINDOW_MS } from "../console/setup";
import type { ConsoleData } from "../console/types";
import { TextTexFixture } from "../onboarding/TextTexFixture";
import { CollaborationFixture } from "./collaboration/Fixture";
import { CHECKOUT_PARAM, checkoutOutcomeFrom } from "@context/shared";
import { AppFrameFixture } from "./AppFrameFixture";
import { ConsoleSidebarNavFixture } from "./ConsoleSidebarNavFixture";
import { NotePageFixture } from "./NotePageFixture";
import { PhoneShellFixture } from "./PhoneShellFixture";
import { PageReturnMemoryFixture } from "./PageReturnMemoryFixture";
import { fixtureFlags } from "./fixtureFlags";
import { AiLibraryFixture } from "./AiLibraryFixture";
import { FeaturesFixture } from "./FeaturesFixture";
import { DomainFixture } from "./DomainFixture";
import { MailFixture } from "./MailFixture";
import { CommentCardFixture } from "./CommentCardFixture";
import { MailFrameFixture, MailPageFixture } from "./MailPageFixture";
import { OrgAppFixture } from "./OrgAppFixture";
import { OrgPageFixture } from "./OrgPageFixture";
import { AreaMailFixture, AreaRoutinesFixture, AreasAppFixture, MetricPickerFixture } from "./areaPieces";
import { BotsPageFixture } from "./BotsPageFixture";
import { OfficeFixture } from "./OfficeFixture";
import { BotPickerFixture } from "./BotPickerFixture";
import { BotRunBoxFixture } from "./BotRunBoxFixture";
import { BotOpenRouterModelFixture } from "./BotOpenRouterModelFixture";
import { BotRunOrderFixture } from "./BotRunOrderFixture";
import { SeatSettingsFixture } from "./SeatSettingsFixture";
import { BotPresenceFixture } from "./BotPresenceFixture";
import { AppFrameVisualFixture, fixtureTabs } from "./AppFrameVisualFixture";
import { isQuietLineState, quietLineState } from "./quietLineStates";
import { ResumeFixture, isResumeSurface } from "./ResumeFixture";
import { E2EFixtureScreen } from "../console/E2EFixtureScreen";
import { fakeNoteRunFetch, setTexInNoteFixture, texInNoteFixture } from "../console/files/comments/tex/fixtureTransport";
import { FirstRunStorageFixture } from "../onboarding/FirstRunStorageFixture";
import { GmailDoneFixture } from "./GmailDoneFixture";
import { SignInLinkFixture } from "../signInLink/SignInLinkFixture";
import { OneSignInFixture } from "../auth/oneSignIn/OneSignInFixture";
import { ForkFixture } from "../onboarding/ForkFixture";
import { HeardFixture } from "../onboarding/HeardFixture";
import { VaultImportFixture } from "../onboarding/VaultImportFixture";
import { ProjectsFixture } from "./projects/ProjectsFixture";
import { CastStudioFixture } from "./CastStudioFixture";
import { LiveMapFixture } from "./LiveMapFixture";
import { SharedLinkFixture } from "./SharedLinkFixture";
import { SharedInboxFixture } from "./SharedInboxFixture";
import { ConnectionsFixture } from "./ConnectionsFixture";
import { PhoneCheckScreen } from "../auth/PhoneCheckScreen";
import { PaletteFilterFixture } from "./PaletteFilterFixture";
import { PaletteResultsFixture } from "./PaletteResultsFixture";
import { MeetingCardFixture } from "./MeetingCardFixture";
import { MeetingJoinFixture } from "./MeetingJoinFixture";
import { TranscriptionConsentFixture } from "./TranscriptionConsentFixture";
import { TrashFixture } from "./TrashFixture";
import { DialogsFixture } from "./DialogsFixture";
import { PillsInputsFixture } from "./PillsInputsFixture";
import { FacesFixture } from "./FacesFixture";
import { WorkspaceLocation } from "../workspace/WorkspaceLocationEntry";
import { SettingsFixture } from "./SettingsFixture";
import { ActionsFixture } from "./ActionsFixture";
import { SwitchesFixture } from "./SwitchesFixture";
import { BannerFixture } from "./BannerFixture";
import { SheetFixture } from "./SheetFixture";
import { OlderEditsFixture } from "./OlderEditsFixture";
import { MembersFixture } from "./MembersFixture";
import { InvitesFixture } from "./InvitesFixture";
import { TexPageFixture } from "./TexPageFixture";
import { TexChatFixture } from "./TexChatFixture";
import { AgentMailFixture } from "./AgentMailFixture";
import { AgentMailPageFixture, type FixtureSheet } from "./AgentMailPageFixture";
import { BotChatFixture } from "./BotChatFixture";
import { HistoryFileFixture } from "./HistoryFileFixture";
import { WhatsNewFixture } from "./WhatsNewFixture";
import { RailFrameFixture } from "./RailFrameFixture";
import { ShareDialogFixture } from "./ShareDialogFixture";
import { VaultPanelFixture } from "./VaultPanelFixture";
import { workingNow } from "./workingNowFixture";
import { activityLines } from "./activityFixture";

/**
 * Which fixture `/e2e-fixture` is showing, decided off the query.
 *
 * In `features/` rather than in the route, because the route may not hold
 * logic — `@supa-media/route-file-no-logic`, which counts lines and was right
 * to count these. The route reads the URL and hands the parameters here; this
 * decides what to mount.
 *
 * **One route with a parameter, not two routes.** `app/e2e-fixture.tsx` and an
 * `app/e2e-fixture/` directory would be a routing conflict, and the
 * framework's own guardrails fail the build for it.
 */
export interface FixtureParams {
  /** `screen=org-app`: the app's own address, beside `view` (`OrgAppFixture`). */
  team?: string | string[];
  seat?: string | string[];
  area?: string | string[];
  /** `screen=bot-run-order` only: draws that one state of the row. */
  case?: string | string[];
  /** `screen=bot-chat`: which state of a person's chat with a bot to draw; `BotChatFixture` lists them. `screen=gmail-done`: see `GmailDoneFixture`. */
  state?: string | string[];
  /**
   * `screen=collaboration`: which note. `screen=resume&surface=menu`: `0` draws
   * the console with no meeting note open. No `screen`: the console opened on
   * this note, `#anchor` and all, as the real route's `?note=` is read.
   */
  note?: string | string[];
  /** `screen=collaboration`: `computer` for a note kept on somebody's computer. */
  place?: string | string[];
  /** `screen=mail-page`: `1` draws the whole app window with Agent Mail open in it, as its file tree shows it. */
  frame?: string | string[];
  user?: string | string[];
  /** No `screen`: `fake` gives the open note a Tex answered by a scripted pretend gateway. */
  tex?: string | string[];
  /** `screen=phone-check`: `1` draws the step for an account that may skip it. */
  skip?: string | string[];
  /** `screen=phone-check`: what the server answers to every press ("wrong", "invalid_phone"). */
  answer?: string | string[];
  /** `screen=projects`: `member` draws the page for somebody who may only read. */
  role?: string | string[];
  /** `screen=projects`: `list`, `board`, `lanes` or `areas` opens the page in that view (with `redesign=1`, Lanes is there). */
  /** `screen=projects`: the name of a row or card to open at once, its side panel shown. `screen=agent-mail-page`: `sheet` or `sheet-long` opens a sheet from a comment on it. `screen=rail-frame&at=computers`: the computer whose row starts open, or `add`. */
  open?: string | string[];
  /** `screen=rail-frame&at=computers`: the panel's state, `empty`, `failed`, `states` or `long` (`ComputersPanelFixture.tsx`). */
  computers?: string | string[];
  /** `screen=projects`: `1` draws each project's lifecycle.csv as the panel's Status section, approved as Ada (on for everyone). */
  lifecycle?: string | string[];
  /** `screen=projects` with `lifecycle=1`: `1` has Grace reach no inbox, as the gateway would list her (SUPA-201). */
  noinbox?: string | string[];
  parked?: string | string[];
  /** `screen=shared-link`: `no` draws a link addressed to a person rather than open to anyone. */
  anyone?: string | string[];
  /** `screen=meeting-card`: which call-audio state to draw; `MeetingCardFixture` lists them. */
  warn?: string | string[];
  checkout?: string | string[];
  /** `screen=app-frame-visual`: how many tabs are open, for a full strip. */
  fixes?: string | string[];
  /** Extra fixture-only flags for the `myFlags` stub, comma-separated (`app.page-return-memory`); see `fixtureFlags.ts`. */
  flags?: string | string[];
  /** `screen=page-return-memory`: cold timing trials (default 12). */
  trials?: string | string[];
  /** `screen=page-return-memory`: warm Notes→Mail→Notes return cycles per trial (default 2). */
  cycles?: string | string[];
  tabs?: string | string[];
  /** `screen=app-frame-visual` with an `at` from `quietLineStates.ts`: `1` has no note open. */
  empty?: string | string[];
  /** `screen=app-frame-visual`: `soon` puts a meeting a minute away on the calendar, for the next-up card. */
  meeting?: string | string[];
  screen?: string | string[];
  /** `screen=heard`: `0` draws the username page without the question; an answer draws it picked. */
  heard?: string | string[];
  /** `one-sign-in`: which step, `welcome` (the default), `code`, `code-wrong` or `name`. */
  step?: string | string[];
  /** `first-run-fork`: `asked` draws the old storage question. */
  fork?: string | string[];
  /** No `screen`: `1` draws the open note as moved to the trash. */
  trashed?: string | string[];
  line?: string | string[];
  /**
   * Which of the visual board's optional surfaces to draw.
   *
   * `panel=meetings` opens the console's right panel on Meetings with a
   * recording running, which is the one state of it worth reviewing and the
   * one no board could show while the panel defaulted shut. Off by default
   * because the artboards this fixture is compared against draw the console
   * with the panel closed, and a fixture that changes the resting state is
   * reviewing a screen the design does not have.
   */
  panel?: string | string[];
  at?: string | string[];
  /** `screen=domain`: which website switch state to draw above the domain card. */
  site?: string | string[];
  /** `screen=projects`: how many milliseconds a note's words take to arrive, as the bucket's do. */
  slow?: string | string[];
  /** `screen=projects`: `1` draws the Projects page redesign mock (`projectsLook.ts`). */
  redesign?: string | string[];
  /** `screen=projects`: `0` draws the old versions of the pages rebuilt inside the Projects app. */
  rebuilt?: string | string[];
  areas?: string | string[];
  reader?: string | string[];
  states?: string | string[];
  /** `screen=projects` with `redesign=1`: `1` gives it an org chart, so its views are Leads, Areas and Board. */
  leads?: string | string[];
  /** `screen=projects`: `1` draws the project panel's Comments over the Harbor refit's threads (`projects.comments`). */
  comments?: string | string[];
  failed?: string | string[];
  available?: string | string[];
  /** `screen=resume`: which Resume surface to draw. See `ResumeFixture`. */
  surface?: string | string[];
  /** `screen=tex-page`: which chat, sub-page or job it opens on. */
  chat?: string | string[];
  /** `screen=tex-page`: a view; `screen=projects`: `list`, `board`, `lanes` or `areas`, the view the page opens in. */
  view?: string | string[];
  job?: string | string[];
}

/** Expo hands a repeated query parameter back as an array. */
function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** The visual frame with a folder open that lists nothing, as its owner sees it or as somebody shown none of it. */
function emptyFolder(data: ConsoleData, owner: boolean): ConsoleData {
  const path = "3-resources/books";
  const listings = {
    ...data.files.listings,
    [path]: { path, folderDefault: "private" as const, entries: [], truncated: false, manifestUsable: true },
  };
  return { ...data, files: { ...data.files, listings, selectedPath: path, canSetVisibility: owner } };
}

/** The visual frame as a member with no AI connected yet, so the welcome card is up. */
function justJoined(data: ConsoleData, folder: boolean): ConsoleData {
  const contexts = data.contexts.map((each) => (each.id === data.selectedContextId ? { ...each, role: "member", kind: "shared" as const } : each));
  return { ...data, demo: false, clients: [], contexts, files: { ...data.files, ...(folder ? { selectedPath: "1-projects" } : {}) } };
}

/** The visual frame on a note the server never got to; `note-trying` is after Try again was pressed, `note-long-name` one with no space to break at. */
function noteDidntOpen(data: ConsoleData, at: string): ConsoleData {
  const path = at === "note-long-name" ? "1-projects/2026_Q4_board_budget_final_version_reviewed.md" : (data.files.selectedPath ?? "");
  const editor = { ...data.files.editor, path: null, draft: "", baseline: "" };
  return { ...data, files: { ...data.files, editor, selectedPath: path, didntOpen: path, opening: at === "note-trying" ? path : null } };
}

const OPENED = Date.now();
/** `at=set-up`: the folders land 4 seconds after the page opens, and the next draw says they are ready. */
const justSetUp = (data: ConsoleData): ConsoleData => {
  const now = settingUp(data);
  const landed = Date.now() - OPENED > 4_000;
  return { ...now, files: landed ? { ...now.files, listings: data.files.listings } : now.files, storage: { ...now.storage, scaffoldReason: "created", scaffoldQueuedAt: OPENED + 4_000 - LAYOUT_WRITING_WINDOW_MS } as ConsoleData["storage"] };
};
/** A new workspace whose folders are being written (`LayingOutPage`): empty, with nothing open. */
function settingUp(data: ConsoleData): ConsoleData {
  const empty = { path: "", folderDefault: "private" as const, entries: [], truncated: false, manifestUsable: false };
  return { ...data, demo: false, storage: { ...data.storage, scaffoldQueuedAt: Date.now() } as ConsoleData["storage"], files: { ...data.files, listings: { "": empty }, selectedPath: null, opening: null } };
}

export function FixtureScreen({ params }: { params: FixtureParams }) {
  if (first(params.screen) === "collaboration") return <CollaborationFixture user={first(params.user)} note={first(params.note)} onComputer={first(params.place) === "computer"} />;
  if (first(params.screen) === "agent-mail-page") return <AgentMailPageFixture sheet={first(params.open) as FixtureSheet | undefined} />;
  if (first(params.screen) === "agent-mail") return <AgentMailFixture at={first(params.at)} />;
  // Every page opened from a link, a sign-in or a way back from another app, one state at a time: `LINK_PAGES` lists them.
  if (first(params.screen) === "agent-guide") return <AgentGuideFixture at={first(params.at)} />;
  if (first(params.screen) === "staff-console") return <StaffConsoleFixture at={first(params.at)} />;
  if (first(params.screen) === "link-page") return <LinkPagesFixture at={first(params.at)} />;
  if (first(params.screen) === "vault-import") return <VaultImportFixture />;
  if (first(params.screen) === "ai") return <AiLibraryFixture at={first(params.at)} />;
  // The staff console's Features tab on invented flags and groups; `at=empty` draws it with no groups.
  if (first(params.screen) === "features") return <FeaturesFixture empty={first(params.at) === "empty"} />;
  // A projects folder's List, Board and side peek on an in-memory folder. See its own header.
  if (first(params.screen) === "projects") {
    const slow = Number(first(params.slow) ?? "0");
    const view = first(params.view);
    const open = first(params.open);
    return (
      <ProjectsFixture
        member={first(params.role) === "member"}
        slowBodies={Number.isFinite(slow) ? slow : 0}
        redesign={first(params.redesign) === "1"}
        rebuilt={first(params.rebuilt) !== "0"}
        leads={first(params.leads) === "1"}
        comments={first(params.comments) === "1"}
        lifecycle={first(params.lifecycle) === "1"}
        noInbox={first(params.noinbox) === "1"}
        parked={first(params.parked) === "1"}
        at={first(params.at)}
        {...(view === "list" || view === "board" || view === "lanes" || view === "areas" ? { view } : {})}
        {...(open === undefined ? {} : { open })}
      />
    );
  }
  // The cast studio over a fixed scene; its stage is the real homepage.
  if (first(params.screen) === "cast-studio") return <CastStudioFixture />;
  if (first(params.screen) === "cast-studio-pages") return <CastStudioFixture pages />;
  if (first(params.screen) === "cast-studio-folders") return <CastStudioFixture folders />;
  if (first(params.screen) === "mail") return <MailFixture />;
  // The Mail page beside the rail's Mail button, on long, real-shaped mail. See its own header.
  if (first(params.screen) === "mail-page") return first(params.frame) === "1" ? <MailFrameFixture at={first(params.at)} /> : <MailPageFixture at={first(params.at)} />;
  // The Org chart page beside the rail's org chart button, on a made-up company. See its own header.
  if (first(params.screen) === "org-page") return <OrgPageFixture at={first(params.at)} />;
  // The Organization app, on a made-up company. See its own header.
  if (first(params.screen) === "org-app") return <OrgAppFixture at={first(params.at)} address={{ view: first(params.view), team: first(params.team), seat: first(params.seat), area: first(params.area) }} />;
  if (first(params.screen) === "areas-app") return <AreasAppFixture at={first(params.at)} />;
  if (first(params.screen) === "area-mail") return <AreaMailFixture write={first(params.at) === "write"} />;
  if (first(params.screen) === "area-routines") return <AreaRoutinesFixture rebuilt={first(params.rebuilt) === "1"} />;
  if (first(params.screen) === "metric-picker") return <MetricPickerFixture rebuilt={first(params.rebuilt) === "1"} none={first(params.at) === "none"} />;
  if(first(params.screen)==="managed-setup")return <ManagedSetupFixture/>;
  // SUPA-361 synthetic fixture route: Bots -> bot -> Setup -> Harness (opened by `bot=<slug>&connect=codex`), at 390px
  // and 1440px, never the phone's bot chat. Fixture-only; see BotsPageFixture's `?harness=` states.
  if (first(params.screen) === "bot-harness") return <ManagedSetupFixture />;
  if (first(params.screen) === "bots-page") return <BotsPageFixture />;
  // The live office on an invented organization. See its own header.
  if (first(params.screen) === "office") return <OfficeFixture pane={first(params.view) === "pane"} />;
  // The seat settings panel open beside the live office. See its own header.
  if (first(params.screen) === "seat-settings") return <SeatSettingsFixture />;
  // An area panel's Owner and Delegate lists over many bots and agents.
  if (first(params.screen) === "bot-picker") return <BotPickerFixture rebuilt={first(params.rebuilt) === "1"} none={first(params.areas) === "none"} few={first(params.areas) === "few"} reader={first(params.reader) === "1"} states={first(params.states) === "1"} />;
  // The Run panel's Box row in each state (SUPA-241). See its own header.
  if (first(params.screen) === "bot-run-box") return <BotRunBoxFixture />;
  // The Run order row in each state its mock draws (SUPA-359). See its own header.
  if (first(params.screen) === "bot-run-order") return <BotRunOrderFixture {...(first(params.case) === undefined ? {} : { only: first(params.case)! })} />;
  // The Model row of a bot on an OpenRouter key, in each state of its approved mocks.
  if (first(params.screen) === "bot-openrouter-model") return <BotOpenRouterModelFixture {...(first(params.case) === undefined ? {} : { only: first(params.case)! })} />;
  // Bot cards and presence (agent mail v2, change 7): online, offline, paused, and each card's runtime and backup.
  if (first(params.screen) === "bot-presence") return <BotPresenceFixture {...(first(params.at) === undefined ? {} : { at: first(params.at)! })} />;
  // The margin's comment card: a delegate's reply, the @ list with its hints, the refusal. See its own header.
  if (first(params.screen) === "comment-card") return <CommentCardFixture />;
  if (first(params.screen) === "meeting-join") return <MeetingJoinFixture view={first(params.at)} />;
  if (first(params.screen) === "dialogs") return <DialogsFixture at={first(params.at)} />;
  // The shared Pill and TextField and their moved callers. See its own header.
  if (first(params.screen) === "faces") return <FacesFixture />;
  if (first(params.screen) === "pills-inputs") return <PillsInputsFixture at={first(params.at)} />;
  // Every Settings page as an owner sees it, signed in, on invented data. See its own header.
  if (first(params.screen) === "workspace-location") return <WorkspaceLocation value={first(params.at) === "mac" ? "mac" : "cloud"} onChange={() => {}} onContinue={() => {}} onLeave={() => {}} />;
  if (first(params.screen) === "settings") return <SettingsFixture at={first(params.at)} state={first(params.state)} />;
  if (first(params.screen) === "actions") return <ActionsFixture />;
  if (first(params.screen) === "switches") return <SwitchesFixture />;
  // A sheet with its column menu, filters and choice cells. See its own header.
  if (first(params.screen) === "sheet") return <SheetFixture />;
  if (first(params.screen) === "older-edits") return <OlderEditsFixture at={first(params.at)} />;
  // The shared Banner and its callers. See its own header.
  if (first(params.screen) === "trash") return <TrashFixture empty={first(params.at) === "empty"} />;
  if (first(params.screen) === "banner") return <BannerFixture />;
  if (first(params.screen) === "transcription-consent") return <TranscriptionConsentFixture view={first(params.at)} />;
  if (first(params.screen) === "meeting-card") return <MeetingCardFixture warn={first(params.warn)} at={first(params.at)} />;
  if (first(params.screen) === "domain") return <DomainFixture at={first(params.at)} site={first(params.site)} />;
  // The live map open over Browse, on invented data. See its own header.
  if (first(params.screen) === "live-map") return <LiveMapFixture />;
  if (first(params.screen) === "text-tex") return <TextTexFixture at={first(params.at)} />;
  // Settings › People with an owner and a co-owner; `at=co-owner` draws it as the co-owner. See its own header.
  if (first(params.screen) === "members") return <MembersFixture asCoOwner={first(params.at) === "co-owner"} />;
  if (first(params.screen) === "whats-new") return <WhatsNewFixture />;
  // The real share dialog open over a plain page, with dense invented sharing. See its own header.
  if (first(params.screen) === "share-dialog") return <ShareDialogFixture />;
  if (first(params.screen) === "vault-panel") return <VaultPanelFixture />;
  if (first(params.screen) === "rail-frame") return <RailFrameFixture {...(first(params.at) === undefined ? {} : { at: first(params.at)! })} {...(first(params.computers) === undefined ? {} : { computers: first(params.computers)! })} {...(first(params.open) === undefined ? {} : { open: first(params.open)! })} />;
  if (first(params.screen) === "history-file") return <HistoryFileFixture phone={first(params.at) === "phone"} />;
  if (first(params.screen) === "tex-page") return <TexPageFixture params={params as Record<string, string | string[] | undefined>} />;
  // The console frame with the right panel on the Tex tab, fed by a local fake chat. See its own header.
  // A person's chat with a bot (SUPA-267), one state per URL, on invented data. See its own header.
  if (first(params.screen) === "bot-chat") return <BotChatFixture state={first(params.state) ?? "chat"} />;
  if (first(params.screen) === "tex-chat") return <TexChatFixture params={params as Record<string, string | string[] | undefined>} />;
  // The phone check; `at=code` opens on the code step. Nothing is sent until a button is pressed.
  if (first(params.screen) === "phone-check") {
    const step = <PhoneCheckScreen initialSentTo={first(params.at) === "code" ? "+15555550100" : undefined} canSkip={first(params.skip) === "1"} />;
    // `answer=wrong` or `answer=invalid_phone`: the server that says it to every press, for the error states.
    const answer = first(params.answer);
    if (answer === undefined) return step;
    return <ConvexProvider client={{ action: async () => ({ status: answer }), mutation: async () => null } as unknown as ConvexReactClient}>{step}</ConvexProvider>;
  }
  // ⌘K's in: filter and workspace chips, on invented workspaces. See its own header.
  if (first(params.screen) === "palette-filters") return <PaletteFilterFixture />;
  // ⌘K's answered search: rich rows, preview, Tab narrows the tree. See its own header.
  if (first(params.screen) === "palette-results") return <PaletteResultsFixture />;
  if (first(params.screen) === "shared") return <SharedInboxFixture at={first(params.at)} />;
  // `/invite` with three invitations: the shared Card on a real screen.
  if (first(params.screen) === "invites") return <InvitesFixture />;
  // The Connections page with seven invented AI apps, for a dense screenshot. See its own header.
  if (first(params.screen) === "connections") return <ConnectionsFixture />;
  if (first(params.screen) === "shared-link") return <SharedLinkFixture anyone={first(params.anyone) !== "no"} folder={first(params.at) === "folder"} />;

  /*
    The application frame, which is otherwise on no browser-reachable screen
    either — `E2EFixtureScreen` reproduces the console's panes and says in its
    own header that it does not reproduce `AppFrame`. The folding panels are all
    layout claims, which is the one class jsdom cannot check.
  */
  if (first(params.screen) === "app-frame") return <AppFrameFixture />;
  if (first(params.screen) === "console-sidebar-nav") return <ConsoleSidebarNavFixture />;
  if (first(params.screen) === "note-page") return <NotePageFixture />;
  if (first(params.screen) === "phone-shell") return <PhoneShellFixture />;
  // SUPA-527 route A: fixture-only Notes↔Mail switching surface with the return timing harness. Synthetic fixture
  // evidence only (made-up personas and notes, simulated phone viewport); never a live-auth or production run.
  if (first(params.screen) === "page-return-memory") {
    const trials = Number(first(params.trials));
    const cycles = Number(first(params.cycles));
    return (
      <PageReturnMemoryFixture
        flags={first(params.flags)}
        trials={Number.isFinite(trials) && trials > 0 ? trials : undefined}
        cycles={Number.isFinite(cycles) && cycles >= 0 ? cycles : undefined}
      />
    );
  }
  // The same frame with real contents, for looking at. See its own header for
  // why it is a separate screen rather than a flag on the one above.
  if (first(params.screen) === "app-frame-visual") {
    const tabs = first(params.tabs);
    const visual = (
      <AppFrameVisualFixture
        panel={first(params.panel) === "meetings" || first(params.panel) === "meetings-list"}
        meetingsList={first(params.panel) === "meetings-list"}
        nextMeeting={first(params.meeting) === "soon"}
        trashed={first(params.trashed) ?? null}
        line={first(params.line) ?? null}
        shape={{
          ...(tabs === undefined ? {} : { tabs: fixtureTabs(Number(tabs)) }),
          // The empty states drawn in the real window: a missing note, and nothing open (guide 7).
          ...(first(params.at) === "notfound"
            ? { data: (d: ConsoleData) => ({ ...d, files: { ...d.files, selectedPath: "1-projects/old-plan.md", notFound: "1-projects/old-plan.md" } }) }
            : first(params.at) === "nothing"
              ? { data: (d: ConsoleData) => ({ ...d, files: { ...d.files, selectedPath: null } }) }
              // A folder nothing in is shared with the reader; `at=empty-folder` is its owner's, with nothing in it.
              : first(params.at) === "note-didnt-open" || first(params.at) === "note-long-name" || first(params.at) === "note-trying"
                ? { data: (d: ConsoleData) => noteDidntOpen(d, first(params.at) ?? "") }
              // Somebody who has just joined, over a folder's page or a note (`BrowseNotices`).
              : first(params.at) === "welcome-folder" || first(params.at) === "welcome-note"
                ? { data: (d: ConsoleData) => justJoined(d, first(params.at) === "welcome-folder") }
              : isQuietLineState(first(params.at))
                ? {
                    data: (d: ConsoleData) => quietLineState(d, first(params.at)!, first(params.empty) === "1"),
                    ...(first(params.at) === "no-storage" ? { tabs: { tabs: [], activePath: null, closed: [] } } : {}),
                  }
              : first(params.at) === "setting-up"
                ? { data: settingUp }
              : first(params.at) === "set-up"
                ? { data: justSetUp }
              : first(params.at) === "working-now"
                ? { data: workingNow }
              : first(params.at) === "activity"
                ? { data: activityLines }
              : first(params.at) === "empty-folder" || first(params.at) === "unshared-folder"
                ? { data: (d: ConsoleData) => emptyFolder(d, first(params.at) === "empty-folder") }
                : {}),
        }}
      />
    );
    const fixes = first(params.fixes);
    const flags = first(params.flags);
    if (fixes !== "on" && flags === undefined) return visual;
    const client = { watchQuery: () => ({ localQueryResult: () => fixtureFlags({ fixes, flags }), onUpdate: () => () => {} }) } as unknown as ConvexReactClient;
    return <ConvexProvider client={client}>{visual}</ConvexProvider>;
  }

  // Every surface that offers a stopped meeting back. See its own header.
  if (first(params.screen) === "resume") {
    const surface = first(params.surface);
    return <ResumeFixture surface={isResumeSurface(surface) ? surface : "menu"} noteOpen={first(params.note) !== "0"} />;
  }

  /*
    The storage step, which is otherwise on no browser-reachable screen:
    `/welcome` needs a session and a deployment, and the three screens behind
    that step are all layouts — the one class jsdom cannot check.
  */
  // The handle screen with "How did you hear about us?" above Continue; `HeardFixture` lists its states.
  if (first(params.screen) === "heard") return <HeardFixture heard={first(params.heard)} state={first(params.state)} />;

  // The one sign-in (step 3 of the sign-in redo), for shots beside the sign-in sketch.
  if (first(params.screen) === "one-sign-in") return <OneSignInFixture step={first(params.step)} />;

  // The page Google returns to after a Gmail connects; `GmailDoneFixture` lists its states.
  if (first(params.screen) === "gmail-done") return <GmailDoneFixture state={first(params.state)} />;

  // The page a link Tex texted opens; `SignInLinkFixture` lists its states.
  if (first(params.screen) === "signin-link") return <SignInLinkFixture state={first(params.state)} />;

  // The screen after the handle: the free start taken for them; `fork=asked` draws the old question.
  if (first(params.screen) === "first-run-fork") return <ForkFixture asked={first(params.fork) === "asked"} />;

  if (first(params.screen) === "first-run-storage") {
    const at = first(params.at);
    return (
      <FirstRunStorageFixture
        start={at === "confirm" || at === "settling" ? at : "choose"}
        available={first(params.available) !== "no"}
        slow={first(params.slow) === "yes"}
        failed={first(params.failed) === "yes"}
      />
    );
  }

  // `tex=fake`: Tex in the open note, answered by a scripted pretend gateway (`fixtureTransport.ts`).
  if (first(params.tex) === "fake" && texInNoteFixture() === null) setTexInNoteFixture(fakeNoteRunFetch());
  // The console, and whatever a return from Stripe said on the way in.
  return (
    <E2EFixtureScreen returned={checkoutOutcomeFrom(first(params[CHECKOUT_PARAM]))} note={first(params.note) ?? null} trashed={first(params.trashed) ?? null} line={first(params.line) ?? null} />
  );
}
