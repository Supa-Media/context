/**
 * @jest-environment jsdom
 */

import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Sign-out, at the press that performs it.
 *
 * `offlineStore.test.ts` already proves `forgetEverything` empties a store, and
 * `offlineSync.test.ts` already pins the words `signOutWarning` returns. Both
 * were green while **nothing in the app called either function**, which is the
 * exact shape `fileErrorCallSites.test.ts` was written about: a well-tested
 * pure module beside an unheld call site manufactures the appearance of
 * coverage, and the screen never consults it.
 *
 * So this file presses the real button in the real layout, and asserts on the
 * real `localStorage` — no store stub, for the reason `offlineStore.test.ts`
 * gives for the same choice: a test that faked the browser's storage would be
 * testing the fake.
 *
 * Two things are being held, and they are different failures:
 *
 *  - **What is left on the device.** A cached note body is the customer's
 *    private content, keyed by workspace and by nothing about *who* read it.
 *    Left behind, the next person to sign in on that machine who is a `team`
 *    member of the same context reads notes their grant never covered — and a
 *    surviving outbox drains the previous person's typing into the bucket
 *    under the new person's session.
 *  - **What the person is told before it goes.** Sign-out discards the queue
 *    deliberately (see `forgetEverything`), so it is the last moment anybody
 *    can be warned that edits which never reached the bucket are about to stop
 *    existing.
 *
 * The ordering assertion is the load-bearing half of the first: the snapshot is
 * taken *inside* the mocked `signOut`, so a clear that merely started is not
 * enough to pass.
 */

const mockInsets = { top: 0, bottom: 0, left: 0, right: 0 };

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => mockInsets,
}));

const mockReplaced: string[] = [];

jest.mock("expo-router", () => ({
  Slot: () => null,
  useRouter: () => ({
    replace: (href: string) => {
      mockReplaced.push(href);
    },
    push: () => {},
  }),
  usePathname: () => "/console/@nora",
}));

/**
 * The auth client, standing in for the end of the session.
 *
 * `signOut` records what this feature still owns *at the moment it is called*,
 * which is what makes "clears on sign-out" a statement about ordering rather
 * than about eventual consistency. A clear that lands after the session has
 * gone is a clear that raced the next person's sign-in.
 */
let signOutCalls = 0;
let ownedAtSignOut: string[] | null = null;

jest.mock("@convex-dev/auth/react", () => ({
  useAuthActions: () => ({
    signOut: async () => {
      signOutCalls += 1;
      ownedAtSignOut = mockOwnedNow();
    },
  }),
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
  useAction: () => async () => {
    throw new Error("not used in this test");
  },
}));
// The app's note read (`useReadNote`) goes to the gateway: here it is answered by this test's own `useAction`, under the
// name `files.readNote`.
jest.mock("../features/console/files/useReadNote", () => ({
  useReadNote: () =>
    (jest.requireMock("convex/react") as { useAction: (ref: unknown) => unknown }).useAction(
      (require("@context/convex/_generated/api") as { api: { functions: { files: { readNote: unknown } } } }).api.functions.files.readNote,
    ),
}));

jest.mock("../features/console/useLiveConsoleData", () => ({
  useLiveConsoleData: () => mockConsoleData(),
}));

const { emptyEditor } =
  require("../features/console/files/editor") as typeof import("../features/console/files/editor");
const keys = require("../features/offline/keys") as typeof import("../features/offline/keys");
const cache = require("../features/offline/cache") as typeof import("../features/offline/cache");
const { emptyOutbox, enqueue } =
  require("../features/offline/outbox") as typeof import("../features/offline/outbox");
const { memorySpool, setAudioSpool } =
  require("../features/recordings/spool") as typeof import("../features/recordings/spool");

type OutboxCounts = import("../features/offline/outbox").OutboxCounts;
type OpenNote = import("../features/console/files/types").OpenNote;

const NO_WRITES: OutboxCounts = { pending: 0, conflicted: 0, rejected: 0 };

let counts: OutboxCounts = NO_WRITES;
/** Whether the live hook has read the persisted queue back yet. */
let queueReady = true;

function mockConsoleData(): never {
  const files = {
    canEdit: true,
    loading: false,
    busy: false,
    listings: {},
    expanded: new Set<string>(),
    toggleFolder: () => {},
    selectedPath: null,
    select: () => {},
    editor: emptyEditor,
    setDraft: () => {},
    save: () => {},
    useTheirs: () => {},
    keepMine: () => {},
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
    sync: { reachability: "online", counts, ready: queueReady, durable: true },
  };

  return {
    demo: false,
    viewer: { name: "@fixture-person-1", initial: "A" },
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
    storage: null,
    endpoint: "https://example.invalid/mcp",
    files,
    // Required on `ConsoleData`, and read by the status strip and the phone's
    // tree footer for how much of this context is indexed. `status: null` is
    // "not answered yet", so neither draws a figure — `indexProgressSurfaces`
    // is where that is the subject rather than a fixture detail.
    fastSearch: { status: null, loading: false },
    members: { members: [], loading: false },
    loading: false,
    failure: null,
  } as never;
}

