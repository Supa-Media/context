/**
 * @jest-environment jsdom
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Linking } from "react-native";
import { SafeAreaProvider, type Metrics } from "react-native-safe-area-context";

/**
 * The web "Text Tex" handoff (projects/web-signup-first-text): the last screen
 * of a fresh web sign-up opens a first text to Tex in one tap, behind
 * `onboarding.text-tex`, only for an account whose phone Tex knows.
 *
 * Sabotage record (temporary local edits, reverted; failures measured):
 *   resolve ignores the flag (shows with it off)                     1
 *   resolve shows with no line (email-only account)                  1
 *   "Text Tex" opens the line without the first text typed           3
 *   Windows draws the "Text Tex" button                              1
 */

const LINE = "+15555550164";
const METRICS: Metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { FIRST_TEXT, TEXT_TEX_COPY, TEXT_TEX_FLAG, deviceOf, resolveTextTexView, shownNumber } from "../features/onboarding/textTex";
import { qrPath } from "../features/onboarding/textTexQr";
import { TextTexHandoff } from "../features/onboarding/TextTexHandoff";
import { isFlagId } from "@context/shared/src/flags.cjs";

const SMS = `sms:${LINE}?&body=${encodeURIComponent(FIRST_TEXT)}`;

describe("which device gets which screen", () => {
  const web = (userAgent: string, touchPoints = 0) => deviceOf({ os: "web", userAgent, touchPoints });
  test("phones and the native app open Messages", () => {
    expect(deviceOf({ os: "ios", userAgent: null, touchPoints: 0 })).toBe("phone");
    expect(deviceOf({ os: "android", userAgent: null, touchPoints: 0 })).toBe("phone");
    expect(web("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("phone");
    expect(web("Mozilla/5.0 (Linux; Android 15; Pixel 9)")).toBe("phone");
  });
  test("a Mac opens Messages too; an iPad that says Macintosh is a phone", () => {
    expect(web("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("mac");
    expect(web("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5)).toBe("phone");
  });
  test("Windows, Linux and the unknown get the QR", () => {
    expect(web("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("other");
    expect(web("Mozilla/5.0 (X11; Linux x86_64)")).toBe("other");
    expect(deviceOf({ os: "web", userAgent: null, touchPoints: 0 })).toBe("other");
  });
});

describe("whether the screen shows", () => {
  const base = { flag: true, home: { line: LINE }, next: null, device: "phone" as const };
  test("the flag is on the list", () => {
    expect(isFlagId(TEXT_TEX_FLAG)).toBe(true);
  });
  test("shows with the flag on and a phone Tex knows, the first text typed", () => {
    expect(resolveTextTexView(base)).toEqual({ kind: "show", device: "phone", href: SMS, qr: SMS, number: LINE });
  });
  test("off by the flag", () => {
    expect(resolveTextTexView({ ...base, flag: false })).toEqual({ kind: "skip" });
  });
  test("an account with no phone (email sign-up) is skipped: its text would start a second account", () => {
    expect(resolveTextTexView({ ...base, home: { line: null } })).toEqual({ kind: "skip" });
    expect(resolveTextTexView({ ...base, home: null })).toEqual({ kind: "skip" });
  });
  test("a link that sent them to sign up wins", () => {
    expect(resolveTextTexView({ ...base, next: "/texts/abc" })).toEqual({ kind: "skip" });
  });
  test("waits while flags or the line load", () => {
    expect(resolveTextTexView({ ...base, flag: undefined })).toEqual({ kind: "wait" });
    expect(resolveTextTexView({ ...base, home: undefined })).toEqual({ kind: "wait" });
  });
  test("Windows gets no tap link, only the QR of it", () => {
    expect(resolveTextTexView({ ...base, device: "other" })).toMatchObject({ href: null, qr: SMS });
  });
  test("the number reads as a number; the QR encodes", () => {
    expect(shownNumber(LINE)).toBe("+1 (555) 555-0164");
    expect(shownNumber("+447700900123")).toBe("+447700900123");
    const qr = qrPath(SMS);
    expect(qr.size).toBeGreaterThanOrEqual(21);
    expect(qr.d.length).toBeGreaterThan(0);
  });
});

describe("the screen", () => {
  let root: Root;
  let container: HTMLDivElement;
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    jest.restoreAllMocks();
  });
  function draw(device: "phone" | "mac" | "other", onSkip = jest.fn()) {
    const view = resolveTextTexView({ flag: true, home: { line: LINE }, next: null, device });
    if (view.kind !== "show") throw new Error("not shown");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() =>
      root.render(
        createElement(SafeAreaProvider, { initialMetrics: METRICS }, createElement(TextTexHandoff, { ...view, onSkip })),
      ),
    );
    return onSkip;
  }
  const byId = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;

  test("on a phone, Text Tex opens Messages with the first text typed; no QR", () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    draw("phone");
    expect(container.textContent).toContain(TEXT_TEX_COPY.heading);
    expect(container.textContent).toContain(TEXT_TEX_COPY.bodyTap);
    expect(byId("text-tex-qr")).toBeNull();
    act(() => byId("text-tex-open")!.click());
    expect(open).toHaveBeenCalledWith(SMS);
  });
  test("on a Mac, the button plus 'Text from your phone instead', which shows the QR", () => {
    draw("mac");
    expect(byId("text-tex-open")).not.toBeNull();
    expect(byId("text-tex-qr")).toBeNull();
    act(() => byId("text-tex-from-phone")!.click());
    expect(byId("text-tex-qr")).not.toBeNull();
    expect(byId("text-tex-from-phone")).toBeNull();
  });
  test("on Windows, the QR and the number, no button", () => {
    draw("other");
    expect(byId("text-tex-open")).toBeNull();
    expect(byId("text-tex-qr")).not.toBeNull();
    expect(container.textContent).toContain(TEXT_TEX_COPY.bodyScan);
    expect(byId("text-tex-number")!.textContent).toBe("+1 (555) 555-0164");
  });
  test("Skip for now carries on", () => {
    const onSkip = draw("phone");
    act(() => byId("text-tex-skip")!.click());
    expect(onSkip).toHaveBeenCalledTimes(1);
  });
});
