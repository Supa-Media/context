/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SafeAreaProvider, type Metrics } from "react-native-safe-area-context";

/**
 * Somebody a Tex link sent to connect a Gmail goes back to their messages, not
 * into a workspace (Dev, 2026-12-21), and only once they say they're done, so
 * they can add their other Gmails first (Dev, later the same day). Everybody else's ending is held by
 * `gmailDoneScreen.test.ts` and `googleConnectCallback.test.ts`.
 *
 * Sabotage record (temporary local edits, reverted; failures measured):
 *   the page ignoring the mark                                      5
 *   opening Messages without the tap                                5
 *   `SignInLinkScreen` not marking                                  1
 *   `EmailGate` not marking for `/add-gmail`                        1
 *   `SignInLinkScreen` sending on load                              1
 *   the Settings card not handing over to the Gmail page            1
 */

const METRICS: Metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LINE = "+15555550164";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";

const mockStep = jest.fn((_args: { step: string }): Promise<null> => Promise.resolve(null));
const mockStart = jest.fn();
const mockSend = jest.fn(() => Promise.resolve({ status: "spent" }));
const mockReplace = jest.fn();
const mockOpenMessages = jest.fn();
let mockHome: Record<string, unknown>;
let mockPath = "/add-gmail";

jest.mock("convex/react", () => ({
  useConvex: () => undefined,
  useQuery: () => mockHome,
  useMutation: () => mockStep,
  useAction: () => () => mockSend(),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: false }),
}));
jest.mock("expo-router", () => ({
  useRouter: () => ({ replace: mockReplace }),
  usePathname: () => mockPath,
  useLocalSearchParams: () => ({ token: "fixture" }),
  Redirect: () => null,
}));
jest.mock("../features/console/google/useGoogleStart", () => ({
  useGoogleStart: () => ({ redirectUri: "https://app.context.invalid/connect/google", state: { kind: "idle" }, start: mockStart, allowAi: () => {} }),
}));
jest.mock("../features/console/google/useGoogleAiAccess", () => ({ useGoogleAiAccess: () => new Map(), aiMissingSentence: () => "" }));
jest.mock("../features/auth/usePhoneSignIn", () => ({ usePhoneSignIn: () => ({}) }));
jest.mock("../features/auth/PhoneSignInForm", () => ({ PhoneSignInForm: () => null }));
jest.mock("../features/auth/EmailCheckScreen", () => ({ EmailCheckScreen: () => null }));
jest.mock("../features/auth/gmailFirst/openMessages", () => ({ openMessages: (href: string) => mockOpenMessages(href) }));

import { EmailGate } from "../features/auth/gmailFirst/EmailGate";
import { GmailDone } from "../features/auth/gmailFirst/GmailDone";
import { FROM_TEX_LIFE_MS, cameFromTex, messagesHref, rememberFromTex } from "../features/auth/gmailFirst/fromTex";
import { readGmailFirst, readGmailFirstBefore, rememberGmailFirst } from "../features/auth/gmailFirst/gmailFirst";
import { GoogleConnectionsCard, type GoogleActions, type GoogleConnection } from "../features/console/google/GoogleConnectionsCard";
import { SignInLinkScreen } from "../features/signInLink/SignInLinkScreen";

let root: Root;
let container: HTMLDivElement;

async function draw(element: ReactElement) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(createElement(SafeAreaProvider, { initialMetrics: METRICS }, element)));
}

const find = (testId: string) => container.querySelector(`[data-testid="${testId}"]`) as HTMLElement | null;
async function press(testId: string) {
  const node = find(testId);
  if (node === null) throw new Error(`no ${testId}`);
  await act(async () => node.click());
}
function device(userAgent: string) {
  Object.defineProperty(window.navigator, "userAgent", { value: userAgent, configurable: true });
}
/** Back from Google with one new Gmail, already bound. */
async function backFromGoogle() {
  rememberGmailFirst("another", ["ada@example.test"]);
  await draw(createElement(GmailDone, { mode: "another" }));
}

