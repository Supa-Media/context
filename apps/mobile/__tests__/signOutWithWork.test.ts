/**
 * @jest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { KeyValueStore } from "../features/offline/memory";

/**
 * Sign out over a real store and the real clears: the question names what would
 * be deleted, Cancel deletes none of it, and confirming deletes all of it.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** jsdom has no `ResizeObserver`: this one speaks when a test asks it to. react-native-web keeps the first it finds. */
const watched = new Map<Element, () => void>();
(window as { ResizeObserver?: unknown }).ResizeObserver = class {
  constructor(private readonly tell: (entries: unknown[]) => void) {}
  observe(node: Element) {
    watched.set(node, () => this.tell([{ target: node }]));
  }
  unobserve(node: Element) {
    watched.delete(node);
  }
};

const mockSteps: string[] = [];
const mockSent: string[] = [];
let mockStore: KeyValueStore;
/** What signing out waits for: nothing, unless a test holds it open. */
let mockSignOutWaits: Promise<void> = Promise.resolve();

jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("expo-router", () => ({ useRouter: () => ({ replace: (href: string) => void mockSteps.push(`go ${href}`) }) }));
jest.mock("@convex-dev/auth/react", () => ({ useAuthActions: () => ({ signOut: () => mockSignOutWaits.then(() => void mockSteps.push("signed out")) }) }));
jest.mock("convex/react", () => ({ useQuery: () => false, useMutation: () => async () => {} }));
jest.mock("@context/convex/_generated/api", () => {
  const any: unknown = new Proxy({}, { get: (_t, key) => (typeof key === "string" ? any : undefined) });
  return { api: any };
});
jest.mock("../features/offline/store", () => ({ openStore: () => mockStore }));
jest.mock("../features/offline/mailStore", () => ({ openMailStore: () => mockStore }));
let mockFeedbackAccount: string | null = "account1";
jest.mock("../features/feedback/transport", () => ({
  // Stays signed in as the writer, so a report that survived a sign-out would be sent.
  feedbackAccount: () => mockFeedbackAccount,
  sendFeedbackReport: async (report: { clientReportId: string }) => {
    mockSent.push(report.clientReportId);
    return { kind: "sent", eventId: "7f2c9a1b00112233445566778899aabb" };
  },
}));

const { useSignOutFlow } = require("../features/console/useSignOutFlow") as typeof import("../features/console/useSignOutFlow");
const { useSwitchAccount } = require("../features/auth/useSwitchAccount") as typeof import("../features/auth/useSwitchAccount");
const { accountActionsFor } =
  require("../features/console/liveConsole/accountActions") as typeof import("../features/console/liveConsole/accountActions");
const { StaffOnly } = require("../features/admin/StaffOnly.web") as typeof import("../features/admin/StaffOnly.web");
const queue = require("../features/feedback/queue") as typeof import("../features/feedback/queue");
const { scopedKeyFor } = require("../features/offline/keys") as typeof import("../features/offline/keys");
const { meetingKey } = require("../features/meetings/keys") as typeof import("../features/meetings/keys");
const { memoryStore } = require("../features/offline/memory") as typeof import("../features/offline/memory");
const { filedKey, filedStore } = require("../features/offline/filed") as typeof import("../features/offline/filed");
const { setCurrentAccount } = require("../features/offline/account") as typeof import("../features/offline/account");

const NONE = { pending: 0, conflicted: 0, rejected: 0 };
const REPORT = { clientReportId: "a", account: "account1", message: "It jumped back", source: "menu" as const, screen: "/console/:context" };

type Flow = ReturnType<typeof useSignOutFlow>;

