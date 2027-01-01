import { useEffect, useMemo, useReducer, useState, type ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ConvexProvider, type ConvexReactClient } from "convex/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MailApp } from "../console/agentMail/MailApp";
import { ANSWER_THREADS, FINISHED_PROJECTS } from "../console/agentMail/fake/answers";
import { fakeMail, type FakeMail } from "../console/agentMail/fake/api";
import { FILED, peopleMail } from "../console/agentMail/fake/pinned";
import { fakeBots, learnFakeBots } from "../console/agentMail/fake/bots";
import { fakePorts } from "../console/agentMail/fake/ports";
import { ConsoleGrantSessionContext } from "../agent/useConsoleGrant";
import { ConsoleFrame } from "../console/ConsoleFrame";
import { useE2EFixtureConsoleData } from "../console/e2eFixtureData";
import { editorReducer } from "../console/files/editor";
import { useStaticFileBrowser } from "../console/files/useDemoFileBrowser";
import type { ConsoleRouter } from "../console/layout/types";
import type { MailRoute } from "../console/mailPage/MailRouteContext";
import { routeForPath, settingsFromQuery } from "../console/nav";
import { BrowsePane } from "../console/panes/BrowsePane";
import { PhoneShell } from "../console/phoneShell/PhoneShell";
import { PhoneShellForced, usePhoneShellState } from "../console/phoneShell/usePhoneShellState";
import type { ConsoleData } from "../console/types";
import { harborPlaces, harborTree } from "./phoneShellNotes";
import { FakeTex } from "./AgentMailFixture";
import { OrgAppFixture } from "./OrgAppFixture";
import { ProjectsFixture } from "./projects/ProjectsFixture";
import { densityFor } from "../app/frame";
import { FloatingRecordingPill } from "../meetings/host/RecordingPill";
import { MeetingsListScreen } from "../meetings/host/MeetingsListScreen";
import { MeetingPage } from "../meetings/host/MeetingPage";
import { meetingRows, recordingFrom, useMadeUpRecording } from "./meetingPageFixture";
import { layout, space } from "../design/tokens";
import { PhoneTopSearch } from "../console/phoneShell/phoneTop";
import { PhoneWorkLead } from "../console/phoneShell/PhoneWorkTop";
import type { TexBodyProps } from "../console/agentMail/ports";
import { TexChatTab } from "../tex/chat/TexChatTab";
import { NO_GATEWAY, standInForTex } from "./phoneShellTex";
import { fixtureFlags } from "./fixtureFlags";

/**
 * The phone shell with made-up notes, mail and Tex (`?screen=phone-shell`), for comparing with the two mocks approved on
 * 2026-12-24. `at=mail` is its Mail tab over the made-up mail; anything else is the real `ConsoleFrame` on Notes, or on
 * the note `note` names (`note=projects` is the Projects page). `talk=now` has a talk with Tex going on. `notes=8` is how many notes there are.
 * `mail=none` is Mail with a bot there and no mail yet, `mail=slow` one still loading and `mail=failed` one that did not load.
 * `mail=answers` has asks answered and waiting to be accepted, one the reader owes and one they can take back.
 * `at=org` is its Organization page over the made-up company, with `view`, `team`, `seat`, `area` as in
 * `?screen=org-app` and `as` for its `at`; `at=projects` its Projects page over a made-up café's, with `open` naming a
 * project to open.
 * `rec=new|live|paused|ended|resumed|failed|idle` has a made-up meeting in that state (`meetingPageFixture.ts`), and
 * `meeting=now` opens its page, `meeting=all` the table of them: where a note would be on a computer, a page of its own
 * on a phone. `side=meetings` opens the right panel on Meetings.
 * `host=cloud|here|awake|asleep|away` says where the crew's workspace lives (SUPA-544): in the cloud beside one on a Mac, on
 * this Mac, or on a Mac that is awake, asleep or not known about. `host=many` is the cloud with a long list of workspaces.
 * `mail=again` is `none`, asked for again a second after it opened, with no answer to that.
 * `flags=app.page-return-memory` (comma-separated, fixture allow-list only) adds fixture flags to `myFlags`, so a
 * fixture build can draw the flag-on UI; `fixes=on` still means `mobile.small-page-fixes`. See `fixtureFlags.ts`.
 */
const WORKSPACE = "harbor-crew";

