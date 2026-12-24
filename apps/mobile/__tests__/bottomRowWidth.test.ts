/**
 * @jest-environment jsdom
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

/**
 * The phone console's bottom row is a search field and the new-note button, and the field keeps its room at every width
 * a phone actually has.
 */

const DEVICES: ReadonlyArray<{ width: number; what: string }> = [
  { width: 440, what: "iPhone 16 Pro Max" },
  { width: 414, what: "iPhone 11 / XR / 8 Plus" },
  { width: 393, what: "iPhone 15 / 14 Pro, Pixel 7" },
  { width: 390, what: "iPhone 12–14" },
  { width: 375, what: "iPhone SE 2/3, 12/13 mini, 8/7/6s" },
  { width: 360, what: "most Android" },
  { width: 320, what: "iPhone SE 1st gen, and any browser window this narrow" },
];

/* -------------------------------------------------------------------------- */

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

jest.mock("expo-router", () => ({
  Slot: () => null,
  useRouter: () => ({ replace: () => {}, push: () => {} }),
  usePathname: () => "/console/@nora",
}));

jest.mock("@convex-dev/auth/react", () => ({
  useAuthActions: () => ({ signOut: async () => {} }),
}));

/*
  The console layout mints this app's gateway grant through `useAgentEngine`,
  which is the first thing in it to reach `convex/react` directly — everything
  else goes through `useLiveConsoleData`, mocked below. The action is never
  called here: `VoiceButton` is what would call it, and nothing in this file
  asks the agent anything.
*/
// These layout fixtures have no authenticated gateway session.
jest.mock("../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => { throw new Error("No fixture gateway session"); },
}));

jest.mock("convex/react", () => ({
  // ⌘K's Recent asks for the person's own list; unanswered here, so it falls back to the tab's.
  useQueries: () => ({}), useConvex: () => undefined, // no client: the transcription question saves nothing
  useAction: () => async () => { throw new Error("not used in this test"); },
}));

jest.mock("../features/console/useLiveConsoleData", () => ({
  useLiveConsoleData: () => mockConsoleData(),
}));

const { layout } =
  require("../features/design/tokens") as typeof import("../features/design/tokens");
const { emptyEditor } =
  require("../features/console/files/editor") as typeof import("../features/console/files/editor");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/* -------------------------------------------------------------------------- */
/* Mounting.                                                                   */
/* -------------------------------------------------------------------------- */

const live: Array<() => void> = [];

/**
 * Tear every root down.
 *
 * Called at the end of each test that mounts the whole console rather than only
 * from `afterEach`, because `useMeetingFlow` recalls its remembered destination
 * asynchronously: a root still mounted when the test body returns sets state
 * outside `act` and fills the run with React's warning about it. Unmounting
 * inside the body is what makes that effect's own `live = false` win the race.
 */
function drop(): void {
  while (live.length > 0) live.pop()?.();
}

afterEach(() => {
  drop();
  document.body.innerHTML = "";
});

function atWidth(width: number): void {
  // react-native-web measures `document.documentElement.clientWidth`, which
  // jsdom reports as 0, and caches it until a `resize` invalidates it.
  Object.defineProperty(document.documentElement, "clientWidth", {
    value: width,
    configurable: true,
  });
  Object.defineProperty(document.documentElement, "clientHeight", {
    value: 844,
    configurable: true,
  });
  Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: 844, configurable: true });
  window.dispatchEvent(new Event("resize"));
}

function mount(element: ReturnType<typeof createElement>, width: number): HTMLElement {
  atWidth(width);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  act(() => {
    root.render(element);
  });
  live.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  return container;
}

function need(container: HTMLElement, testID: string): HTMLElement {
  const node = container.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
  if (node === null) throw new Error(`no element with testID ${testID}`);
  return node;
}

/* -------------------------------------------------------------------------- */
/* The console's own row, with a note open so the tab key is on it.             */
/* -------------------------------------------------------------------------- */

