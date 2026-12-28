/**
 * @jest-environment jsdom
 */

/**
 * The web build has the note editor's new controls and the iPhone app does not
 * (SUPA-341, `useNoteUx.ts`), whatever was saved for the two flags that used to
 * decide it: nobody has tried a press and a hold on a real iPhone.
 *
 * The real `NoteEditor` and the real host half of the iPhone's bridge
 * (`useExtras`), with only the editor's drawing stubbed: what the web view is
 * told is what decides whether its editor has the controls.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";

let mockFlags: string[] = [];
jest.mock("convex/react", () => {
  const client = { watchQuery: () => ({ localQueryResult: () => mockFlags, onUpdate: () => () => {} }) };
  return {
    useConvex: () => client,
    useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
    useQuery: () => undefined,
    useQueries: () => ({}),
    useAction: () => async () => ({}),
    useMutation: () => async () => ({}),
  };
});

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

/** Each answer the host half of the bridge gave the web view. */
const mockTold: boolean[] = [];
jest.mock("../features/console/files/LiveEditor", () => {
  const { useExtras } = jest.requireActual<typeof import("../features/console/files/webview/host/useExtras")>(
    "../features/console/files/webview/host/useExtras",
  );
  const bridge = {
    setCommenter: () => {},
    setBots: () => {},
    setLists: () => {},
    listsChanged: () => {},
    setNoteName: () => {},
    setMeetingLength: () => {},
    setNoteUx: (on: boolean) => mockTold.push(on),
  };
  return {
    LiveEditor: () => {
      useExtras(bridge as never, null, false, undefined, false, "Note", null);
      return null;
    },
  };
});

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { Platform } from "react-native";
import { FLAGS } from "@context/shared/src/flags.cjs";
import { AppFrame } from "../features/app/AppFrame";
import { NoteEditor } from "../features/console/files/NoteEditor";
import { emptyEditor } from "../features/console/files/editor";
import { noteUxOn, setNoteUx } from "../features/console/files/noteUx";
import { useLinkedNote, type LinkedNote } from "../features/console/files/useLinkedNote";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const os = Platform.OS;
let unmount: (() => void) | null = null;
afterEach(() => {
  unmount?.();
  unmount = null;
  (Platform as { OS: string }).OS = os;
  setNoteUx(false);
  mockTold.length = 0;
});

/** A note open on `platform` for a person with `flags`: what each part that has the new controls was told. */
function openNote(platform: "web" | "ios", flags: string[]) {
  (Platform as { OS: string }).OS = platform;
  mockFlags = flags;
  let linked: LinkedNote | undefined;
  const files = { readNotePaths: async () => null, createLinkedNote: async () => null } as never;
  function Note() {
    linked = useLinkedNote({ files, from: "a.md", allowed: true });
    return createElement(NoteEditor, {
      state: { ...emptyEditor, status: "clean", path: "a.md", baseline: "hi", draft: "hi" },
      canEdit: true,
      onChange: () => {},
      onSave: () => {},
      onDiscard: () => {},
      onUseTheirs: () => {},
      onKeepMine: () => {},
    });
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(createElement(AppFrame, { status: null, onSearch: () => {}, children: createElement(Note) })));
  unmount = () => {
    act(() => root.unmount());
    container.remove();
  };
  expect(mockTold.length).toBeGreaterThan(0);
  return { highlight: noteUxOn(), webView: mockTold.at(-1), links: linked?.press !== undefined, create: linked?.create !== undefined };
}

const ALL_ON = { highlight: true, webView: true, links: true, create: true };
const ALL_OFF = { highlight: false, webView: false, links: false, create: false };

/** What a person's flags could still say, from settings saved before the two ids were deleted. */
const SAVED: [string, string[]][] = [
  ["none, or both set to off", []],
  ["notes.editor-ux-web on", ["notes.editor-ux-web"]],
  ["notes.editor-ux on", ["notes.editor-ux"]],
  ["both on", ["notes.editor-ux", "notes.editor-ux-web"]],
];

describe.each(SAVED)("saved setting: %s", (_name, flags) => {
  test("the web has the new controls", () => {
    expect(openNote("web", flags)).toEqual(ALL_ON);
  });

  test("the iPhone app's editor and its links stay off", () => {
    expect(openNote("ios", flags)).toEqual(ALL_OFF);
  });
});

test("neither id is a flag any more", () => {
  expect(Object.keys(FLAGS).filter((id) => id.startsWith("notes.editor-ux"))).toEqual([]);
});