/** How many notes `notes=` asks for; nothing for the mock's own. */
const counted = (notes: string | undefined): number | undefined => (/^\d+$/.test(notes ?? "") ? Number(notes) : undefined);

const clientFor = (count: number | undefined, flags: readonly string[]) => ({
  watchQuery: (query: FunctionReference<"query">) => ({
    onUpdate: () => () => {},
    localQueryResult: () => getFunctionName(query).endsWith(":myFlags") ? flags : harborPlaces(count)[getFunctionName(query).split(":").at(-1)!],
  }),
  action: async (action: FunctionReference<"action">, args?: { workspaceId?: string }) =>
    // The meetings are the crew's; the other workspace has none.
    getFunctionName(action).endsWith(":folderNotes") && args?.workspaceId !== "ada" ? meetingRows() : getFunctionName(action).endsWith(":mintConsoleGrant") ? { accessToken: "made-up", expiresAt: Date.now() + 3_600_000, scopes: [] } : { results: [], sources: [] },
  query: async () => null,
  mutation: async () => null,
}) as unknown as ConvexReactClient;

export function PhoneShellFixture() {
  const { at, talk, notes, fixes, flags } = useLocalSearchParams<{ at?: string; talk?: string; notes?: string; fixes?: string; flags?: string | string[] }>();
  const one = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value);
  const [client] = useState(() => clientFor(counted(notes), fixtureFlags({ fixes: one(fixes), flags: one(flags) })));
  useState(() => standInForTex(talk === "now"));
  return (
    <ConvexProvider client={client}>
      <ConsoleGrantSessionContext.Provider value="made-up">
        <PhoneShellForced.Provider value><Recording when={at !== undefined} />{at === "mail" || at === "sections" || at === "nobody" || at === "nobody-member" ? <InMail at={at} /> : at === "org" ? <InWork at="org"><OrgPart /></InWork> : at === "projects" ? <InWork at="projects"><ProjectsPart /></InWork> : <InNotes />}</PhoneShellForced.Provider>
      </ConsoleGrantSessionContext.Provider>
    </ConvexProvider>
  );
}

/** The recording pill over the pages that are not the console's own, which bring theirs. */
function Recording({ when }: { when: boolean }) {
  const { rec } = useLocalSearchParams<{ rec?: string }>();
  useMadeUpRecording(when ? recordingFrom(rec) : null);
  return when ? <FloatingRecordingPill onOpen={() => {}} /> : null;
}

function useHarbor(note: string | null): ConsoleData {
  const demo = useE2EFixtureConsoleData();
  const count = counted(useLocalSearchParams<{ notes?: string }>().notes);
  const tree = useMemo(() => harborTree(note, count), [note, count]);
  const browser = useStaticFileBrowser(tree, WORKSPACE);
  const [draft, edit] = useDraft(browser.editor);
  const { host } = useLocalSearchParams<{ host?: string }>();
  return hostedAt(host, {
    ...demo,
    demo: false,
    endpoint: NO_GATEWAY,
    referrals: undefined,
    sharedInbox: undefined,
    activity: undefined,
    selectedContextId: WORKSPACE,
    contexts: [
      { id: WORKSPACE, slug: WORKSPACE, displayName: "Harbor crew", role: "owner", kind: "shared", status: "ok" },
      { id: "ada", slug: "ada", displayName: "Ada's notes", role: "owner", kind: "personal", status: "ok" },
    ],
    viewer: { ...demo.viewer, name: "@ada", initial: "A" },
    storage: { ...demo.storage, noteCount: 214 } as ConsoleData["storage"],
    files: {
      ...browser,
      selectedPath: browser.selectedPath === "" ? null : browser.selectedPath,
      editor: draft,
      setDraft: edit,
      canEdit: true,
      canShare: true,
      canSetVisibility: true,
    },
  });
}

const MANY = ["town-choir", "book-club", "garden-plot", "allotment-society-newsletter-team", "field-notes", "press-room", "river-walks", "school-run"];

