import { useMemo, useState, type ReactNode } from "react";
import { ConvexProviderWithAuth, type ConvexReactClient } from "convex/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { JOB_LABEL } from "@context/shared/src/folderRoles.cjs";
import * as jobs from "@context/shared/src/folderJobInfo.cjs";
import { CustomEmojiContext, type CustomEmojiValue } from "../console/emoji/context";
import type { FolderJobsAnswer } from "../console/files/folderJobsView";
import { viewFor as domainView } from "./DomainFixture";
import { DomainViewOverride } from "../console/settings/panels/DomainPanel";
import { TexSourceOverride } from "../console/settings/panels/TexHabits";
import { WebsiteViewOverride } from "../console/settings/panels/WebsiteCard";
import { HostingAnswersOverride } from "../console/storage/hosting/HostingSection";
import { AppsWaitingOverride } from "../console/settings/panels/AppsPanel";
import { AskStopsWith } from "../console/plugins/routineStops";
import { hostingFixture } from "./hostingFixture";
import { meetingsOffFixture } from "./meetingsOffFixture";
import { SettingsOverlay } from "../console/settings/SettingsOverlay";
import type { SettingsSectionKey } from "../console/settings/sections";
import type { GoogleActions } from "../console/google/GoogleConnectionsCard";
import type { GroupActions } from "../console/groups/groups";
import type { MemberActions } from "../console/members/members";
import type { ShareActions } from "../console/shares/shares";
import type { TexPageSource } from "../tex/page/texPageSource";
import type { ConsoleData, StorageActions } from "../console/types";
import { lightColors } from "../design/tokens/colors";
import { useDemoConsoleData } from "../console/useDemoConsoleData";

function withoutAreas(data: ConsoleData): ConsoleData {
  const view = data.contextPlugins;
  return view.state !== "ready" ? data : { ...data, contextPlugins: { ...view, plugins: view.plugins.map((plugin) => (plugin.id === "context-app-areas" ? { ...plugin, enabled: false } : plugin)) } };
}

/** How many routines the made-up workspace would stop, as its Apps page asks: three, still being counted, or not counted. */
const threeStop = () => async () => 3;
const STOPS: Readonly<Record<string, () => () => Promise<number | null>>> = {
  "stops-counting": () => () => new Promise(() => {}),
  "stops-uncounted": () => async () => null,
};

/**
 * `/e2e-fixture?screen=settings&at=<section>`: any page of Settings as a
 * signed-in owner sees it, so the whole of it can be checked against its
 * design in a browser. `state=shared` opens a shared workspace; `state=removals`
 * shows apps and Macs whose removal is on its way or failing, where every new
 * press fails; `state=hosting-…` has a workspace's hosting in one state (`hostingFixture.ts`);
 * `state=areas-off` has Areas off; `state=stops-…` can't count an app's routines yet, or at all; `state=meetings-off…` has Meetings off, with something still on the device or not (`meetingsOffFixture.ts`). Everything is invented, nothing is sent, and a change goes nowhere.
 */
export function SettingsFixture({ at, state }: { at?: string; state?: string }) {
  const demo = useDemoConsoleData();
  const [section, setSection] = useState<SettingsSectionKey>((at as SettingsSectionKey | undefined) ?? "workspace");
  const [home, setHome] = useState(at === undefined);
  const shared = state === "shared" || state === "meetings-off-own";
  const { data, answers, waiting } = useMemo(() => {
    const owned = withRemovals(asOwner(demo, shared), state === "removals");
    const off = meetingsOffFixture(state, owned);
    return { ...(hostingFixture(state, owned) ?? { data: off?.data ?? (state === "areas-off" ? withoutAreas(owned) : owned), answers: null }), waiting: off?.waiting ?? null };
  }, [demo, shared, state]);
  return (
    <Signed client={state === "removals" ? REMOVALS_CLIENT : CLIENT}>
      <AppsWaitingOverride.Provider value={waiting}>
      <AskStopsWith.Provider value={STOPS[state ?? ""] ?? threeStop}>
      <HostingAnswersOverride.Provider value={answers}>
      <TexSourceOverride.Provider value={TEX}>
        <CustomEmojiContext.Provider value={EMOJI}>
          <WebsiteViewOverride.Provider value={{ state: { state: "enabled", handlePath: "/@ada", canManage: true } as never, actions: { enable: nothing, disable: nothing }, failed: false } as never}>
            <DomainViewOverride.Provider value={domainView("live")}>
              <SettingsOverlay
                key={String(home)}
                data={data}
                section={section}
                startOnList={home}
                onSelect={(next) => {
                  setHome(false);
                  setSection(next);
                }}
                onSwitchContext={() => {}}
                onSignOut={() => {}}
                onSignOutEverywhere={nothing}
                onDismiss={() => {}}
              />
            </DomainViewOverride.Provider>
          </WebsiteViewOverride.Provider>
        </CustomEmojiContext.Provider>
      </TexSourceOverride.Provider>
      </HostingAnswersOverride.Provider>
      </AskStopsWith.Provider>
      </AppsWaitingOverride.Provider>
    </Signed>
  );
}

