import { beforeEach, expect, jest, test } from "@jest/globals";
import { openPhoneDatabase } from "../features/offline/phoneDatabase";

const mockCalls: [string, string][] = [];
let mockFailures = 0;

jest.mock("expo-modules-core", () => ({ requireOptionalNativeModule: () => ({}) }));
jest.mock("expo-sqlite", () => ({
  openDatabaseAsync: async (file: string) => {
    mockCalls.push(["open", file]);
    if (mockFailures-- > 0) throw new Error("Error code 26: file is not a database");
    return {
      getAllAsync: async () => [{ ok: 1 }],
      closeAsync: async () => { mockCalls.push(["close", file]); },
    };
  },
  deleteDatabaseAsync: async (file: string) => {
    mockCalls.push(["delete", file]);
  },
}));

beforeEach(() => { mockCalls.length = 0; });

test("an unreadable copy is deleted and the same file opened once more", async () => {
  mockFailures = 1;
  const driver = await openPhoneDatabase();
  const file = mockCalls[0]![1];
  expect(mockCalls).toEqual([["open", file], ["delete", file], ["open", file]]);
  expect(driver).not.toBeNull();
});

test("a second failure falls back to files without another opening", async () => {
  mockFailures = 2;
  expect(await openPhoneDatabase()).toBeNull();
  expect(mockCalls.map(([op]) => op)).toEqual(["open", "delete", "open"]);
});

test("an error during setup closes the handle before replacing the damaged file", async () => {
  mockFailures = 0;
  let attempts = 0;
  const result = await openPhoneDatabase(async () => {
    if (++attempts === 1) throw new Error("Error code \x0b: database disk image is malformed");
    return "ready";
  });
  expect(result).toBe("ready");
  expect(mockCalls.map(([op]) => op)).toEqual(["open", "close", "delete", "open"]);
});
