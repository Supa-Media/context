/**
 * @jest-environment jsdom
 *
 * Notifications is on the Settings list on an iPhone (SUPA-376), not only low on Profile, where its owner couldn't find it.
 *
 * SABOTAGE: drop `notifications` from `SettingsOverlay`'s `shown` and the first test fails; drop the `iPhoneOnly` check
 * in `settingsSectionsFor` and the second does.
 */
import { afterEach, expect, jest, test } from "@jest/globals";

jest.mock("convex/react", () => ({
  useAction: () => async () => undefined,
  useMutation: () => async () => undefined,
  useConvexAuth: () => ({ isAuthenticated: false, isLoading: false }),
  useConvex: () => undefined,
  useQuery: () => undefined,
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("../features/flags/useFlag", () => ({
  ...(jest.requireActual("../features/flags/useFlag") as object),
  useFlagOnceKnown: () => true,
}));
// Jest picks the web's half, which draws nothing.
jest.mock("../features/notifications/NotificationSettings", () => jest.requireActual("../features/notifications/NotificationSettings.tsx"));
jest.mock("../features/notifications/device", () => ({ enableNotifications: jest.fn() }));
jest.mock("../features/notifications/alerts/phone", () => ({ thisPhone: {} }));
jest.mock("../features/notifications/alerts/useAskPhones", () => ({ useAskPhones: () => null }));
jest.mock("../features/notifications/alerts/useAlertsRow", () => ({ useAlertsRow: () => ({ state: "off", turnOn: () => {}, turnOff: () => {} }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { Platform } from "react-native";
import { SettingsOverlay } from "../features/console/settings/SettingsOverlay";
import type { SettingsSectionKey } from "../features/console/settings/sections";
import type { ConsoleData } from "../features/console/types";
import { useDemoConsoleData } from "../features/console/useDemoConsoleData";

const originalOS = Platform.OS;
const setOS = (value: string) => Object.defineProperty(Platform, "OS", { configurable: true, value });
let unmount = () => {};
afterEach(() => {
  unmount();
  setOS(originalOS);
  document.body.innerHTML = "";
});

/** Settings opened on its list, with made-up data; `demo` as the landing page's copy has it. */
function openSettings(os: string, demo = false) {
  setOS(os);
  function Settings() {
    const data = { ...useDemoConsoleData(), demo } as ConsoleData;
    const [section, setSection] = useState<SettingsSectionKey>("workspace");
    return createElement(SettingsOverlay, { data, section, onSelect: setSection, onDismiss: () => {}, startOnList: true });
  }
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  act(() => root.render(createElement(Settings)));
  unmount = () => act(() => root.unmount());
}
const found = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;

test("on an iPhone the list has Notifications, and its page has Turn on under one heading", () => {
  openSettings("ios");
  const row = found("settings-section-notifications");
  expect(row?.textContent).toContain("Notifications");
  act(() => row!.click());
  expect(found("alerts-turn-on")).not.toBeNull();
  expect(found("settings-pane")!.textContent!.match(/Notifications/g)).toHaveLength(1);
});

test("nowhere else: no alerts are sent to Android or the web, and the demo has no phone", () => {
  for (const [os, demo] of [["android", false], ["web", false], ["ios", true]] as const) {
    openSettings(os, demo);
    expect(found("settings-section-profile")).not.toBeNull();
    expect(found("settings-section-notifications")).toBeNull();
    unmount();
  }
  unmount = () => {};
});
