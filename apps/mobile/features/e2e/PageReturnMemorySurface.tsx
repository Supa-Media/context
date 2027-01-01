import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { MailApp } from "../console/agentMail/MailApp";
import { fakeMail } from "../console/agentMail/fake/api";
import { FAKE_THREADS, manyThreads } from "../console/agentMail/fake/mail";
import { fakePorts } from "../console/agentMail/fake/ports";
import { ConsoleNavProvider, type ConsoleNav } from "../console/ConsoleNavContext";
import { useE2EFixtureConsoleData } from "../console/e2eFixtureData";
import { fixtureVoicePage } from "../console/E2EFixtureScreen";
import { editorReducer } from "../console/files/editor";
import { useStaticFileBrowser } from "../console/files/useDemoFileBrowser";
import { MailRouteProvider, routeMail, type MailRoute } from "../console/mailPage/MailRouteContext";
import { MAIL_HOME, type MailAddress } from "../console/mailPage/mailAddress";
import { pageReturnFor } from "../console/pageReturnMemory";
import { BrowsePane } from "../console/panes/BrowsePane";
import { PhoneShell } from "../console/phoneShell/PhoneShell";
import { PhoneShellForced, usePhoneShellState } from "../console/phoneShell/usePhoneShellState";
import { listing, teamFile, type DemoContextTree } from "../console/placeholderData/treeHelpers";
import type { ConsoleRouter } from "../console/layout/types";
import type { ConsoleData } from "../console/types";
import { visibilityTierForRole } from "../console/visibility";
import { densityFor } from "../app/frame";
import { useFlagWhereConnected } from "../flags/useFlag";
import { VoiceHostProvider } from "../voice/VoiceHost";
import type { AddressPort } from "../console/agentMail/data/useMailAddress";
import { pointerType } from "../design/tokens";
import { useThemedStyles, type Colors } from "../design/theme";
import { FakeTex } from "./AgentMailFixture";
import { NO_GATEWAY } from "./phoneShellTex";
import { mailAddressFromHref } from "./pageReturnHarness";

/**
 * The notes/mail surface the SUPA-527 fixture harness mounts (fixture-only, synthetic).
 *
 * It renders the real page-return paths on made-up personas and synthetic notes: `BrowsePane` → `BrowseDocument` →
 * `NoteEditor` (`notePageReturn`, `useNoteScroll`, the web editor's `rememberEditorScroll`); the real `routeMail` with
 * its `pageReturn` handle (last Mail address); and `MailApp` with `useDrafts` and `useMailScrolls` over
 * `pageReturnFor` wired as `useLivePorts` wires it. Only the Convex flag answer (fixture stub), the mail API (the
 * existing `fakeMail`), the synthetic note tree and the session are fixture plumbing.
 */

export const FLAG = "app.page-return-memory";
export const WORKSPACE = "harbor-crew";
export const WORKSPACE_SLUG = "harbor-crew";
export const OTHER_WORKSPACE = "harbor-other";
export const READER = "@ada";
export const NOTE_PATH = "notes/return-note.md";

const SYNTHETIC_BODY =
  "# Synthetic return note\n\n" +
  "Made-up words for the SUPA-527 page-return fixture. Nothing here is anybody’s note.\n\n" +
  Array.from(
    { length: 110 },
    (_, i) =>
      `## Made-up section ${i + 1}\n\nLine ${i + 1} stands in for a paragraph of a note long enough to scroll on a phone and on a desktop. ` +
      `The page-return memory keeps this note’s scroll position while Mail is open and puts it back on return.\n`,
  ).join("\n");

const SYNTHETIC_TREE: DemoContextTree = {
  listings: {
    "": listing("", "team", [
      { kind: "folder", path: "notes", name: "notes", visibility: "team", inherited: "team", exception: false, readOnly: false },
    ]),
    notes: listing("notes", "team", [teamFile(NOTE_PATH, { updatedAt: Date.now() })]),
  },
  notes: { [NOTE_PATH]: SYNTHETIC_BODY },
  defaultSelection: NOTE_PATH,
  defaultExpanded: ["notes"],
  readOnlyReason: "",
};

/** The static synthetic tree never edits; this keeps the words typed over the note it has open, as `useHarbor` does. */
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

function useSyntheticHarbor(): ConsoleData {
  const demo = useE2EFixtureConsoleData();
  const tree = useMemo(() => SYNTHETIC_TREE, []);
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
      { id: WORKSPACE, slug: WORKSPACE_SLUG, displayName: "Harbor crew", role: "owner", kind: "shared", status: "ok" },
      { id: OTHER_WORKSPACE, slug: OTHER_WORKSPACE, displayName: "Other synthetic notes", role: "owner", kind: "personal", status: "ok" },
    ],
    viewer: { ...demo.viewer, name: READER, initial: "A" },
    storage: { ...demo.storage, noteCount: 1 } as ConsoleData["storage"],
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

const syntheticMail = () => fakeMail({ threads: [...FAKE_THREADS, ...manyThreads(24)] });

const noop = () => {};

