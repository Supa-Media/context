/**
 * @jest-environment jsdom
 */

import { describe, expect, jest, test } from "@jest/globals";
import { existsSync } from "node:fs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The way in to meeting capture.
 *
 * Meeting capture shipped complete and unreachable: `/meetings` had a list, a
 * live screen and a working recorder, and **nothing in the app navigated to
 * it** — no `href`, no `router.push`, no rail entry, no button anywhere outside
 * `features/meetings/`. The owner asked "how do I record a meeting?" while
 * looking at a note, and the honest answer was "type the URL".
 *
 * Every claim the entry point makes is below, each one sabotaged, with the
 * measurement recorded beside it.
 *
 * ## What jsdom can and cannot prove here
 *
 * jsdom lays nothing out, so the claims are about declarations: what is
 * drawn, where the recording pill's box is anchored, and what a press does.
 */

/* -------------------------------------------------------------------------- */
/*                                   mocks                                    */
/* -------------------------------------------------------------------------- */

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

const pushed: string[] = [];
/*
  `mock`-prefixed so `jest.mock`'s hoisted factory may close over them —
  babel-plugin-jest-hoist refuses any other out-of-scope name.
*/
const mockReplaced: string[] = [];
let mockBacks = 0;
/** Whether this navigator has anywhere to go back to. See the round-trip tests. */
let mockHistory = true;
let mockQuickParams: { quickAction?: string } = {};
jest.mock("expo-router", () => ({
  useRouter: () => ({
    replace: (href: string) => {
      mockReplaced.push(href);
      if (href === "/meetings") mockQuickParams = {};
    },
    push: (href: string) => pushed.push(href),
    back: () => {
      mockBacks += 1;
    },
    canGoBack: () => mockHistory,
  }),
  usePathname: () => "/console/@nora",
  useGlobalSearchParams: () => ({}),
  useLocalSearchParams: () => mockQuickParams,
}));

/* eslint-disable @typescript-eslint/no-require-imports */
const { SwitcherMenu } =
  require("../features/console/SwitcherMenu") as typeof import("../features/console/SwitcherMenu");
const { FloatingRecordingPill } =
  require("../features/meetings/components/RecordingPill") as typeof import("../features/meetings/components/RecordingPill");
const { MEETINGS_ROUTE } =
  require("../features/meetings/route") as typeof import("../features/meetings/route");
const { MeetingsListScreen } =
  require("../features/meetings/MeetingsListScreen") as typeof import("../features/meetings/MeetingsListScreen");
const { CONSOLE_ROOT } =
  require("../features/console/nav") as typeof import("../features/console/nav");
const { meetings } =
  require("../features/meetings/controller") as typeof import("../features/meetings/controller");
const { fakeGateway } =
  require("../features/meetings/fakeGateway") as typeof import("../features/meetings/fakeGateway");
const { fakeRecorder } =
  require("../features/meetings/capture/fake") as typeof import("../features/meetings/capture/fake");
const { memoryStore } =
  require("../features/offline/memory") as typeof import("../features/offline/memory");
const { layout } = require("../features/design/tokens") as typeof import("../features/design/tokens");
/* eslint-enable @typescript-eslint/no-require-imports */

type ConsoleData = import("../features/console/types").ConsoleData;

/* -------------------------------------------------------------------------- */
/*                                  harness                                   */
/* -------------------------------------------------------------------------- */

/** The least `ConsoleData` the switcher reads: you, your contexts and whether they landed. */
function railData(): ConsoleData {
  return {
    loading: false,
    viewer: { name: "@nora", initial: "S" },
    contexts: [
      { id: "ctx-1", slug: "nora", displayName: "nora", role: "owner", kind: "personal", status: "ok" },
    ],
  } as unknown as ConsoleData;
}

interface Mounted {
  host: HTMLElement;
  root: Root;
  find: (testId: string) => HTMLElement | null;
  unmount: () => void;
}

