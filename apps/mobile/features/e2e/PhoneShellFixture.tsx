import { useEffect, useMemo, useReducer, useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ConvexProvider, type ConvexReactClient } from "convex/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MailApp } from "../console/agentMail/MailApp";
import { fakeMail } from "../console/agentMail/fake/api";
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
import { NO_GATEWAY, standInForTex } from "./phoneShellTex";

/**
 * The phone shell with made-up notes, mail and Tex (`?screen=phone-shell`), for comparing with the two mocks approved on
 * 2026-12-24. `at=mail` is its Mail tab over the made-up mail; anything else is the real `ConsoleFrame` on Notes, or on
 * the note `note` names. `talk=now` has a talk with Tex going on.
 */
const WORKSPACE = "harbor-crew";

const client = {
  watchQuery: (query: FunctionReference<"query">) => ({
    onUpdate: () => () => {},
    localQueryResult: () => harborPlaces()[getFunctionName(query).split(":").at(-1)!],
  }),
  action: async (action: FunctionReference<"action">) =>
    getFunctionName(action).endsWith(":mintConsoleGrant") ? { accessToken: "made-up", expiresAt: Date.now() + 3_600_000, scopes: [] } : { results: [], sources: [] },
  query: async () => null,
  mutation: async () => null,
} as unknown as ConvexReactClient;

export function PhoneShellFixture() {
  const { at, talk } = useLocalSearchParams<{ at?: string; talk?: string }>();
  useState(() => standInForTex(talk === "now"));
  return (
    <ConvexProvider client={client}>
      <ConsoleGrantSessionContext.Provider value="made-up">
        <PhoneShellForced.Provider value>{at === "mail" || at === "sections" || at === "nobody" || at === "nobody-member" ? <InMail at={at} /> : <InNotes />}</PhoneShellForced.Provider>
      </ConsoleGrantSessionContext.Provider>
    </ConvexProvider>
  );
}

function useHarbor(note: string | null): ConsoleData {
  const demo = useE2EFixtureConsoleData();
  const tree = useMemo(() => harborTree(note), [note]);
  const browser = useStaticFileBrowser(tree, WORKSPACE);
  const [draft, edit] = useDraft(browser.editor);
  return {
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
  };
}

function InNotes() {
  const router = useRouter();
  const { note } = useLocalSearchParams<{ note?: string }>();
  const data = useHarbor(note ?? null);
  // Settings is a parameter of the address; the rest of what would leave this screen goes nowhere.
  const [settings, setSettings] = useState<string | undefined>(undefined);
  const still = useMemo<ConsoleRouter>(
    () => ({ ...router, push: () => {}, replace: () => {}, setParams: (next: Record<string, unknown>) => "settings" in next && setSettings(next.settings as string | undefined) }) as ConsoleRouter,
    [router],
  );
  const params = { openSettingsSection: settings === undefined ? null : settingsFromQuery(settings), openSettingsHome: settings === "home", checkoutReturn: null, connectAgent: null };
  return (
    <ConsoleFrame data={data} route={routeForPath(`/console/${WORKSPACE}`, { cleanUrls: true })} router={still} params={params}>
      <BrowsePane data={data} />
    </ConsoleFrame>
  );
}

/** `sections` has a chat pinned and two sections, `nobody` is somebody new with no mail, and `nobody-member` one who may not add a bot or invite. */
function InMail({ at }: { at: string }) {
  const data = useHarbor(null);
  const shell = usePhoneShellState({ phone: true, signedIn: true, page: "mail" });
  const [open, setOpen] = useState(true);
  const mail: MailRoute = { open, workspaceId: WORKSPACE, slug: WORKSPACE, me: "@ada", openMail: () => setOpen(true), openThread: () => {}, closeMail: () => setOpen(false), toggle: () => {} };
  const ports = useMemo(() => {
    learnFakeBots(fakeBots());
    if (at === "sections") return fakePorts(peopleMail(1, FILED), { Tex: FakeTex });
    if (at === "mail") return fakePorts(fakeMail(), { Tex: FakeTex });
    return fakePorts(fakeMail({ threads: [], directs: [], bosses: [], peers: [], closed: [] }), { Tex: FakeTex, ...(at === "nobody" ? { addBot: () => {}, invite: () => {} } : {}) });
  }, [at]);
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
    >
      <MailApp ports={ports} onBack={none} />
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
