import { useEffect, useMemo, useReducer, useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { View } from "react-native";
import { ConsoleFrame } from "../console/ConsoleFrame";
import { useE2EFixtureConsoleData } from "../console/e2eFixtureData";
import { setTexWriting } from "../console/files/comments/tex/texWriting";
import { editorReducer } from "../console/files/editor";
import { useStaticFileBrowser } from "../console/files/useDemoFileBrowser";
import type { ConsoleRouter } from "../console/layout/types";
import { routeForPath } from "../console/nav";
import { BrowsePane } from "../console/panes/BrowsePane";
import type { Presence } from "../console/presence/presenceContract";
import type { ConsoleData } from "../console/types";
import { notePageTree, type NotePageState } from "./notePageNotes";

const STATES: readonly NotePageState[] = ["note", "fresh", "long", "view", "offline", "tex", "untitled", "starter"];
const NO_PARAMS = { openSettingsSection: null, checkoutReturn: null, connectAgent: null };
const WORKSPACE = "lumio";

/** A live room with nobody else in it, so the bar shows this person's own face as the product does. */
const ALONE: Presence = {
  members: [],
  phase: "live",
  summary: "",
  report: () => {},
  shared: null,
  settled: true,
  canWrite: true,
  announceSaved: () => {},
  drawing: { share: () => {}, point: () => {}, compact: () => {} },
};

/**
 * The note page in the whole console, in each state the approved mock draws (`?screen=note-page&state=…`): an everyday
 * note, a new one, a long one, one this person may only read, one written offline, one Tex is writing in, and a new person's "Start here". For the
 * design review, which compares it with the mock, and for `e2e/webkit/notePage.spec.ts`.
 *
 * The real `ConsoleFrame` and `BrowsePane` over fixed notes: typing, ticking and the details line work, and nothing is
 * kept.
 */
export function NotePageFixture() {
  const router = useRouter();
  const params = useLocalSearchParams<{ state?: string }>();
  const state = STATES.find((each) => each === params.state) ?? "note";
  const tree = useMemo(() => notePageTree(state), [state]);
  const demo = useE2EFixtureConsoleData();
  const browser = useStaticFileBrowser(tree, WORKSPACE);
  const [draft, edit] = useDraft(browser.editor);
  const readOnly = state === "view";

  useEffect(() => {
    if (state !== "tex") return;
    setTexWriting(true);
    return () => setTexWriting(false);
  }, [state]);

  const data: ConsoleData = {
    ...demo,
    // The whole window, right rail included; nothing behind it answers here.
    demo: false,
    activity: undefined,
    selectedContextId: WORKSPACE,
    contexts: [{ id: WORKSPACE, slug: WORKSPACE, displayName: "Lumio", role: readOnly ? "member" : "owner", kind: state === "starter" ? "personal" : "shared", status: "ok" }],
    viewer: { ...demo.viewer!, name: readOnly ? "Billie Tran" : "Alpha Morgan" },
    members: {
      ...demo.members,
      members: [
        { userId: "alpha", role: "owner", name: "Alpha Morgan", joinedAt: 0, isMe: !readOnly, isOwner: true },
        { userId: "billie", role: "member", name: "Billie Tran", joinedAt: 0, isMe: readOnly },
      ],
    },
    files: {
      ...browser,
      editor: draft,
      setDraft: edit,
      canEdit: !readOnly,
      canShare: !readOnly,
      canSetVisibility: !readOnly,
      sync:
        state === "offline"
          ? { reachability: "offline", counts: { pending: 0, conflicted: 0, rejected: 0 }, durable: true, ready: true }
          : undefined,
    },
  };

  const fixtureRouter = useMemo<ConsoleRouter>(
    () => ({ ...router, push: () => {}, replace: () => {}, setParams: () => {} }),
    [router],
  );
  return (
    <View style={{ flex: 1 }}>
      <ConsoleFrame data={data} route={routeForPath(`/console/${WORKSPACE}`, { cleanUrls: true })} router={fixtureRouter} params={NO_PARAMS}>
        <BrowsePane data={data} presence={ALONE} />
      </ConsoleFrame>
    </View>
  );
}

/** The static browser never edits; this keeps the words typed over the note it has open. */
function useDraft(opened: ConsoleData["files"]["editor"]): [ConsoleData["files"]["editor"], (text: string) => void] {
  const [draft, dispatch] = useReducer(
    (now: { from: typeof opened; editor: typeof opened }, action: { opened: typeof opened } | { text: string }) =>
      "opened" in action
        ? { from: action.opened, editor: action.opened }
        : { ...now, editor: editorReducer(now.editor, { type: "edited", text: action.text }) },
    { from: opened, editor: opened },
  );
  useEffect(() => dispatch({ opened }), [opened]);
  const [edit] = useState(() => (text: string) => dispatch({ text }));
  return [draft.from === opened ? draft.editor : opened, edit];
}