const ConsoleLayout = (
  require("../app/(app)/(workspace)/_layout") as { default: () => unknown }
).default;

/* -------------------------------------------------------------------------- */

function allKeys(): string[] {
  const found: string[] = [];
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index);
    if (key !== null) found.push(key);
  }
  return found;
}

/**
 * Only the keys this feature owns — the set `forgetEverything` answers for.
 *
 * `mock`-prefixed because the `signOut` factory above calls it, and jest
 * refuses any other out-of-scope name inside a `jest.mock` factory. `ownedNow`
 * is the name the assertions read with.
 */
function mockOwnedNow(): string[] {
  return keys.ownedKeys(allKeys());
}

const ownedNow = mockOwnedNow;

function note(path: string, text: string): OpenNote {
  return {
    path,
    text,
    etag: "e1",
    visibility: "private",
    inherited: "private",
    exception: false,
    readOnly: false,
  };
}

/**
 * A device holding what a signed-in session leaves behind.
 *
 * `cached` is the half that is nobody's typing — a note body read at
 * **private** tier by its owner, and a folder listing. `typed` is the half that
 * is: a draft, and a queue in a context that is *not* the one on screen. They
 * are seeded separately because they are two different questions — what has to
 * be deleted, and what has to be mentioned before it is.
 */
async function seedDevice(what: { cached?: boolean; typed?: boolean } = {}) {
  const store =
    require("../features/offline/store.web") as typeof import("../features/offline/store.web");
  const opened = store.openStore();

  if (what.cached !== false) {
    // The text of notes on the disk, as with `app.browser-copy` on; what a tab holds in memory is `filedByAccount.test.ts`.
    store.gatherCopies(true);
    await cache.putNote(opened, "private", "w1", note("1-projects/pay.md", "salary numbers"), 1);
    await cache.putListing(
      opened, "private",
      "w1",
      { path: "", folderDefault: "private", entries: [], truncated: false, manifestUsable: true },
      1,
    );
  }

  if (what.typed === true) {
    await cache.putDraft(opened, "w1", {
      path: "1-projects/pay.md",
      text: "half typed",
      baseEtag: "e1",
      savedAt: 1,
    });
    await cache.putOutbox(
      opened,
      enqueue(emptyOutbox("w2"), {
        path: "2-areas/other.md",
        text: "queued in a context that is not on screen",
        baseEtag: null,
        now: 1,
      }),
    );
  }

  /*
    The agent-setup guide's record. It is not a note body, and it lives in its
    own namespace rather than `forgetEverything`'s — but `written` is a list of
    NOTE PATHS, which is the same "the name of one of somebody's notes"
    argument `forgetPlace` and `forgetAllMeetings` are both here for.
  */
  window.localStorage.setItem(
    "context.lc.agent-setup.v1.w1.claude",
    JSON.stringify({
      step: 4,
      topics: ["work"],
      copiedAt: 1,
      written: [{ path: "1-projects/pay.md", at: 2 }],
      finished: true,
    }),
  );

  window.localStorage.setItem("some.other.feature key", "not ours");
}