/** `host=`: the same workspace, living somewhere else. */
function hostedAt(host: string | undefined, data: ConsoleData): ConsoleData {
  if (host === undefined) return data;
  const local = host !== "cloud" && host !== "many";
  const drawn = host === "here" || host === "awake" || !local;
  return {
    ...data,
    contexts: [
      ...data.contexts.map((context) => (local && context.id === WORKSPACE ? { ...context, hosting: "local" as const } : context)),
      { id: "cabin", slug: "cabin-plans", displayName: "Cabin plans", role: "member", kind: "shared", status: "ok", hosting: "local" },
      ...(host === "many" ? MANY.map((slug) => ({ id: slug, slug, displayName: slug, role: "member" as const, kind: "shared" as const, status: "ok" as const })) : []),
    ],
    storage: local ? null : data.storage,
    ...(host === "awake" || host === "asleep" ? { macHost: { state: host, name: "Dana’s MacBook Pro", lastSeenAt: Date.now() - 3_600_000, retry: () => {} } } : {}),
    files: { ...data.files, onAMac: local && host !== "away", onThisMac: host === "here", ...(host === "awake" ? { macReach: "awake" as const } : {}), ...(host === "asleep" ? { macAsleep: { mac: "Dana’s MacBook Pro", seen: true } } : {}), ...(drawn ? {} : { selectedPath: null, listings: {}, canEdit: false }) },
  };
}

function InNotes() {
  const router = useRouter();
  const { note } = useLocalSearchParams<{ note?: string }>();
  const data = useHarbor(note ?? null);
  // Settings is a parameter of the address; the rest of what would leave this screen goes nowhere.
  const [settings, setSettings] = useState<string | undefined>(undefined);
  const asked = useLocalSearchParams<{ rec?: string; meeting?: string; side?: string }>();
  const recording = useMadeUpRecording(recordingFrom(asked.rec));
  const [meeting, setMeeting] = useState<string | null>(asked.meeting ?? null);
  const at = meeting === "now" ? recording.id : meeting;
  const phone = densityFor(useWindowDimensions().width) === "compact";
  const still = useMemo<ConsoleRouter>(
    () => ({ ...router, push: () => {}, replace: () => {}, setParams: (next: Record<string, unknown>) => {
        if ("settings" in next) setSettings(next.settings as string | undefined);
        if ("meeting" in next) setMeeting((next.meeting as string | undefined) ?? null);
      } }) as ConsoleRouter,
    [router],
  );
  const params = { openSettingsSection: settings === undefined ? null : settingsFromQuery(settings), openSettingsHome: settings === "home", checkoutReturn: null, connectAgent: null, meetingAt: phone ? null : at, meetingsOpen: asked.side === "meetings" ? ("open" as const) : null };
  if (!recording.ready) return null;
  if (phone && at !== null) {
    return at === "all" ? <MeetingsListScreen from={[{ id: WORKSPACE, slug: WORKSPACE }]} /> : <MeetingPage meetingId={at} onBack={() => setMeeting(null)} onNote={() => setMeeting(null)} />;
  }
  return (
    <>
    <ConsoleFrame data={data} route={routeForPath(`/console/${WORKSPACE}`, { cleanUrls: true })} router={still} params={params}>
      <BrowsePane data={data} onOpenSettings={(section) => setSettings(section ?? "home")} />
    </ConsoleFrame>
    <FloatingRecordingPill onOpen={setMeeting} />
    </>
  );
}

/** The made-up mail, or a list with nothing in it, still loading, not loaded or being read again. */
function mailIn(state: string | undefined): FakeMail {
  if (state === undefined) return fakeMail();
  if (state === "answers") return fakeMail({ threads: ANSWER_THREADS, pages: FINISHED_PROJECTS, closed: [] });
  // A bot not written to yet is somebody there; with nobody at all, the first-time screen takes the list's place.
  const mail = fakeMail({ threads: [], bosses: ["marlow"] });
  if (state === "again") {
    let asked = 0;
    const once: FakeMail["api"]["chats"] = (view, next) => (++asked === 1 ? mail.api.chats(view, next) : new Promise<never>(() => {}));
    const live: FakeMail["live"] = (hear) => {
      const back = setTimeout(() => hear({ t: "back" }), 1_000);
      return () => clearTimeout(back);
    };
    return { ...mail, api: { ...mail.api, chats: once }, live };
  }
  const chats = state === "slow" ? () => new Promise<never>(() => {}) : state === "failed" ? () => Promise.reject(new Error("made up")) : null;
  return chats === null ? mail : { ...mail, api: { ...mail.api, chats } };
}

/** The real chat over the made-up gateway, so what the shell keeps of it can be tried. */
const LiveTex = ({ active, onOpen }: TexBodyProps) => <TexChatTab active={active} onOpenNote={onOpen} workspaceId="ada" endpoint={NO_GATEWAY} />;

