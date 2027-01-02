/**
 * @jest-environment node
 */
/** A start whose saved copies never answer: the app opens all the same. */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { memoryStore } from "../features/offline/memory";

type Roots = () => Promise<{ scope: string; workspaceId: string }[]>;
let mockRoots: Roots;
let mockOpen: () => Promise<{ roots: Roots } | null>;
const mockKept = memoryStore();
let mockKv: Partial<typeof mockKept>;
jest.mock("../features/offline/store", () => ({ openStore: () => ({ ...mockKept, ...mockKv }) }));
jest.mock("../features/offline/mirrorStore", () => ({ openMirrorStore: () => mockOpen(), mirrorSupported: () => true }));

const never = () => new Promise<never>(() => {});
/* eslint-disable-next-line @typescript-eslint/no-require-imports -- a fresh start for each test. */
const fresh = () => require("../features/offline/lastAccount") as typeof import("../features/offline/lastAccount");

beforeEach(() => {
  jest.resetModules();
  jest.useFakeTimers();
  mockKv = {};
  mockRoots = async () => [];
  mockOpen = async () => ({ roots: mockRoots });
});
afterEach(() => {
  jest.useRealTimers();
});

test.each([
  ["never opens", () => void (mockOpen = never)],
  ["opens and never lists", () => void (mockRoots = never)],
  ["lists, beside a list of keys that never comes,", () => void (mockKv = { keys: never })],
])("a store that %s counts as copies in nobody's name, after the wait", async (_, stuck) => {
  stuck();
  const { readLastAccount, heldLastAccount, SAVED_COPIES_WAIT_MS } = fresh();
  const read = readLastAccount();
  await jest.advanceTimersByTimeAsync(SAVED_COPIES_WAIT_MS - 1);
  expect(heldLastAccount()).toBeNull();
  await jest.advanceTimersByTimeAsync(1);
  await expect(read).resolves.toEqual({ known: false });
  expect(heldLastAccount()).toEqual({ known: false });
});

test("a store that answers is believed, and leaves no timer behind", async () => {
  const { readLastAccount } = fresh();
  await expect(readLastAccount()).resolves.toEqual({ known: true, account: null });
  expect(jest.getTimerCount()).toBe(0);
});

test("an answer after the wait changes nothing", async () => {
  let answer = (_: { scope: string; workspaceId: string }[]) => {};
  mockRoots = () => new Promise((resolve) => void (answer = resolve));
  const { readLastAccount, heldLastAccount, SAVED_COPIES_WAIT_MS } = fresh();
  const read = readLastAccount();
  await jest.advanceTimersByTimeAsync(SAVED_COPIES_WAIT_MS);
  await read;
  answer([]);
  await jest.advanceTimersByTimeAsync(0);
  expect(heldLastAccount()).toEqual({ known: false });
});