function mountConsole(width = 1440) {
  Object.defineProperty(document.documentElement, "clientWidth", {
    value: width,
    configurable: true,
  });
  Object.defineProperty(document.documentElement, "clientHeight", {
    value: 900,
    configurable: true,
  });
  window.dispatchEvent(new Event("resize"));

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });

  act(() => {
    root.render(createElement(ConsoleLayout as never));
  });

  const press = async (node: HTMLElement | null) => {
    if (node === null) throw new Error("nothing to press");
    await act(async () => {
      node.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      node.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    /*
      The handler is a chain of awaits over an asynchronous store, so a fixed
      number of microtask flushes is a guess that will be wrong the day one more
      `await` is added. A macrotask turn drains the whole queue, and the loop is
      there so a render scheduled by the last resolution gets its own turn.
    */
    for (let turn = 0; turn < 4; turn += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  };

  return {
    /*
      `document.body`, not the container: `Confirm` is a `Modal`, and
      react-native-web renders one through a portal outside the tree it was
      declared in. Asserting on the container's text would report every dialog
      in this app as absent — which is what the first draft of this file did.
    */
    text: () => document.body.textContent ?? "",
    find: (testId: string) =>
      document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`),
    byLabel: (label: string) =>
      document.body.querySelector<HTMLElement>(`[aria-label="${label}"]`),
    press,
    /*
      Sign out, two presses, and that is the product's own shape rather than a
      test detail.

      It used to be one: `rail-sign-out`, the power glyph at the foot of the
      rail's account block. The rail folded into `SwitcherMenu`
      (`docs/decisions/app-and-console.md`), so on a pointer layout signing out
      is a row in the menu under the workspace's name — open the menu, then
      choose. The phone's own route is unchanged and is `AccountBlock`'s
      `compact` disclosure, which was always two presses for the same reason:
      a press that ends a session with no question asked is a press people
      make by accident.
    */
    signOut: async () => {
      await press(document.body.querySelector<HTMLElement>('[data-testid="account-switcher"]'));
      await press(document.body.querySelector<HTMLElement>('[data-testid="switcher-sign-out"]'));
    },
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

beforeEach(() => {
  window.localStorage.clear();
  signOutCalls = 0;
  ownedAtSignOut = null;
  mockReplaced.length = 0;
  counts = NO_WRITES;
  queueReady = true;
  setAudioSpool(null);
});

/* -------------------------------------------------------------------------- */

describe("signing out takes the notes off the device", () => {
  test("nothing this feature owns survives the press", async () => {
    await seedDevice();
    expect(ownedNow().length).toBeGreaterThan(0);

    const app = mountConsole();
    await app.signOut();

    expect(signOutCalls).toBe(1);
    expect(ownedNow()).toEqual([]);
    app.unmount();
  });

  test("and it is gone before the session ends, not after", async () => {
    /*
      The half that matters on a shared machine. A clear that merely *started*
      before `signOut` leaves a window in which the next person's sign-in races
      the previous person's note bodies — and the drain effect in
      `useOfflineNotes` fires the moment a queue and a connection exist, with
      no idea whose session it is writing under.
    */
    await seedDevice();

    const app = mountConsole();
    await app.signOut();

    expect(ownedAtSignOut).toEqual([]);
    app.unmount();
  });

  test("including the setup guide's record, which is a list of note paths", async () => {
    /*
      `ownedKeys` does not reach it — the guide keys by workspace and agent in
      its own namespace — so this asserts on the raw key, exactly as the two
      clears before it had to.

      What it holds is `written`: the paths the agent wrote during somebody's
      setup. On a shared machine the next person to sign in is handed the names
      of notes they may never have been able to read, and the guide renders
      them from this record alone — `bringView` returns the list before any
      fresh activity is fetched.
    */
    await seedDevice();
    const key = "context.lc.agent-setup.v1.w1.claude";
    expect(window.localStorage.getItem(key)).not.toBeNull();

    const app = mountConsole();
    await app.signOut();

    expect(window.localStorage.getItem(key)).toBeNull();
    app.unmount();
  });

  test("another feature's keys on the same origin are not ours to delete", async () => {
    await seedDevice();

    const app = mountConsole();
    await app.signOut();

    expect(window.localStorage.getItem("some.other.feature key")).toBe("not ours");
    app.unmount();
  });

  test("a device with nothing on it signs out without a question", async () => {
    // The anti-vacuity witness for the block below: the dialog has to be
    // absent when there is nothing waiting, or "it asked first" proves nothing.
    await seedDevice({ cached: false });

    const app = mountConsole();
    await app.signOut();

    expect(signOutCalls).toBe(1);
    expect(app.text()).not.toContain("not reached your bucket");
    app.unmount();
  });
});

/* -------------------------------------------------------------------------- */

describe("signing out with work that never reached the bucket", () => {
  test("asks first, and does not end the session behind the question", async () => {
    counts = { pending: 2, conflicted: 0, rejected: 0 };
    await seedDevice();

    const app = mountConsole();
    await app.signOut();

    expect(signOutCalls).toBe(0);
    expect(app.text()).toContain("2 changes have not reached your bucket");
    // Nothing has been discarded while the question is open, either.
    expect(ownedNow().length).toBeGreaterThan(0);
    app.unmount();
  });

  test("cancelling leaves the session and the device exactly as they were", async () => {
    counts = { pending: 1, conflicted: 0, rejected: 0 };
    await seedDevice();
    const before = ownedNow().sort();

    const app = mountConsole();
    await app.signOut();
    await app.press(app.byLabel("Cancel"));

    expect(signOutCalls).toBe(0);
    expect(ownedNow().sort()).toEqual(before);
    app.unmount();
  });

  test("confirming signs out, and the queue goes with it", async () => {
    counts = { pending: 1, conflicted: 1, rejected: 0 };
    await seedDevice({ typed: true });

    const app = mountConsole();
    await app.signOut();
    await app.press(app.byLabel("Sign out and discard"));

    expect(signOutCalls).toBe(1);
    expect(ownedAtSignOut).toEqual([]);
    app.unmount();
  });

  test("the open context's own queue counts too, until the hook has read it", async () => {
    /*
      The console excludes the open context's persisted queue and takes the
      live one instead, because the live copy is newer. Before `useOfflineNotes`
      has hydrated, though, the live counts are an empty queue rather than this
      device's — so excluding at the same time is a warning about nothing,
      followed by a discard of the queue it did not mention.

      Sign-out during a cold load is not a corner: it is somebody who opened
      the console in order to leave. The seed puts the only queue there is in
      `w1`, the context on screen, and the live counts stay zero.
    */
    counts = NO_WRITES;
    queueReady = false;
    await seedDevice({ cached: false });
    const store =
      require("../features/offline/store.web") as typeof import("../features/offline/store.web");
    await cache.putOutbox(
      store.openStore(),
      enqueue(emptyOutbox("w1"), {
        path: "1-projects/pay.md",
        text: "queued in the context that is on screen",
        baseEtag: null,
        now: 1,
      }),
    );

    const app = mountConsole();
    await app.signOut();

    expect(signOutCalls).toBe(0);
    expect(app.text()).toContain("1 change has not reached your bucket");
    app.unmount();
  });

  test("and it is not double-counted once the hook has", async () => {
    // The other half, and the reason the exclusion exists at all: with the
    // hook ready its live counts are the answer for the open context, so
    // adding the persisted copy on top would report two of the same write.
    counts = { pending: 1, conflicted: 0, rejected: 0 };
    queueReady = true;
    await seedDevice({ cached: false });
    const store =
      require("../features/offline/store.web") as typeof import("../features/offline/store.web");
    await cache.putOutbox(
      store.openStore(),
      enqueue(emptyOutbox("w1"), {
        path: "1-projects/pay.md",
        text: "the same write, written down",
        baseEtag: null,
        now: 1,
      }),
    );

    const app = mountConsole();
    await app.signOut();

    expect(app.text()).toContain("1 change has not reached your bucket");
    app.unmount();
  });

  test("a queue in a context that is not on screen is still worth a sentence", async () => {
    /*
      `forgetEverything` takes every context's queue and every draft, not the
      open context's, so a warning built only from `files.sync.counts` would
      discard work it never mentioned — silently, and for exactly the context
      nobody has looked at this session. The seed puts a queue in `w2` and a
      draft in `w1`; the console's own queue is empty.
    */
    counts = NO_WRITES;
    await seedDevice({ typed: true });

    const app = mountConsole();
    await app.signOut();

    expect(signOutCalls).toBe(0);
    expect(app.text()).toContain("2 changes have not reached your bucket");
    app.unmount();
  });
});

/* -------------------------------------------------------------------------- */

describe("signing out with a meeting's audio still on the phone", () => {
  /*
    The spool keeps audio that has not reached the transcriber, and sign-out
    wipes it (`forgetLocalCopies`). Without this question the person could end
    their session and silently lose an un-transcribed meeting — the one thing
    the spool exists to prevent. No note edits are waiting here, so the dialog
    can only be about the audio.

    SABOTAGE: `signOutLosses` answering `0` for the audio count, and separately
    `spooledAudioCounts` answering none: both fail both tests below.
  */
  function spoolWithAudio(meetings: number) {
    const spool = memorySpool();
    for (let n = 0; n < meetings; n += 1) {
      const meetingId = `mtg_${String(n).repeat(20).slice(0, 20)}`;
      for (let index = 0; index < 2; index += 1) {
        spool.keep(
          { meetingId, index, offsetMs: index * 20_000, durationMs: 20_000 },
          { kind: "bytes", bytes: Uint8Array.from([index]), mimeType: "audio/wav" },
          0,
        );
      }
    }
    setAudioSpool(spool);
    return spool;
  }

  test("asks first, naming the meeting whose audio would be deleted", async () => {
    const spool = spoolWithAudio(1);
    await seedDevice({ cached: false });

    const app = mountConsole();
    await app.signOut();

    expect(signOutCalls).toBe(0);
    expect(app.text()).toContain(
      "1 meeting's audio has not been transcribed yet — signing out deletes it from this phone.",
    );
    // Nothing is wiped while the question is open.
    expect(spool.list()).toHaveLength(2);
    app.unmount();
  });

  test("and signing out anyway takes the audio with it", async () => {
    const spool = spoolWithAudio(2);
    await seedDevice({ cached: false });

    const app = mountConsole();
    await app.signOut();
    expect(app.text()).toContain("2 meetings' audio has not been transcribed yet");
    await app.press(app.byLabel("Sign out and discard"));

    expect(signOutCalls).toBe(1);
    expect(spool.list()).toEqual([]);
    app.unmount();
  });
});