function mountFlow(changes = 0): () => Flow {
  const data = { selectedContextId: "w1", files: { sync: { counts: { ...NONE, pending: changes }, ready: true } } } as never;
  let flow: Flow | null = null;
  function Host() {
    flow = useSignOutFlow(data);
    return flow.dialog as never;
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  act(() => createRoot(container).render(createElement(Host)));
  return () => flow!;
}

async function settle() {
  for (let turn = 0; turn < 6; turn += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function press(label: string) {
  const found = [...document.body.querySelectorAll<HTMLElement>("[role=button], button")].find((node) => node.textContent === label);
  if (found === undefined) throw new Error(`no button "${label}" in: ${document.body.textContent}`);
  await act(async () => found.click());
  await settle();
}

async function askToSignOut(changes = 0) {
  const flow = mountFlow(changes);
  act(() => flow().requestSignOut());
  await settle();
}

beforeEach(() => {
  document.body.innerHTML = "";
  mockSteps.length = 0;
  mockSent.length = 0;
  mockSignOutWaits = Promise.resolve();
  setCurrentAccount("account1");
  mockStore = filedStore(memoryStore());
});

describe("Sign out with a feedback report waiting", () => {
  test("asks, and Cancel keeps the report", async () => {
    await queue.enqueue(REPORT);
    await askToSignOut();
    expect(document.body.textContent).toContain("1 feedback report hasn't been sent. Signing out deletes it. Your bucket is untouched.");
    await press("Cancel");
    expect(mockSteps).toEqual([]);
    expect(await queue.queuedCount()).toBe(1);
  });

  test("confirming deletes it", async () => {
    await queue.enqueue(REPORT);
    await askToSignOut();
    await press("Sign out and discard");
    expect(mockSteps).toEqual(["signed out", "go /"]);
    expect(await queue.queuedCount()).toBe(0);
    await queue.drainQueue();
    expect(mockSent).toEqual([]);
  });

  test("with something else waiting too, it is a list a screen reader reads by line", async () => {
    await queue.enqueue(REPORT);
    await askToSignOut(2);
    const lines = [...document.body.querySelectorAll('[role="listitem"]')];
    expect(lines).toHaveLength(2);
    const read = lines.map((line) => {
      const copy = line.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove());
      return copy.textContent;
    });
    expect(read).toEqual(["2 changes that haven't reached your bucket", "1 feedback report that hasn't been sent"]);
  });
});

test("Sign out with an unsaved meeting asks, and Cancel keeps it", async () => {
  const key = meetingKey("w2", "mtg_abcdefghjkmnpqrsta");
  await mockStore.set(key, "{ from another version");
  await askToSignOut();
  expect(document.body.textContent).toContain("1 meeting hasn't been saved to your workspace. Signing out deletes it.");
  await press("Cancel");
  expect(mockSteps).toEqual([]);
  expect(await mockStore.get(key)).not.toBeNull();
});

test("only the signed-in account's own meetings are asked about and deleted", async () => {
  const device = mockStore.filed!.device;
  const mine = meetingKey("w1", "mtg_abcdefghjkmnpqrsta");
  const theirs = filedKey("account2", meetingKey("w1", "mtg_abcdefghjkmnpqrstb"));
  const unowned = meetingKey("w1", "mtg_abcdefghjkmnpqrstc");
  await device.set(theirs, "{ kept");
  await device.set(unowned, "{ kept");
  await mockStore.set(mine, "{ from another version");
  await askToSignOut();
  expect(document.body.textContent).toContain("1 meeting hasn't been saved to your workspace.");
  await press("Sign out and discard");
  expect(await mockStore.get(mine)).toBeNull();
  expect(await device.get(theirs)).toBe("{ kept");
  expect(await device.get(unowned)).toBe("{ kept");
});

test("with nothing waiting there is no question", async () => {
  await askToSignOut();
  expect(mockSteps).toEqual(["signed out", "go /"]);
});

test("deleting the account deletes the waiting reports with it", async () => {
  await queue.enqueue(REPORT);
  const actions = accountActionsFor({
    leaveWorkspace: (async () => ({ left: false })) as never,
    deleteAccountMutation: (async () => void mockSteps.push("deleted")) as never,
    authActions: { signOut: async () => void mockSteps.push("signed out") } as never,
  });
  await actions.deleteAccount();
  expect(mockSteps).toEqual(["deleted", "signed out"]);
  expect(await queue.queuedCount()).toBe(0);
});

describe("a report kept while signing out is still under way", () => {
  /** Holds signing out open, as it is offline, until the answer is called. */
  function holdSignOut(): () => void {
    let finish!: () => void;
    mockSignOutWaits = new Promise((resolve) => (finish = resolve));
    return finish;
  }

  async function keepOneThenFinish(finish: () => void, stepsBefore: string[]) {
    expect(mockSteps).toEqual(stepsBefore);
    expect(await queue.submit(REPORT, { online: false })).toEqual({ kind: "offline" });
    expect(await queue.queuedCount()).toBe(1);
    finish();
    await settle();
  }

  async function expectNoneWaitingOrSent() {
    expect(await queue.queuedCount()).toBe(0);
    setCurrentAccount("account2");
    await queue.drainQueue();
    expect(mockSent).toEqual([]);
  }

  test("goes when Sign out ends", async () => {
    const finish = holdSignOut();
    await askToSignOut();
    await keepOneThenFinish(finish, []);
    expect(mockSteps).toEqual(["signed out", "go /"]);
    await expectNoneWaitingOrSent();
  });

  test("goes with others' reports being kept, though nobody is named when the session has ended", async () => {
    queue.setKeepOtherReports(true);
    try {
      const finish = holdSignOut();
      await queue.enqueue({ ...REPORT, clientReportId: "theirs", account: "account2" });
      await askToSignOut();
      expect(await queue.submit(REPORT, { online: false })).toEqual({ kind: "offline" });
      mockFeedbackAccount = null;
      finish();
      await settle();
      mockFeedbackAccount = "account1";
      await queue.drainQueue();
      expect(mockSent).toEqual([]);
      mockFeedbackAccount = "account2";
      await queue.drainQueue();
      expect(mockSent).toEqual(["theirs"]);
    } finally {
      mockFeedbackAccount = "account1";
      queue.setKeepOtherReports(false);
    }
  });

  test("goes when deleting the account ends", async () => {
    const finish = holdSignOut();
    const actions = accountActionsFor({
      leaveWorkspace: (async () => ({ left: false })) as never,
      deleteAccountMutation: (async () => void mockSteps.push("deleted")) as never,
      authActions: { signOut: () => mockSignOutWaits.then(() => void mockSteps.push("signed out")) } as never,
    });
    const deleted = actions.deleteAccount();
    await settle();
    await keepOneThenFinish(finish, ["deleted"]);
    await deleted;
    expect(mockSteps).toEqual(["deleted", "signed out"]);
    await expectNoneWaitingOrSent();
  });
});

describe("the answers on a phone", () => {
  function windowOf(width: number, height = 800) {
    Object.defineProperty(document.documentElement, "clientWidth", { value: width, configurable: true });
    Object.defineProperty(document.documentElement, "clientHeight", { value: height, configurable: true });
    window.dispatchEvent(new Event("resize"));
  }
  /** Down the screen, main button on top, or side by side. */
  function direction() {
    const cancel = [...document.body.querySelectorAll<HTMLElement>("[role=button], button")].find((node) => node.textContent === "Cancel")!;
    return getComputedStyle(cancel.parentElement!).flexDirection;
  }
  afterEach(() => windowOf(1440));

  test.each<[number, boolean, string]>([
    [390, false, "row"],
    [320, false, "column-reverse"],
    [390, true, "column-reverse"],
    [1440, true, "row"],
  ])("at %i wide, everywhere %s, they are laid out as a %s", async (width, everywhere, expected) => {
    windowOf(width);
    await queue.enqueue(REPORT);
    const flow = mountFlow();
    act(() => {
      if (everywhere) void flow().requestSignOutEverywhere(async () => {});
      else flow().requestSignOut();
    });
    await settle();
    expect(direction()).toBe(expected);
  });

  test("the words scroll and the answers do not", async () => {
    await queue.enqueue(REPORT);
    await askToSignOut();
    const words = document.body.querySelector('[data-testid="sign-out-losses"]')!;
    expect(words.textContent).toContain("1 feedback report");
    expect(words.querySelector("[role=button], button")).toBeNull();
  });

  /** jsdom lays nothing out: these are the heights a browser would report for the title and for the answers. */
  async function askDrawnAt(window: [number, number], title: number, answers: number) {
    windowOf(...window);
    const height = (node: HTMLElement) =>
      node.dataset.testid === "sign-out-answers" ? answers : node.querySelector(":scope > [role=heading]") !== null ? title : 0;
    const drawn = jest.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return height(this);
    });
    try {
      await queue.enqueue(REPORT);
      const flow = mountFlow();
      act(() => void flow().requestSignOutEverywhere(async () => {}));
      await settle();
      act(() => [...watched.values()].forEach((tell) => tell()));
      await settle();
      const words = document.body.querySelector('[data-testid="sign-out-losses"]')!;
      return words.querySelectorAll("[role=button], button").length;
    } finally {
      drawn.mockRestore();
    }
  }

  // [window, title, answers as drawn, how many answers scroll with the words]
  test.each<[string, [number, number], number, number, number]>([
    ["a short computer window with room for them side by side", [1440, 300], 28, 44, 0],
    ["a computer window with room for the title and one line", [1440, 207], 28, 44, 0],
    ["one a point shorter", [1440, 206], 28, 44, 2],
    ["a phone with room for stacked answers", [390, 289], 56, 108, 0],
    ["the same phone with a label that wrapped", [390, 289], 56, 129, 2],
  ])("%s", async (_name, window, title, answers, scrolling) => {
    expect(await askDrawnAt(window, title, answers)).toBe(scrolling);
  });

  test.each<[boolean, string]>([
    [false, "Sign out and discard"],
    [true, "Sign out everywhere and discard"],
  ])("a label too long for its line wraps at the usual size, everywhere %s", async (everywhere, label) => {
    windowOf(320);
    await queue.enqueue(REPORT);
    const flow = mountFlow();
    act(() => {
      if (everywhere) void flow().requestSignOutEverywhere(async () => {});
      else flow().requestSignOut();
    });
    await settle();
    for (const words of [label, "Cancel"]) {
      const button = [...document.body.querySelectorAll<HTMLElement>("[role=button], button")].find((node) => node.textContent === words)!;
      const text = [...button.querySelectorAll<HTMLElement>("*")].find((node) => node.textContent === words)!;
      const drawn = getComputedStyle(text);
      expect([drawn.fontSize, drawn.textAlign, drawn.whiteSpace]).toEqual(["15px", "center", "pre-wrap"]);
      expect([getComputedStyle(button).height, getComputedStyle(button).minHeight]).toEqual(["auto", "44px"]);
    }
  });
});