beforeEach(() => {
  globalThis.sessionStorage.clear();
  jest.clearAllMocks();
  mockStep.mockImplementation(() => Promise.resolve(null));
  mockPath = "/add-gmail";
  device(IPHONE);
  mockHome = {
    line: LINE,
    firstText: false,
    mainEmail: "ada@example.test",
    workspaceId: "ws",
    gmails: ["ada@example.test", "ada.work@example.test"],
  };
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

describe("a Gmail connected from a Tex link", () => {
  test("waits for them: nothing opens and Tex isn't told they're done, so they can add their other Gmails", async () => {
    jest.useFakeTimers();
    try {
      rememberFromTex();
      await backFromGoogle();
      await act(async () => { await jest.advanceTimersByTimeAsync(60_000); });
      expect(mockOpenMessages).not.toHaveBeenCalled();
      expect(mockStep).not.toHaveBeenCalled();
      expect(find("gmail-done-another")).not.toBeNull();
      expect(container.textContent).toContain("Tex waits until you're done before he texts you.");
    } finally {
      jest.useRealTimers();
    }
  });

  test("I'm done tells Tex and opens the thread, never the workspace", async () => {
    rememberFromTex();
    await backFromGoogle();
    expect(find("gmail-done-finished")?.textContent).toBe("Back to Messages");
    await press("gmail-done-finished");
    expect(mockStep.mock.calls).toEqual([[{ step: "done" }]]);
    expect(mockOpenMessages.mock.calls).toEqual([[`sms:${LINE}?&body=`]]);
    expect(mockReplace).not.toHaveBeenCalled();
    expect(cameFromTex()).toBe(false);
  });

  test("with no number for Tex it still opens Messages, not the workspace", async () => {
    mockHome = { ...mockHome, line: null };
    rememberFromTex();
    await backFromGoogle();
    await press("gmail-done-finished");
    expect(mockOpenMessages.mock.calls).toEqual([["sms:"]]);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  test("a computer with no Messages tells Tex, then says where to go", async () => {
    device(WINDOWS);
    rememberFromTex();
    await backFromGoogle();
    expect(find("gmail-done-finished")?.textContent).toBe("I'm done");
    await press("gmail-done-finished");
    expect(mockStep.mock.calls).toEqual([[{ step: "done" }]]);
    expect(container.textContent).toContain("Go back to your texts with Tex on your phone.");
    expect(find("gmail-done-finished")).toBeNull();
    expect(find("gmail-done-another")).not.toBeNull();
    expect(mockOpenMessages).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  test("a first Gmail connected from Settings asks for the others", async () => {
    mockHome = { ...mockHome, gmails: ["ada@example.test"] };
    rememberFromTex();
    rememberGmailFirst("another", []);
    await draw(createElement(GmailDone, { mode: "another" }));
    expect(container.textContent).toContain("Add any other Gmail you use");
  });

  test("a Gmail that hasn't landed in time is not called connected", async () => {
    jest.useFakeTimers();
    try {
      mockHome = { ...mockHome, gmails: ["ada@example.test"] };
      rememberFromTex();
      await backFromGoogle();
      await act(async () => { await jest.advanceTimersByTimeAsync(30_000); });
      expect(container.textContent).toContain("Google is still connecting your Gmail.");
    } finally {
      jest.useRealTimers();
    }
  });

  test("adding another Gmail comes back to this page's ending too", async () => {
    rememberFromTex();
    await backFromGoogle();
    await press("gmail-done-another");
    expect(mockStep.mock.calls).toEqual([[{ step: "adding" }]]);
    expect(mockStart).toHaveBeenCalledTimes(1);
    expect(mockOpenMessages).not.toHaveBeenCalled();
    expect(cameFromTex()).toBe(true);
  });
});

test("a connect started inside Context opens nothing by itself", async () => {
  await backFromGoogle();
  expect(mockOpenMessages).not.toHaveBeenCalled();
  expect(mockStep).not.toHaveBeenCalled();
  expect(find("gmail-done-finished")?.textContent).toBe("Back to Tex");
});

describe("who came from Tex", () => {
  test("the mark lasts an hour", () => {
    rememberFromTex(1_000);
    expect(cameFromTex(1_000 + FROM_TEX_LIFE_MS - 1)).toBe(true);
    expect(cameFromTex(1_000 + FROM_TEX_LIFE_MS)).toBe(false);
    expect(messagesHref("not a number")).toBe("sms:");
  });

  test("a sign-in link marks it, even one opened before", async () => {
    await draw(createElement(SignInLinkScreen));
    expect(cameFromTex()).toBe(true);
  });

  // Dev, 2026-12-21: "it's weird getting a code the user didn't explicitly ask for".
  test("opening a sign-in link sends nothing until the button is pressed", async () => {
    mockSend.mockClear();
    await draw(createElement(SignInLinkScreen));
    expect(mockSend).not.toHaveBeenCalled();
    await act(async () => find("signin-link-send")!.click());
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("This link has expired");
  });

  test("the email gate marks it only when it stands in for the link's page", async () => {
    mockHome = { ...mockHome, mainEmail: null, gmails: [] };
    mockPath = "/console";
    await draw(createElement(EmailGate));
    expect(cameFromTex()).toBe(false);
    act(() => root.unmount());
    mockPath = "/add-gmail";
    await draw(createElement(EmailGate));
    expect(cameFromTex()).toBe(true);
  });
});

describe("connecting from Settings", () => {
  const actions = { workspaceId: "ws" } as unknown as GoogleActions;
  const connected = {
    connectionId: "c1",
    email: "Ada@example.test",
    syncServices: { gmail: true, calendar: true, chat: true },
    syncStatus: "active",
    sync: { intervalMinutes: 5, everSynced: true, cursorReady: true, catchingUp: false },
  } as unknown as GoogleConnection;

  test("after a Tex link, Google returns to the Gmail page", async () => {
    rememberFromTex();
    await draw(createElement(GoogleConnectionsCard, { actions, connections: [connected] }));
    await press("connect-google");
    expect(readGmailFirst()).toBe("another");
    expect(readGmailFirstBefore()).toEqual(["ada@example.test"]);
    expect(mockStart).toHaveBeenCalledTimes(1);
  });

  test("otherwise Google returns to Settings' own page", async () => {
    await draw(createElement(GoogleConnectionsCard, { actions, connections: [connected] }));
    await press("connect-google");
    expect(readGmailFirst()).toBeNull();
    expect(mockStart).toHaveBeenCalledTimes(1);
  });
});