/** `sections` has a chat pinned and two sections, `nobody` is somebody new with no mail, and `nobody-member` one who may not add a bot or invite. */
function InMail({ at }: { at: string }) {
  const data = useHarbor(null);
  const shell = usePhoneShellState({ phone: true, signedIn: true, page: "mail" });
  const [open, setOpen] = useState(true);
  const mail: MailRoute = { open, workspaceId: WORKSPACE, slug: WORKSPACE, me: "@ada", openMail: () => setOpen(true), openThread: () => {}, closeMail: () => setOpen(false), toggle: () => {} };
  const { mail: state } = useLocalSearchParams<{ mail?: string }>();
  const ports = useMemo(() => {
    learnFakeBots(fakeBots());
    if (at === "sections") return fakePorts(peopleMail(1, FILED), { Tex: FakeTex });
    if (at === "mail") return fakePorts(mailIn(state), { Tex: LiveTex });
    return fakePorts(fakeMail({ threads: [], directs: [], bosses: [], peers: [], closed: [] }), { Tex: FakeTex, ...(at === "nobody" ? { addBot: () => {}, invite: () => {} } : {}) });
  }, [at, state]);
  const none = () => {};
  return (
    <PhoneShell
      shell={shell}
      data={data}
      page="other"
      mail={mail}
      files={{ onSearch: none, switcherProps: { data, label: "Harbor crew", onOpenContext: none } }}
      tools={{ tex: { workspaceId: "ada", endpoint: data.endpoint }, author: "@ada" }}
      you={{ onWorkspace: none, onSettings: none }}
      makes={{ note: { onPress: none } }}
      work={{ at: null, projects: none, org: none }}
      goHome={() => setOpen(false)}
      onNewWorkspace={none}
    >
      <MailApp ports={ports} onBack={none} />
    </PhoneShell>
  );
}

function OrgPart() {
  const { view, team, seat, area, as } = useLocalSearchParams<{ view?: string; team?: string; seat?: string; area?: string; as?: string }>();
  return <OrgAppFixture at={as} address={{ view, team, seat, area }} />;
}

/** The Projects page of a workspace with an org chart, under the bar the console draws over it. */
function ProjectsPart() {
  const { open } = useLocalSearchParams<{ open?: string }>();
  return (
    <View style={{ flex: 1 }}>
      <View style={{ height: layout.phoneTopBar, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingLeft: space.x3, paddingRight: space.x4 }}>
        <PhoneWorkLead />
        <PhoneTopSearch onSearch={() => {}} />
      </View>
      <ProjectsFixture redesign leads {...(open === undefined ? {} : { open })} />
    </View>
  );
}

/** A page of the Work tab in the shell, so what floats over it is there to be seen. */
function InWork({ at, children }: { at: "org" | "projects"; children: ReactNode }) {
  const data = useHarbor(null);
  const shell = usePhoneShellState({ phone: true, signedIn: true, page: "work" });
  const [work] = useState(() => ({ at, projects: () => {}, org: () => {} }));
  const none = () => {};
  return (
    <PhoneShell
      shell={shell}
      data={data}
      page="work"
      work={work}
      goHome={none}
      onNewWorkspace={none}
      mail={{ open: false, workspaceId: WORKSPACE, slug: WORKSPACE, me: "@ada", openMail: none, openThread: none, closeMail: none, toggle: none }}
      files={{ onSearch: none, switcherProps: { data, label: "Harbor crew", onOpenContext: none } }}
      tools={{ tex: { workspaceId: "ada", endpoint: data.endpoint }, author: "@ada" }}
      you={{ onWorkspace: none, onSettings: none }}
      makes={{ note: { onPress: none } }}
    >
      {children}
    </PhoneShell>
  );
}

/** The static browser never edits; this keeps the words typed over the note it has open. */
function useDraft(opened: ConsoleData["files"]["editor"]): [ConsoleData["files"]["editor"], (text: string) => void] {
  const [draft, dispatch] = useReducer(
    (now: { from: typeof opened; editor: typeof opened }, action: { opened: typeof opened } | { text: string }) =>
      "opened" in action ? { from: action.opened, editor: action.opened } : { ...now, editor: editorReducer(now.editor, { type: "edited", text: action.text }) },
    { from: opened, editor: opened },
  );
  useEffect(() => dispatch({ opened }), [opened]);
  const [edit] = useState(() => (text: string) => dispatch({ text }));
  return [draft.from === opened ? draft.editor : opened, edit];
}
