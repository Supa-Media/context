/**
 * @jest-environment jsdom
 */

/**
 * `notes.editor-ux-web` turns the note editor's new controls on in the web
 * build and nowhere else (SUPA-341, `useNoteUx.ts`): the web goes first, while
 * nobody has tried a press and a hold on a real iPhone.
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
    setNoteUx: (on: boolean) => mockTold.push(on),
  };
  return {
    LiveEditor: () => {
      useExtras(bridge as never, null, false, undefined, false, "Note");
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
import { NOTE_UX_FLAG, noteUxOn, setNoteUx } from "../features/console/files/noteUx";
import { useLinkedNote, type LinkedNote } from "../features/console/files/useLinkedNote";
import { NOTE_UX_WEB_FLAG } from "../features/console/files/useNoteUx";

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

describe("the web-only flag", () => {
  test("turns the new controls on in the web build", () => {
    expect(openNote("web", [NOTE_UX_WEB_FLAG])).toEqual(ALL_ON);
  });

  test("leaves the iPhone app's editor and its links off", () => {
    expect(openNote("ios", [NOTE_UX_WEB_FLAG])).toEqual(ALL_OFF);
  });
});

test("the first flag still turns them on in both", () => {
  expect(openNote("web", [NOTE_UX_FLAG])).toEqual(ALL_ON);
  unmount?.();
  expect(openNote("ios", [NOTE_UX_FLAG])).toEqual(ALL_ON);
});

test("with neither flag they are off in both", () => {
  expect(openNote("web", [])).toEqual(ALL_OFF);
  unmount?.();
  expect(openNote("ios", [])).toEqual(ALL_OFF);
});

test("with the defaults in code, the web has them and the iPhone app does not", () => {
  const byDefault = Object.keys(FLAGS).filter((id) => FLAGS[id]?.defaultOn === true || FLAGS[id]?.staff === true);
  expect(FLAGS[NOTE_UX_FLAG]).toBeDefined();
  expect(byDefault).toContain(NOTE_UX_WEB_FLAG);
  expect(byDefault).not.toContain(NOTE_UX_FLAG);
  expect(openNote("web", byDefault)).toEqual(ALL_ON);
  unmount?.();
  expect(openNote("ios", byDefault)).toEqual(ALL_OFF);
});
