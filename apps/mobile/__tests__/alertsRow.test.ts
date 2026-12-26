/** @jest-environment jsdom */
/** The New messages row and the page a tapped alert opens, drawn (SUPA-376). */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { Platform } from "react-native";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { PhonesAnswer } from "../features/notifications/alerts/phoneAlerts";
import { AlertScreen, LOADS_WITHIN_MS } from "../features/notifications/alerts/AlertScreen";
import { NotificationSettings } from "../features/notifications/NotificationSettings.tsx";
import { CHECK_AGAIN_MS } from "../features/notifications/alerts/useAlertsRow";

const ID = "0123456789abcdef0123456789abcdef";
const mockAsk = jest.fn<(body: Record<string, string>) => Promise<PhonesAnswer>>();
const mockReplace = jest.fn();
let mockFlag: boolean | undefined = true;
let mockLoaded = true;
let mockAllowed = { allowed: true, canAskAgain: false };
jest.mock("../features/flags/useFlag", () => ({ useFlagOnceKnown: () => mockFlag, useFlagOrDefaultWhereConnected: () => false }));
jest.mock("../features/notifications/device", () => ({ enableNotifications: jest.fn() }));
jest.mock("../features/notifications/alerts/useAskPhones", () => ({ useAskPhones: () => (mockLoaded ? mockAsk : null) }));
jest.mock("../features/notifications/alerts/phone", () => ({
  thisPhone: { permission: async () => mockAllowed, request: async () => mockAllowed, address: async () => "ExponentPushToken[made-up-phone]", kept: async () => ({ address: "ExponentPushToken[made-up-phone]" }), keep: async () => {}, quiet: async () => {} },
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
const mockRouter = { replace: mockReplace };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter, usePathname: () => "/" }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const originalOS = Platform.OS;
let host: HTMLElement;
let root: Root;
const setOS = (value: string) => Object.defineProperty(Platform, "OS", { configurable: true, value });
const saved = (value: boolean): PhonesAnswer => ({ status: 200, body: { saved: value } });
const found = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement | null;
const draw = (what: Parameters<Root["render"]>[0]) => act(async () => root.render(what));
const press = (id: string) => act(async () => found(id)!.click());
const greyed = (id: string) => found(id)!.getAttribute("aria-disabled") === "true" || found(id)!.disabled;

beforeEach(() => {
  mockLoaded = true;
  setOS("ios");
  mockFlag = true;
  mockAllowed = { allowed: true, canAskAgain: false };
  mockAsk.mockReset();
  mockReplace.mockReset();
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  setOS(originalOS);
});

test("while it is checking the value is blank and the button greyed, and it asks again", async () => {
  jest.useFakeTimers();
  try {
    mockAsk.mockResolvedValue(null);
    await draw(createElement(NotificationSettings));
    expect(found("alerts-state")).toBeNull();
    expect(greyed("alerts-turn-on")).toBe(true);
    mockAsk.mockResolvedValue(saved(true));
    await act(async () => void (await jest.advanceTimersByTimeAsync(CHECK_AGAIN_MS)));
    expect(found("alerts-state")!.textContent).toBe("On for this iPhone");
  } finally {
    jest.useRealTimers();
  }
});

test("off, on and off again, each only once the gateway has said so", async () => {
  mockAsk.mockResolvedValue(saved(false));
  await draw(createElement(NotificationSettings));
  expect(host.textContent).toContain("New messages");
  expect(found("alerts-state")!.textContent).toBe("Off");
  let answer: (value: PhonesAnswer) => void = () => {};
  mockAsk.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  await press("alerts-turn-on");
  expect(found("alerts-state")!.textContent).toBe("Turning on");
  expect(greyed("alerts-turn-on")).toBe(true);
  await act(async () => answer(saved(true)));
  expect(found("alerts-state")!.textContent).toBe("On for this iPhone");
  mockAsk.mockResolvedValue({ status: 200, body: { removed: true } });
  await press("alerts-turn-off");
  expect(found("alerts-state")!.textContent).toBe("Off");
});

test("a Turn off that fails keeps Turn off beside the words; a failed Turn on keeps Turn on", async () => {
  mockAsk.mockResolvedValue(saved(true));
  await draw(createElement(NotificationSettings));
  mockAsk.mockResolvedValue(null);
  await press("alerts-turn-off");
  expect(found("alerts-state")!.textContent).toBe("Didn't finish. Try again.");
  expect(found("alerts-turn-off")).not.toBeNull();
  expect(greyed("alerts-turn-off")).toBe(false);
  mockAsk.mockResolvedValue({ status: 200, body: { removed: true } });
  await press("alerts-turn-off");
  mockAsk.mockResolvedValue(null);
  await press("alerts-turn-on");
  expect(found("alerts-state")!.textContent).toBe("Didn't finish. Try again.");
  expect(found("alerts-turn-on")).not.toBeNull();
});

test("off in the iPhone's Settings offers them, and coming back asks again", async () => {
  mockAllowed = { allowed: false, canAskAgain: false };
  mockAsk.mockResolvedValue(saved(true));
  await draw(createElement(NotificationSettings));
  expect(found("alerts-state")!.textContent).toBe("Off in iPhone Settings");
  expect(found("alerts-settings")!.textContent).toBe("Open Settings");
  mockAllowed = { allowed: true, canAskAgain: false };
  await act(async () => void window.dispatchEvent(new Event("focus")));
  expect(found("alerts-state")!.textContent).toBe("On for this iPhone");
});

test("with the switch off the row is the one before; unknown and Android draw none", async () => {
  mockFlag = false;
  await draw(createElement(NotificationSettings));
  expect(found("notifications-enable")).not.toBeNull();
  expect(host.textContent).not.toContain("New messages");
  mockFlag = undefined;
  await draw(createElement(NotificationSettings));
  expect(host.textContent).toBe("");
  mockFlag = true;
  setOS("android");
  await draw(createElement(NotificationSettings));
  expect(host.textContent).toBe("");
  expect(mockAsk).not.toHaveBeenCalled();
});

test("a tapped alert is replaced by its thread", async () => {
  mockAsk.mockResolvedValue({ status: 200, body: { opens: { slug: "harbor", noteId: "doc-1", thread: "doc-1:t_8f2a", kind: "mail", path: "inbox/ada.md" } } });
  await draw(createElement(AlertScreen, { id: ID }));
  expect(mockReplace.mock.calls).toEqual([["/mail/harbor/inbox/ada.md?thread=t_8f2a"]]);
});

test("one that can't be opened says only that", async () => {
  mockAsk.mockResolvedValue({ status: 200, body: { opens: null } });
  await draw(createElement(AlertScreen, { id: ID }));
  expect(found("alert-gone")!.textContent).toContain("You don't have access to this any more");
  expect(mockReplace).not.toHaveBeenCalled();
  mockAsk.mockClear();
  await draw(createElement(AlertScreen, { id: "not-an-alert" }));
  expect(found("alert-gone")).not.toBeNull();
  expect(mockAsk).not.toHaveBeenCalled();
});

test("no answer offers another try, which can open it", async () => {
  mockAsk.mockResolvedValue(null);
  await draw(createElement(AlertScreen, { id: ID }));
  expect(found("alert-unsure")).not.toBeNull();
  mockAsk.mockResolvedValue({ status: 200, body: { opens: { slug: "harbor", noteId: "doc-1", thread: "doc-1:t_8f2a", kind: "mail", path: "inbox/ada.md" } } });
  await press("alert-again");
  expect(mockReplace).toHaveBeenCalledTimes(1);
});

test("workspaces that never load end in the same page, never a wait with nothing to press", async () => {
  jest.useFakeTimers();
  try {
    mockLoaded = false;
    await draw(createElement(AlertScreen, { id: ID }));
    expect(found("alert-opening")).not.toBeNull();
    await act(async () => void (await jest.advanceTimersByTimeAsync(LOADS_WITHIN_MS)));
    expect(found("alert-unsure")).not.toBeNull();
    // Still not loaded: Try again waits as long again, and says so again.
    await press("alert-again");
    expect(found("alert-opening")).not.toBeNull();
    await act(async () => void (await jest.advanceTimersByTimeAsync(LOADS_WITHIN_MS)));
    expect(found("alert-unsure")).not.toBeNull();
    // They load at last: it opens without a press.
    mockLoaded = true;
    mockAsk.mockResolvedValue({ status: 200, body: { opens: { slug: "harbor", noteId: "doc-1", thread: "doc-1:t_8f2a", kind: "mail", path: "inbox/ada.md" } } });
    await draw(createElement(AlertScreen, { id: ID }));
    expect(mockReplace).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});
