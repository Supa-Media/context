/** @jest-environment jsdom */
/** Nobody signed in on an iPhone: no alert shows there, even if our server never heard the sign-out (SUPA-376). */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { Platform } from "react-native";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AlertTaps } from "../features/notifications/alerts/AlertTaps.tsx";

let mockAuth = { isAuthenticated: false, isLoading: true };
const mockQuiet = jest.fn(async () => {});
jest.mock("convex/react", () => ({ useConvexAuth: () => mockAuth }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: () => {} }), useRootNavigationState: () => ({ key: "root" }) }));
jest.mock("expo-notifications", () => ({ useLastNotificationResponse: () => null, unregisterForNotificationsAsync: () => mockQuiet() }));
jest.mock("expo-constants", () => ({ __esModule: true, default: {} }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const originalOS = Platform.OS;
let root: Root;
const draw = (auth: typeof mockAuth) => ((mockAuth = auth), act(async () => root.render(createElement(AlertTaps))));
beforeEach(() => {
  Object.defineProperty(Platform, "OS", { configurable: true, value: "ios" });
  mockQuiet.mockClear();
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  Object.defineProperty(Platform, "OS", { configurable: true, value: originalOS });
});

test("signing out, or opening signed out, quiets the phone; signed in or not known yet leaves it", async () => {
  await draw({ isAuthenticated: false, isLoading: true });
  await draw({ isAuthenticated: true, isLoading: false });
  expect(mockQuiet).not.toHaveBeenCalled();
  await draw({ isAuthenticated: false, isLoading: false });
  expect(mockQuiet).toHaveBeenCalledTimes(1);
});

test("an iPhone that refuses is no error", async () => {
  mockQuiet.mockRejectedValueOnce(new Error("no"));
  await draw({ isAuthenticated: false, isLoading: false });
  expect(mockQuiet).toHaveBeenCalledTimes(1);
});