function mount(element: Parameters<Root["render"]>[0]): Mounted {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(element));
  return {
    host,
    root,
    find: (testId) => host.querySelector<HTMLElement>(`[data-testid="${testId}"]`),
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

/**
 * The switcher, opened — which is where the rail's entry went.
 *
 * `ConsoleRail` was a column and its rows were in the tree from the first
 * render, so this used to mount it in one of three modes and read the row off
 * it. The rail folded into `SwitcherMenu`
 * (`docs/decisions/app-and-console.md`), so the row is a menu item and the
 * menu is opened by a press. Everything these tests assert about *who is
 * offered it* and *what pressing it does* survives that intact.
 */
function switcher(onOpenMeetings?: () => void): Mounted {
  const app = mount(
    createElement(SwitcherMenu as never, {
      data: railData(),
      label: "@nora",
      kind: "personal",
      tone: "ok",
      onOpenContext: () => {},
      onOpenMeetings,
      // A pointer opens Meetings from the right rail (`aside-strip-meetings`,
      // switcherAndNav.test.ts); the card keeps the row only on a phone,
      // which has no rail.
      trigger: "phone",
    } as never),
  );
  /*
    `document.body`, not the host: react-native-web renders a `Menu` through a
    portal, so the rows land outside the tree they were declared in.
  */
  const find = (testId: string) =>
    document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  click(find("account-menu")!);
  return { ...app, find };
}

function click(node: Element): void {
  act(() => {
    node.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    node.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

async function configure() {
  mockQuickParams = {};
  const gateway = fakeGateway();
  await act(async () => {
    meetings.reset();
    await meetings.configure({
      workspaceId: `ws-${Math.random().toString(36).slice(2)}`,
      store: memoryStore(),
      gateway,
      recorder: fakeRecorder(),
      device: { platform: "web" },
      persistDebounceMs: 0,
    });
  });
  return gateway;
}

/* -------------------------------------------------------------------------- */

describe("the entry point exists on both surfaces", () => {
  /**
   * **This used to enumerate the rail's three modes**, and the enumeration is
   * what went rather than the claim.
   *
   * The rail could be `full`, `icons` or `sheet`, and a row drawn in only one
   * of them was a way in that existed at one width — the failure that version
   * of this test caught by running at each. There are no modes now: the entry
   * is a row in `SwitcherMenu`, which is one control drawn identically at every
   * pointer density, so "at which mode" is not a question the code can answer
   * differently any more.
   *
   * The phone's way in is unchanged and is elsewhere: the seventh key on the
   * bottom row, asserted on that surface in `consoleChrome.test.ts`
   * (`bottom-bar-meeting` is present, and pressing it raises the sheet that
   * asks) rather than approximated here.
   */
  test("the switcher carries it", () => {
    const app = switcher(() => {});
    expect(app.find("switcher-meetings")).not.toBeNull();
    expect(app.find("switcher-meetings")!.textContent).toContain("Meetings");
    app.unmount();
  });

  test("a switcher with nowhere to send anybody draws no entry", () => {
    /*
      The same rule `onClaimContext` and `onCreateWorkspace` follow: the landing
      page mounts a *picture* of the console, and an entry there would open a
      flow that immediately refuses for want of a session.

      SABOTAGE: drew the row unconditionally.
      MEASURED: this test failed; the one above stayed green, because it passes
      a callback.
    */
    const app = switcher();
    expect(app.find("switcher-meetings")).toBeNull();
    app.unmount();
  });
});

describe("where it goes", () => {
  test("the route it names is a route this app actually has", () => {
    /*
      `contextMenu.test.ts`'s rule, one destination over: a menu item pointing
      nowhere is the "undefined" pill again. Expo Router builds its tree from
      the file system, so the file is the proof.
    */
    expect(MEETINGS_ROUTE).toBe("/meetings");
    expect(existsSync(join(__dirname, "..", "app", "(app)", "meetings", "index.tsx"))).toBe(true);
  });

  test("pressing it asks to be taken there", () => {
    const seen: number[] = [];
    const app = switcher(() => seen.push(1));
    click(app.find("switcher-meetings")!);
    expect(seen).toHaveLength(1);
    app.unmount();
  });

  /**
   * The wiring, which is the half a mounted rail cannot see.
   *
   * `SwitcherMenu` takes a callback so it imports no router, so the only thing
   * a mounted test can prove is that the callback fires. What the callback
   * *does* lives in the console layout, which is a live Convex subscription
   * from its first line and is mounted by nothing in this suite. So it is read
   * rather than mounted — the same move `storageCodePosition.test.ts` makes for
   * a fact about the server asserted in another app.
   *
   * SABOTAGE: removed the `onOpenMeetings` prop from the layout's switcher.
   * MEASURED: this test failed and no other did — the menu went on rendering
   * nothing, silently, which is exactly the bug this branch exists to fix.
   */
  test("the console layout hands the switcher somewhere to send them", () => {
    const source = readFileSync(
      join(__dirname, "..", "features", "console", "ConsoleFrame.tsx"),
      "utf8",
    );
    expect(source).toContain("MEETINGS_ROUTE");
    expect(source).toContain("onOpenMeetings");
  });
});

describe("a way in needs a way back", () => {
  /**
   * `/meetings` is outside the console, so nothing above it draws chrome: the
   * `(app)` stack sets `headerShown: false` and the meetings navigator paints a
   * background and a `Stack`. The live screen and the note screen each carry
   * their own back control; **the list had none**, which was invisible while
   * nothing navigated here and is a dead end the moment something does.
   *
   * SABOTAGE: deleted the control.
   * MEASURED: both tests below failed. Nothing else in the suite did — the
   * screen's own tests are about what it *claims*, not how you leave it.
   */
  test("the list goes back the way somebody came", async () => {
    await configure();
    mockHistory = true;
    mockBacks = 0;
    mockReplaced.length = 0;

    const app = mount(createElement(MeetingsListScreen));
    click(app.find("meetings-back")!);

    expect(mockBacks).toBe(1);
    expect(mockReplaced).toEqual([]);
    app.unmount();
  });

  /**
   * And the cold-start case, which is the one a guarded `back()` exists for: a
   * typed URL, a deep link, or a reload on the web has no entry behind it, and
   * `router.back()` there is a press that does nothing.
   *
   * `CONSOLE_ROOT` rather than a remembered origin — `nav.ts` calls it "the one
   * destination that is always meaningful", and it resolves to a context this
   * person can actually reach.
   */
  test("and to the console when there is no back", async () => {
    await configure();
    mockHistory = false;
    mockBacks = 0;
    mockReplaced.length = 0;

    const app = mount(createElement(MeetingsListScreen));
    click(app.find("meetings-back")!);

    expect(mockBacks).toBe(0);
    expect(mockReplaced).toEqual([CONSOLE_ROOT]);
    app.unmount();
    mockHistory = true;
  });
});

describe("the widget meeting command is consumed", () => {
  test("remounting or returning to the clean list does not start a second meeting", async () => {
    await configure();
    mockQuickParams = { quickAction: "meeting" };
    mockReplaced.length = 0;
    pushed.length = 0;

    const first = mount(createElement(MeetingsListScreen));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockReplaced[0]).toBe(MEETINGS_ROUTE);
    expect(meetings.getSnapshot().records).toHaveLength(1);
    expect(pushed).toHaveLength(1);
    first.unmount();

    const returned = mount(createElement(MeetingsListScreen));
    await act(async () => {
      await Promise.resolve();
    });
    expect(meetings.getSnapshot().records).toHaveLength(1);
    expect(pushed).toHaveLength(1);
    returned.unmount();

    await act(async () => {
      await meetings.end();
    });
  });
});

describe("starting a meeting is a consent moment, so the entry point never starts one", () => {
  /**
   * The decision this protects, verbatim: "Detection may *suggest*, and the
   * suggestion is a prompt with a 'not now' — a detector that silently starts
   * recording would be the same product with the indicator removed"
   * (`docs/decisions/meetings.md`, *Consent is the customer's*).
   *
   * A menu row that opened the microphone would be exactly that, one surface
   * over. The entry **navigates**; the record button on `/meetings` — beside
   * the sentence saying where the audio goes — is what records.
   *
   * SABOTAGE: made the entry call `meetings.start({ title: "New meeting" })`
   * before navigating.
   * MEASURED: this test failed on both assertions (`live` was a session and
   * `records` had one row). Every other test in this file stayed green,
   * including "pressing it asks to be taken there".
   */
  test("pressing it opens no microphone and writes no session", async () => {
    await configure();
    const app = switcher(() => {});

    click(app.find("switcher-meetings")!);
    await act(async () => {
      await Promise.resolve();
    });

    expect(meetings.getSnapshot().live).toBeNull();
    expect(meetings.getSnapshot().records).toHaveLength(0);
    app.unmount();
  });
});

describe("it coexists with a recording that is already running", () => {
  /**
   * The pill is at the top of every page, over the middle of the top bar, and
   * the way in is the account key at the bar's end. Both have to be there, and
   * the pill's box may take no press but its own.
   */
  test("both are on screen, and the entry is still the thing you press", async () => {
    await configure();
    await act(async () => {
      await meetings.start({ title: "Reboot Camp" });
    });

    const seen: number[] = [];
    // The order `(app)/_layout.tsx` mounts them in: the routed tree first, the
    // pill last, because later siblings paint over earlier ones.
    const app = mount(
      createElement(
        Fragment,
        null,
        createElement(SwitcherMenu as never, {
          data: railData(),
          label: "@nora",
          kind: "personal",
          tone: "ok",
          onOpenContext: () => {},
          onOpenMeetings: () => seen.push(1),
          trigger: "phone",
        } as never),
        createElement(FloatingRecordingPill),
      ),
    );
    const find = (testId: string) =>
      document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`);

    const over = find("recording-pill")!.parentElement!;
    expect(window.getComputedStyle(over).pointerEvents).toBe("none");
    expect(window.getComputedStyle(over).position).toBe("absolute");
    // Under the notch (47 here), in the middle of the phone's own top bar.
    expect(Number.parseFloat(window.getComputedStyle(over).top)).toBe(47 + (layout.phoneTopBar - 36) / 2);

    click(find("account-menu")!);
    click(find("switcher-meetings")!);
    expect(seen).toHaveLength(1);

    app.unmount();
    await act(async () => {
      await meetings.end();
    });
  });
});