/** One mounted notes/mail surface, with the real page-return wiring for both pages. */
export function Surface() {
  const styles = useThemedStyles(makeStyles);
  const { width } = useWindowDimensions();
  const phone = densityFor(width) === "compact";
  const data = useSyntheticHarbor();
  const current = data.contexts.find((each) => each.id === data.selectedContextId) ?? null;

  // The same gate and handle `useLivePorts` and `useConsoleMailRoute` build for Mail.
  const keepPages = useFlagWhereConnected(FLAG);
  const tier = visibilityTierForRole(current?.role);
  const pageReturn = useMemo(
    () => (keepPages && tier !== "unknown" ? pageReturnFor(WORKSPACE, tier, READER) : null),
    [keepPages, tier],
  );

  const [address, setAddress] = useState<MailAddress | null>(null);
  const mailOpen = address !== null;
  const router = useMemo(
    () =>
      ({
        push: (href: string) => setAddress(mailAddressFromHref(href)),
        replace: (href: string) => setAddress(mailAddressFromHref(href)),
        setParams: noop,
        back: noop,
        forward: noop,
        canGoBack: () => false,
        canGoForward: () => false,
      }) as unknown as ConsoleRouter,
    [],
  );
  const route: MailRoute = useMemo(
    () =>
      routeMail(router, mailOpen, WORKSPACE, WORKSPACE_SLUG, {
        me: READER,
        address: address ?? MAIL_HOME,
        behind: null,
        cleanUrls: true,
        pageReturn,
      }),
    [router, mailOpen, address, pageReturn],
  );
  // A stable AddressPort reading the latest route, so the mail ports keep their identity across address changes.
  const live = useRef<{ current: MailAddress; go?: MailRoute["go"] }>({ current: address ?? MAIL_HOME });
  live.current = { current: address ?? MAIL_HOME, ...(route.go === undefined ? {} : { go: route.go }) };
  const addressPort = useMemo<AddressPort>(
    () => ({
      get current() {
        return live.current.current;
      },
      go: (to, how) => live.current.go?.(to, how),
    }),
    [],
  );
  const mail = useMemo(() => syntheticMail(), []);
  const ports = useMemo(
    () => fakePorts(mail, { Tex: FakeTex, pageReturn, address: addressPort }),
    [mail, pageReturn, addressPort],
  );

  const nav = useMemo<ConsoleNav>(
    () => ({
      follow: (path) => {
        data.files.select(path);
      },
      followed: null,
      back: noop,
      forward: noop,
      canBack: false,
      canForward: false,
    }),
    [data.files],
  );
  const voiceHost = useMemo(
    () => ({ page: fixtureVoicePage(data.files, current), onRecordMeeting: noop }),
    [data.files, current],
  );

  const liveNotes = () => {
    if (mailOpen) route.closeMail();
  };
  const openMail = () => {
    if (!mailOpen) route.openMail();
  };

  // Keep the real phone shell around the compact surface: Mail's phone list and the note's phone scroller are its.
  const shell = usePhoneShellState({ phone, signedIn: true, page: mailOpen ? "other" : "note" });
  const stage = (
    <View style={styles.stage} testID="page-return-stage">
      {mailOpen ? (
        <MailApp ports={ports} onBack={() => route.closeMail()} />
      ) : (
        <VoiceHostProvider value={voiceHost}>
          <ConsoleNavProvider value={nav}>
            <BrowsePane data={data} onOpenSettings={noop} />
          </ConsoleNavProvider>
        </VoiceHostProvider>
      )}
    </View>
  );
  const shelled = phone ? (
    <PhoneShellForced.Provider value>
      <PhoneShell
        shell={shell}
        data={data}
        page={mailOpen ? "other" : "note"}
        work={{ at: null, projects: null, org: null }}
        goHome={liveNotes}
        mail={route}
        files={{ onSearch: noop, switcherProps: { data, label: "Harbor crew", onOpenContext: noop } }}
        tools={{ tex: { workspaceId: "ada", endpoint: data.endpoint }, author: READER }}
        you={{ onWorkspace: noop, onSettings: noop }}
        makes={{ note: { onPress: noop } }}
        onNewWorkspace={noop}
      >
        {stage}
      </PhoneShell>
    </PhoneShellForced.Provider>
  ) : (
    stage
  );

  return (
    <MailRouteProvider value={route}>
      <View style={styles.root}>
        {shelled}
        <View style={styles.controls} pointerEvents="box-none" testID="page-return-controls">
          <Pressable testID="page-return-to-notes" accessibilityLabel="Switch to Notes" onPress={liveNotes} style={styles.key}>
            <Text style={styles.keyWords}>Notes</Text>
          </Pressable>
          <Pressable testID="page-return-to-mail" accessibilityLabel="Switch to Mail" onPress={openMail} style={styles.key}>
            <Text style={styles.keyWords}>Mail</Text>
          </Pressable>
        </View>
      </View>
    </MailRouteProvider>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    root: { flex: 1, minHeight: 0 },
    stage: { flex: 1, minHeight: 0 },
    controls: { position: "absolute", top: 8, right: 8, flexDirection: "row", gap: 6 },
    key: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6, backgroundColor: colors.primaryFill },
    keyWords: { color: colors.primaryLabel, fontSize: pointerType.label, fontWeight: "600" },
  });