describe("the ways out that ask nothing", () => {
  async function copyAndReport() {
    const copy = scopedKeyFor("note", "team", "w1", "team/plan.md");
    await mockStore.set(copy, "{}");
    await queue.enqueue(REPORT);
    return copy;
  }

  test("Use another account clears the saved copies and keeps the report", async () => {
    const copy = await copyAndReport();
    let leave: ((next: string) => void) | null = null;
    function Probe() {
      leave = useSwitchAccount();
      return null;
    }
    act(() => createRoot(document.createElement("div")).render(createElement(Probe)));
    act(() => leave!("/login"));
    await settle();
    expect(mockSteps).toEqual(["signed out", "go /login"]);
    expect(await mockStore.get(copy)).toBeNull();
    expect(await queue.queuedCount()).toBe(1);
  });

  test("so does the staff-only page", async () => {
    // jsdom cannot load another page, and says so instead.
    jest.spyOn(console, "error").mockImplementation(() => {});
    const copy = await copyAndReport();
    const container = document.createElement("div");
    document.body.appendChild(container);
    act(() => createRoot(container).render(createElement(StaffOnly, { runs: "Context", testID: "staff", textClass: "" })));
    await press("Use another account");
    expect(mockSteps).toEqual(["signed out"]);
    expect(await mockStore.get(copy)).toBeNull();
    expect(await queue.queuedCount()).toBe(1);
  });
});
