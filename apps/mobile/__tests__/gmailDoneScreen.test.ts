/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Linking } from "react-native";
import { SafeAreaProvider, type Metrics } from "react-native-safe-area-context";

const METRICS: Metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The page Google returns to from a Gmail page (Tex onboarding, req 5 and 6):
 * every Gmail added so far, "I'm done" that tells Tex and opens the thread,
 * and "Add another Gmail" that goes back to Google and tells Tex a connect is
 * in flight. Tex's half, staying quiet until done, reads those two taps.
 *
 * Sabotage record (temporary local edits, reverted; failures measured):
 *   "I'm done" not calling `gmailStep({ step: "done" })`           2
 *   "Add another" not calling `gmailStep({ step: "adding" })`      1
 */

const LINE = "+15555550164";
const mockStep = jest.fn((_args: { step: string }) => Promise.resolve(null));
const mockStart = jest.fn();
let mockHome: Record<string, unknown> | undefined;

jest.mock("convex/react", () => ({
  useConvex: () => undefined,
  useQuery: () => mockHome,
  useMutation: () => mockStep,
}));
jest.mock("expo-router", () => ({ useRouter: () => ({ replace: jest.fn() }) }));
jest.mock("../features/console/google/useGoogleStart", () => ({
  useGoogleStart: () => ({ redirectUri: "https://app.context.invalid/connect/google", state: { kind: "idle" }, start: mockStart, allowAi: true }),
}));

import { GmailDone } from "../features/auth/gmailFirst/GmailDone";
import { readGmailFirstBefore, rememberGmailFirst } from "../features/auth/gmailFirst/gmailFirst";

let root: Root;
let container: HTMLDivElement;

function drawLanded(mode: "primary" | "another") {
  // The new Gmail's binding has already landed when the page first reads (bound 0.5 s after Google came back).
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(createElement(SafeAreaProvider, { initialMetrics: METRICS }, createElement(GmailDone, { mode }))));
}

function draw(mode: "primary" | "another") {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const element = () => createElement(SafeAreaProvider, { initialMetrics: METRICS }, createElement(GmailDone, { mode }));
  if (mode === "another") {
    // The page opens before the new Gmail's binding lands, then sees it arrive.
    const landed = mockHome;
    mockHome = { ...landed, gmails: ["ada@example.test"] };
    act(() => root.render(element()));
    mockHome = landed;
  }
  act(() => root.render(element()));
}

function press(testId: string) {
  const node = container.querySelector(`[data-testid="${testId}"]`) as HTMLElement | null;
  if (node === null) throw new Error(`no ${testId}`);
  act(() => node.click());
}

beforeEach(() => {
  globalThis.sessionStorage?.clear();
  mockStep.mockClear();
  mockStart.mockClear();
  mockHome = {
    ending: "0100",
    line: LINE,
    firstText: false,
    mainEmail: "ada@example.test",
    workspaceId: "ws",
    gmails: ["ada@example.test", "ada.work@example.test"],
  };
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("after a Gmail connects", () => {
  test("lists every Gmail added, with the main email marked", () => {
    draw("another");
    const rows = [...container.querySelectorAll('[data-testid="gmail-added-row"]')];
    expect(rows.map((row) => row.textContent?.replace("Main email", ""))).toEqual(["ada@example.test", "ada.work@example.test"]);
    expect(rows.map((row) => row.textContent?.endsWith("Main email"))).toEqual([true, false]);
    expect(container.textContent).toContain("Tex waits until you're done before he texts you.");
  });

  test("I'm done tells Tex and opens the text thread with Tex", () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    draw("primary");
    press("gmail-done-finished");
    expect(mockStep).toHaveBeenCalledWith({ step: "done" });
    expect(open).toHaveBeenCalledWith(`sms:${LINE}?&body=`);
    open.mockRestore();
  });

  test("Add another Gmail tells Tex a connect is in flight and goes back to Google", () => {
    draw("another");
    press("gmail-done-another");
    expect(mockStep).toHaveBeenCalledWith({ step: "adding" });
    expect(mockStart).toHaveBeenCalledTimes(1);
  });

  test("with no Tex line, I'm done goes to the console and nothing promises a text", () => {
    mockHome = { ...mockHome, line: null };
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    draw("another");
    expect(container.textContent).not.toContain("Tex waits");
    press("gmail-done-finished");
    expect(open).not.toHaveBeenCalled();
    expect(mockStep).toHaveBeenCalledWith({ step: "done" });
    open.mockRestore();
  });
});

describe("a Gmail added while the page was away at Google", () => {
  /*
    Billy, 2026-12-01: "Finishing up" sat about 70 s on staging while the server had bound the Gmail 0.5 s after
    Google came back. The page told the new Gmail by the list it first read, which already held it.
    Sabotage (checked): read `before` from the page's first list instead of `readGmailFirstBefore` and this fails.
  */
  test("is named at once, from the list kept before leaving", () => {
    rememberGmailFirst("another", ["ada@example.test"]);
    drawLanded("another");
    expect(container.textContent).not.toContain("Finishing up with Google");
    expect(container.textContent).toContain("ada.work@example.test");
  });

  test("leaving for Google keeps the Gmails already added", () => {
    draw("another");
    press("gmail-done-another");
    expect(readGmailFirstBefore()).toEqual(["ada@example.test", "ada.work@example.test"]);
  });
});