const nothing = async () => {};
/** Any set of actions: each one is there, so its control is drawn, and does nothing. */
const actions = <T,>(fixed: object = {}): T =>
  new Proxy(fixed, { get: (held, key) => (key in held ? (held as Record<PropertyKey, unknown>)[key] : nothing), has: () => true }) as T;

/** A round picture, so an emoji row has one to show. */
const dot = (ink: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><circle cx="10" cy="10" r="9" fill="${ink}"/></svg>`)}`;
const EMOJI_INK: Record<string, string> = { "ship-it": lightColors.ok, "party-ada": lightColors.warn };

const TEX = {
  list: async () => ({ kind: "ok", value: { items: [], habits: { checkins: true, checkinTimes: "10:00 AM, 2:00 PM, 6:00 PM, 11:00 PM", quietHours: "10 pm to 7 am", pings: "strict", overnight: true, tidy: false } } }),
  act: async () => ({ ok: true }),
} as unknown as TexPageSource;

const EMOJI: CustomEmojiValue = {
  generation: 0,
  names: ["ship-it", "party-ada", "thanks"],
  canEdit: true,
  load: async (name: string) => dot(EMOJI_INK[name] ?? lightColors.accent),
  rename: async () => null,
  remove: async () => null,
  openAdd: async () => null,
} as unknown as CustomEmojiValue;

const HELD: Record<string, string> = {
  inbox: "inbox",
  projects: "projects",
  areas: "areas",
  resources: "resources",
  archive: "archive",
  tex: "tex",
  website: "website",
};

const FOLDERS: FolderJobsAnswer = {
  jobs: jobs.SHOWN_JOBS.map((job) => ({
    job,
    label: JOB_LABEL[job],
    group: jobs.JOB_GROUP[job],
    line: jobs.JOB_LINE[job],
    path: HELD[job] ?? null,
    canChange: true,
    canRemove: jobs.canRemoveJob(job),
  })) as FolderJobsAnswer["jobs"],
  inboxParts: jobs.INBOX_PARTS.map((name) => ({ name, label: jobs.INBOX_PART_LABEL[name], path: null })) as FolderJobsAnswer["inboxParts"],
  guesses: [],
  missingNeeded: [],
  folders: Object.values(HELD),
};

/** The demo's console, held by its owner with a working control plane behind it. */
/** Two long names that start alike, told apart only by their ends and by the role under each. */
const LONG_NAMED = (["editor", "member"] as const).map((role, i) => {
  const slug = ["harbor-refit-volunteers", "harbor-refit-volunteer2"][i]!;
  return { id: slug, slug, displayName: slug, role, kind: "personal" as const, status: "ok" as const };
});

function asOwner(demo: ConsoleData, shared: boolean): ConsoleData {
  const base: ConsoleData = {
    ...demo,
    demo: false,
    viewer: { ...demo.viewer, name: "Ada Okafor" },
    deleteAccount: nothing,
    contexts: demo.contexts.map((context) => (context.id === demo.selectedContextId ? { ...context, role: "owner", displayName: shared ? "Acme" : "Ada's notes", kind: shared ? "shared" : "personal" } : context)).concat(LONG_NAMED),
    storage: demo.storage ? { ...demo.storage, versioningOn: false } : demo.storage,
    storageActions: actions<StorageActions>({ workspaceId: "ws_fixture" }),
    googleActions: actions<GoogleActions>({ workspaceId: "ws_fixture" }),
    members: { ...demo.members, actions: actions<MemberActions>({ iAmOwner: true, coOwnersAllowed: true }) },
    shares: { ...demo.shares, actions: actions<ShareActions>() },
    groups: { ...demo.groups, actions: actions<GroupActions>() },
    advanced: { ...demo.advanced, keyExport: { export: async () => null }, deletion: shared ? { slug: "acme", blocked: null, run: nothing } : undefined } as ConsoleData["advanced"],
    meaningSearch: { status: { state: "on", canChange: true }, set: nothing } as ConsoleData["meaningSearch"],
    contextPlugins: { ...demo.contextPlugins, canManage: true, actions: actions() } as ConsoleData["contextPlugins"],
    files: { ...demo.files, folderJobs: async () => FOLDERS, setFolderJob: nothing, addBuiltInFolder: nothing } as unknown as ConsoleData["files"],
  };
  return base;
}

const refuse = async () => {
  throw new Error("offline");
};
/** The demo's apps with Remove working, the first two already on their way out. */
function withRemovals(data: ConsoleData, on: boolean): ConsoleData {
  if (!on) return data;
  const stands = ["failing", "removing"] as const;
  return { ...data, clients: data.clients.map((client, index) => ({ ...client, revoke: refuse, ...(index < stands.length ? { removal: stands[index] } : {}) })) };
}

const NOW = Date.now();
const DAY = 24 * 60 * 60 * 1000;
/** What the control plane answers here, by function name. Anything else is still loading. */
const ANSWERS: Record<string, unknown> = {
  "texHome:mine": { line: "+15555550177" },
  "accountName:myName": { name: "Ada Okafor" },
  "names:myUsername": { username: "ada", formerNames: [], changesLeft: 2 },
  "signInEmails:myEmails": [
    { email: "ada@example.com", mail: true },
    { email: "ada@work.example", mail: false },
  ],
  "oneSignIn:myGoogle": { email: "ada@example.com" },
  "oneSignIn:settings": { on: true, google: true },
  "phoneCheck:myPhoneCheck": { required: false, confirmed: true, needsEmail: false, canSkip: false, phone: "+15555550100" },
  "signInAlerts:myPhonePause": { paused: false },
  "emailRecovery:myEmailRecovery": null,
  "emailProof:mySessions": [
    { id: "s1", signedInAt: NOW - DAY, current: true, label: "Chrome on Mac" },
    { id: "s2", signedInAt: NOW - 9 * DAY, current: false, label: "iPhone" },
    { id: "s3", signedInAt: NOW - 12 * DAY, current: false, label: "Work laptop" },
  ],
  "blocks:listBlockedPeople": [],
  "authorizations:listMyMachines": [],
  "accountDeletion:deletionPreview": [{ workspaceId: "ws_fixture", slug: "ada", kind: "personal", managed: true, others: 0 }],
  "workspaces:listMyWorkspaces": [],
  "texStyle:myTexStyle": { picks: [{ id: "friendly", label: "Friendly" }] },
  "telemetry:myTelemetryPreferences": { crashReports: true, screenCounts: true, recordings: true, updatedAt: NOW },
  "transcriptionConsent:myTranscriptionConsent": { allowed: true, answeredVersion: 1, currentVersion: 1, dictation: { allowed: true, currentVersion: 1 } },
  "meetingPreferences:myMeetingPreferences": { calendarsOff: [], askBeforeMs: 60_000, updatedAt: NOW },
  "workspaceDomains:listWorkspaceDomains": { domains: [], offer: [{ domain: "work.example", email: "ada@work.example", status: "ok" }] },
  "oldCopies:summary": null,
  "googleClientsAccess:myGoogleAiAccess": [],
  "files:latestVaultImportJob": null,
  "feedback:feedbackAvailable": true,
  "connectionSettings:myApps": [
    { app: "slack", name: "Slack", about: "", state: "connected", account: "Acme", connectionId: "c1" },
    { app: "linear", name: "Linear", about: "", state: "not_connected" },
    { app: "notion", name: "Notion", about: "", state: "not_connected" },
  ],
};

const answerTo = (ref: FunctionReference<"query">) => ANSWERS[getFunctionName(ref).replace(/^functions\//, "")];

const CLIENT = {
  watchQuery: (ref: FunctionReference<"query">) => ({
    onUpdate: () => () => {},
    localQueryResult: () => answerTo(ref),
    localQueryLogs: () => undefined,
    journal: () => undefined,
  }),
  query: async (ref: FunctionReference<"query">) => answerTo(ref),
  action: async () => null,
  mutation: async () => null,
  setAuth: (_token: unknown, onChange: (signedIn: boolean) => void) => onChange(true),
  clearAuth: () => {},
} as unknown as ConvexReactClient;

const MACS = [
  { grantId: "m1", name: "Context on Studio-Mac", approvedAt: NOW - 3 * DAY, tier: "private" },
  { grantId: "m2", name: "Context on Old-Laptop", approvedAt: NOW - 90 * DAY, tier: "team", removal: "failing" },
  { grantId: "m3", name: "Context on Travel-Mac", approvedAt: NOW - 30 * DAY, tier: "team", removal: "removing" },
];
const isMacs = (ref: FunctionReference<"query">) => getFunctionName(ref) === "functions/authorizations:listMyMachines";
const REMOVALS_CLIENT = {
  ...CLIENT,
  watchQuery: (ref: FunctionReference<"query">) => {
    const watch = (CLIENT as unknown as { watchQuery: (asked: typeof ref) => object }).watchQuery(ref);
    return isMacs(ref) ? { ...watch, localQueryResult: () => MACS } : watch;
  },
  mutation: refuse,
} as unknown as ConvexReactClient;

const SIGNED_IN = { isLoading: false, isAuthenticated: true, fetchAccessToken: async () => null };
const useSignedIn = () => SIGNED_IN;

function Signed({ client, children }: { client: ConvexReactClient; children: ReactNode }) {
  return (
    <ConvexProviderWithAuth client={client} useAuth={useSignedIn}>
      {children}
    </ConvexProviderWithAuth>
  );
}
