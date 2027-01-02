/**
 * @jest-environment node
 */
/** A phone that refuses to read the saved sign-in: the app opens all the same, and nothing is erased. */
import { beforeEach, expect, jest, test } from "@jest/globals";

let mockRead: (key: string) => Promise<string | null>;
const mockSet = jest.fn(async () => {});
const mockDelete = jest.fn(async () => {});
jest.mock("expo-secure-store", () => ({
  getItemAsync: (key: string) => mockRead(key),
  setItemAsync: () => mockSet(),
  deleteItemAsync: () => mockDelete(),
}));
const mockApp = { currentState: "active", heard: new Set<(state: string) => void>() };
jest.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return mockApp.currentState;
    },
    addEventListener: (_: string, hear: (state: string) => void) => {
      mockApp.heard.add(hear);
      return { remove: () => void mockApp.heard.delete(hear) };
    },
  },
}));
import { nativeStorage, SIGN_IN_AGAIN_MOST_MS, SIGN_IN_AGAIN_MS } from "../features/auth/signInStorage";

const KEY = "__convexAuthJWT_httpsexampledeploymentconvexcloud";
const refused = async () => {
  throw new Error("A required entitlement isn't present.");
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockApp.currentState = "active";
  mockApp.heard.clear();
});

test("a keychain that goes on refusing is asked again, further apart, and never counts as signed out", async () => {
  const asked = jest.fn(refused);
  mockRead = asked;
  let answer: string | null | undefined;
  void Promise.resolve(nativeStorage.getItem(KEY)).then((read) => void (answer = read ?? null));
  await jest.advanceTimersByTimeAsync(60_000);
  expect(answer).toBeUndefined();
  expect(asked.mock.calls.length).toBeGreaterThan(10);
  expect(asked.mock.calls.length).toBeLessThan(20);
  mockRead = async () => null;
  await jest.advanceTimersByTimeAsync(SIGN_IN_AGAIN_MOST_MS);
  expect(answer).toBeNull();
  expect(mockSet).not.toHaveBeenCalled();
  expect(mockDelete).not.toHaveBeenCalled();
});

test("one refusal is asked again", async () => {
  mockRead = jest.fn<(key: string) => Promise<string | null>>().mockRejectedValueOnce(new Error("busy")).mockResolvedValue("token");
  const read = nativeStorage.getItem(KEY);
  await jest.advanceTimersByTimeAsync(SIGN_IN_AGAIN_MS);
  await expect(read).resolves.toBe("token");
});

test("behind the lock it waits for the phone to be opened, not for sign-in", async () => {
  mockApp.currentState = "background";
  mockRead = refused;
  let answer: string | null | undefined;
  void Promise.resolve(nativeStorage.getItem(KEY)).then((read) => void (answer = read ?? null));
  await jest.advanceTimersByTimeAsync(60_000);
  expect(answer).toBeUndefined();
  mockRead = async () => "token";
  mockApp.currentState = "active";
  for (const hear of [...mockApp.heard]) hear("active");
  await jest.advanceTimersByTimeAsync(0);
  expect(answer).toBe("token");
  expect(mockApp.heard.size).toBe(0);
});

test("a refresh token that can't be read fails, as it did", async () => {
  mockRead = refused;
  await expect(nativeStorage.getItem("__convexAuthRefreshToken_x")).rejects.toThrow();
});