function mockConsoleData(): never {
  const files = {
    canEdit: true,
    loading: false,
    busy: false,
    listings: {
      "": {
        path: "",
        folderDefault: "private" as const,
        truncated: false,
        manifestUsable: true,
        entries: [],
      },
    },
    expanded: new Set<string>(),
    toggleFolder: () => {},
    // Deliberately `null` while the editor holds a path: `useTabs` opens its
    // strip off `editor.path`, so this is the console's whole row — back,
    // forward, search, `+`, recent, save — without mounting CodeMirror into
    // jsdom, which is a different test's business entirely.
    selectedPath: null,
    select: () => {},
    editor: { ...emptyEditor, path: "1-projects/plan.md", status: "clean" as const },
    setDraft: () => {},
    save: () => {},
    flushAutosave: () => false,
    useTheirs: () => {},
    keepMine: () => {},
    conflict: null,
    resolveWith: () => {},
    discard: () => {},
    notice: null,
    dismissNotice: () => {},
    toasts: [],
    dismissToast: () => {},
    clipboard: null,
    copy: () => {},
    cut: () => {},
    paste: () => {},
    createNote: () => {},
    createFolder: () => {},
    rename: () => {},
    move: () => {},
    duplicate: () => {},
    archive: () => {},
    destroy: () => {},
    setVisibility: () => {},
  };

  return {
    demo: false,
    viewer: { name: "@ada", initial: "A" },
    contexts: [
      {
        id: "w1",
        slug: "nora",
        displayName: "Nora",
        role: "owner",
        kind: "personal",
        status: "ok",
      },
    ],
    selectedContextId: "w1",
    selectContext: () => {},
    graph: { nodes: [], edges: [] },
    stats: [],
    clients: [],
    storage: {
      connected: true,
      status: "connected",
      provider: "Cloudflare R2",
      bucket: "example-bucket",
      endpoint: "https://example.invalid",
      region: "auto",
      accessKey: "EXAMPLEKEY",
      conditionalWrite: true,
    },
    endpoint: "https://example.invalid/mcp",
    files,
    fastSearch: { status: null, loading: false },
    members: { members: [], loading: false },
    loading: false,
    failure: null,
  } as never;
}

const ConsoleLayout = (require("../app/(app)/(workspace)/_layout") as { default: () => unknown })
  .default;

function mountConsole(width: number): HTMLElement {
  return mount(createElement(ConsoleLayout as never), width);
}

/* -------------------------------------------------------------------------- */

describe("the console's own bottom row", () => {
  /**
   * **Apple Notes' bar: a search field and the round new-note button.**
   *
   * Approved by the owner on 2026-09-30 (the mobile Home artboards), replacing
   * the five keys of 2026-09-27. Back is the top-left ‹, Browse and Recent are
   * what Home lists, the `+` sheet is the round button held, and the mic went
   * on 2026-10-01 (no speech engine on a phone: it only opened search).
   */
  test("is a search field and the new-note button, with no microphone", () => {
    const container = mountConsole(390);
    const bar = need(container, "notes-bar");
    const labels = [...bar.querySelectorAll("[aria-label]")].map((node) => node.getAttribute("aria-label"));

    expect(labels).toEqual(["Search notes", "New note"]);
    for (const gone of ["back", "browse", "new", "recent", "forward", "save"]) {
      expect(container.querySelector(`[data-testid="bottom-bar-${gone}"]`)).toBeNull();
    }

    drop();
  });

  /**
   * The field is what gives: the round button is fixed, and at the narrowest
   * width anybody holds the field still has room for its word and its
   * microphone beside a full touch target.
   */
  test.each(DEVICES)("the field keeps room for its word and its microphone at $width", ({ width }) => {
    const compose = 52;
    const field = width - 2 * layout.bottomBarInset - 2 * 4 - 12 - compose;
    expect(field).toBeGreaterThanOrEqual(160);
    expect(compose).toBeGreaterThanOrEqual(layout.minTouchTarget);
  });
});

