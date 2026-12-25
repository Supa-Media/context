/** @jest-environment jsdom */
/**
 * An iPhone that changes hands with its sign-out never heard (SUPA-376), with Expo's own module faked: quiet while nobody
 * is signed in, and freed by whoever signs in next, whether or not alerts are on for them.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { Platform } from "react-native";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AlertsHost } from "../features/notifications/alerts/AlertsHost.tsx";
import { AlertTaps } from "../features/notifications/alerts/AlertTaps.tsx";

const ADDRESS = "ExponentPushToken[made-up-phone]";
const KEY = "context.phone-alerts.kept";
let mockAuth = { isAuthenticated: false, isLoading: true };
let mockFlag = false;
let mockAsk: ((body: Record<string, string>) => Promise<unknown>) | null = null;
const mockStore = new Map<string, string>();
const mockExpo = { unregister: jest.fn(async () => {}), auto: jest.fn(async (_: boolean) => {}), address: jest.fn(async () => ({ data: "ExponentPushToken[made-up-phone]" })) };
jest.mock("convex/react", () => ({ useConvexAuth: () => mockAuth }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: () => {} }), useRootNavigationState: () => ({ key: "root" }), usePathname: () => "/", useGlobalSearchParams: () => ({}) }));
jest.mock("expo-notifications", () => ({
  useLastNotificationResponse: () => null,
  unregisterForNotificationsAsync: () => mockExpo.unregister(),
  setAutoServerRegistrationEnabledAsync: (on: boolean) => mockExpo.auto(on),
  getExpoPushTokenAsync: () => mockExpo.address(),
  getPermissionsAsync: async () => ({ granted: true, canAskAgain: false }),
  setNotificationHandler: () => {},
}));
jest.mock("expo-constants", () => ({ __esModule: true, default: { expoConfig: { extra: { eas: { projectId: "made-up" } } } } }));
jest.mock("../features/offline/store", () => ({
  openStore: () => ({ get: async (key: string) => mockStore.get(key) ?? null, set: async (key: string, value: string) => void mockStore.set(key, value), remove: async (key: string) => void mockStore.delete(key) }),
}));
jest.mock("@react-native-async-storage/async-storage", () => ({ __esModule: true, default: { getItem: async (key: string) => mockStore.get(key) ?? null } }));
jest.mock("expo-modules-core", () => ({ requireOptionalNativeModule: () => null }));
jest.mock("../features/flags/useFlag", () => ({ useFlagWhereConnected: () => mockFlag }));
jest.mock("../features/notifications/alerts/useAskPhones", () => ({ useAskPhones: () => mockAsk }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const originalOS = Platform.OS;
let root: Root;
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))));
const draw = async (auth: typeof mockAuth) => {
  mockAuth = auth;
  await act(async () => root.render(createElement(AlertTaps)));
  await settle();
};
beforeEach(() => {
  Object.defineProperty(Platform, "OS", { configurable: true, value: "ios" });
  mockStore.clear();
  mockFlag = false;
  mockAsk = null;
  for (const each of Object.values(mockExpo)) each.mockClear();
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  Object.defineProperty(Platform, "OS", { configurable: true, value: originalOS });
});

test("signing out, or opening signed out, quiets the phone; signed in or not known yet leaves it", async () => {
  mockStore.set(KEY, JSON.stringify({ address: ADDRESS }));
  await draw({ isAuthenticated: false, isLoading: true });
  await draw({ isAuthenticated: true, isLoading: false });
  expect(mockExpo.unregister).not.toHaveBeenCalled();
  await draw({ isAuthenticated: false, isLoading: false });
  expect(mockExpo.unregister).toHaveBeenCalled();
  // Expo's library would register it again at the next start.
  expect(mockExpo.auto.mock.calls.every(([on]) => on === false)).toBe(true);
  expect(mockExpo.auto).toHaveBeenCalled();
  expect(JSON.parse(mockStore.get(KEY)!)).toEqual({ address: ADDRESS, left: true });
});

test("one that refuses doesn't stop the other", async () => {
  mockExpo.auto.mockRejectedValue(new Error("no"));
  await draw({ isAuthenticated: false, isLoading: false });
  expect(mockExpo.unregister).toHaveBeenCalled();
  mockExpo.auto.mockReset();
  mockExpo.auto.mockImplementation(async () => {});
});

test("the next person frees the phone with alerts off for them, and gives Expo nothing", async () => {
  mockStore.set(KEY, JSON.stringify({ address: ADDRESS, left: true }));
  const ask = jest.fn(async (_: Record<string, string>) => ({ status: 200, body: { removed: true } }));
  mockAsk = ask;
  await act(async () => root.render(createElement(AlertsHost)));
  await settle();
  expect(ask.mock.calls).toEqual([[{ remove: ADDRESS }]]);
  expect(mockStore.has(KEY)).toBe(false);
  expect(mockExpo.address).not.toHaveBeenCalled();
});

test("alerts on for a person who never pressed Turn on gives Expo nothing either", async () => {
  mockFlag = true;
  const ask = jest.fn(async (_: Record<string, string>) => ({ status: 200, body: { saved: true } }));
  mockAsk = ask;
  await act(async () => root.render(createElement(AlertsHost)));
  await settle();
  expect(ask).not.toHaveBeenCalled();
  expect(mockExpo.address).not.toHaveBeenCalled();
});
