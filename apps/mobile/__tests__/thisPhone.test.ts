/** This iPhone's half of alerts, against Expo's library and the phone's storage (SUPA-376). */
import { beforeEach, expect, jest, test } from "@jest/globals";
import { thisPhone } from "../features/notifications/alerts/phone";

const mockCalls: unknown[][] = [];
let mockFails: string[] = [];
let mockStored: () => Promise<string | null> = async () => null;
const mockStep = (name: string) => async (...args: unknown[]) => {
  mockCalls.push([name, ...args]);
  if (mockFails.includes(name)) throw new Error(name);
};
jest.mock("expo-constants", () => ({ __esModule: true, default: {} }));
jest.mock("expo-notifications", () => ({
  setAutoServerRegistrationEnabledAsync: (on: boolean) => mockStep("library")(on),
  unregisterForNotificationsAsync: () => mockStep("unregister")(),
}));
jest.mock("expo-modules-core", () => ({
  requireOptionalNativeModule: (name: string) => (name === "NotificationsServerRegistrationModule" ? { setRegistrationInfoAsync: (info: unknown) => mockStep("native")(info) } : null),
}));
jest.mock("@react-native-async-storage/async-storage", () => ({ __esModule: true, default: { getItem: async () => await mockStored() } }));

beforeEach(() => {
  mockCalls.length = 0;
  mockFails = [];
});

test("quiet hands the iPhone text that Expo's library reads as off, never null, which it refuses", async () => {
  await thisPhone.quiet();
  const info = mockCalls.find(([name]) => name === "native")![1];
  expect(typeof info).toBe("string");
  expect(JSON.parse(info as string)).toEqual({ isEnabled: false });
});

test("each step of quiet is tried whatever the others do", async () => {
  mockFails = ["library", "native", "unregister"];
  await thisPhone.quiet();
  expect(mockCalls.map(([name]) => name)).toEqual(["library", "native", "unregister"]);
});

test("a read of what was kept that fails is a failure, never nothing kept", async () => {
  mockStored = async () => {
    throw new Error("storage");
  };
  await expect(thisPhone.kept()).rejects.toThrow("storage");
  mockStored = async () => null;
  expect(await thisPhone.kept()).toBeNull();
  mockStored = async () => JSON.stringify({ address: "ExponentPushToken[made-up-phone]", left: true });
  expect(await thisPhone.kept()).toEqual({ address: "ExponentPushToken[made-up-phone]", left: true });
});
