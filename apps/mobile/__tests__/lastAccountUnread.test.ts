/**
 * @jest-environment jsdom
 */
/** A start at which the device's record of its last account cannot be read. */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import type { Root } from "react-dom/client";

const LAST = "context.lc.last-account";
/** The phone's own storage, and whether it refuses to read the record or to remove a note. */
let mockHeld = new Map<string, string>();
let mockUnread = false;
let mockStuck = false;
jest.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: {
    getItem: async (key: string) => {
      if (mockUnread && key === "context.lc.last-account") throw new Error("busy");
      return mockHeld.get(key) ?? null;
    },
    setItem: async (key: string, value: string) => void mockHeld.set(key, value),
    removeItem: async (key: string) => {
      if (mockStuck && key.includes("\u001fnote\u001f")) throw new Error("busy");
      mockHeld.delete(key);
    },
    getAllKeys: async () => [...mockHeld.keys()],
  },
}));
// The phone's store, by its own path: the suite resolves the web one first.
jest.mock("../features/offline/store", () => jest.requireActual("../features/offline/store.ts"));
jest.mock("../features/offline/mirrorStore", () => ({ openMirrorStore: async () => null, mirrorSupported: () => true }));
jest.mock("@supa-media/core/providers", () => ({ SupaConvexProvider: () => null }));
jest.mock("expo-secure-store", () => ({}));
jest.mock("react-native", () => ({ ...(jest.requireActual("react-native") as object), Platform: { OS: "web", select: (of: Record<string, unknown>) => of.web ?? of.default } }));

jest.setTimeout(60_000);
jest.spyOn(console, "log").mockImplementation(() => {});
jest.spyOn(console, "warn").mockImplementation(() => {});

const now = Math.floor(Date.now() / 1000);
const jwt = (account: string) => `x.${btoa(JSON.stringify({ sub: `${account}|s`, iat: now, exp: now + 3600 }))}.x`;
const KEY = "__convexAuthJWT_httpsexampledeploymentconvexcloud";
const wait = (ms = 25) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (met: () => boolean) => {
  for (let at = 0; at < 800 && !met(); at += 1) await wait();
  expect(met()).toBe(true);
};

/** Nothing here reaches a server: a connection that never opens. */
class NoSocket {
  readyState = 0;
  send() {}
  close() {}
}
const browserSocket = globalThis.WebSocket;
let root: Root | null = null;

function start() {
  root?.unmount();
  jest.resetModules();
  /* eslint-disable @typescript-eslint/no-require-imports */
  const react = require("react") as typeof import("react");
  const { createRoot } = require("react-dom/client") as typeof import("react-dom/client");
  const { useAuthToken } = require("@convex-dev/auth/react") as typeof import("@convex-dev/auth/react");
  const { AccountConnection } = require("../features/auth/AccountConnection") as typeof import("../features/auth/AccountConnection");
  const { currentAccount } = require("../features/offline/account") as typeof import("../features/offline/account");
  const { openStore } = require("../features/offline/store") as typeof import("../features/offline/store");
  const cache = require("../features/offline/cache") as typeof import("../features/offline/cache");
  const pages = require("../features/console/files/folderPage/pageCache") as typeof import("../features/console/files/folderPage/pageCache");
  /* eslint-enable @typescript-eslint/no-require-imports */
  let drawnFor: string | null | undefined;
  const source = {} as Parameters<typeof pages.rememberBody>[0];
  function Screen() {
    useAuthToken();
    drawnFor = currentAccount();
    return null;
  }
  root = createRoot(document.createElement("div"));
  root.render(react.createElement(AccountConnection, { url: "https://example-deployment.convex.cloud", unsavedChangesWarning: false, shouldHandleCode: () => false, children: react.createElement(Screen) }));
  return {
    openedFor: async (account: string | null) => {
      await until(() => drawnFor === account && currentAccount() === account);
      await wait(100); // What it records of this start, it has recorded.
    },
    signIn: (account: string) => {
      localStorage.setItem(KEY, jwt(account));
      window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: jwt(account), storageArea: localStorage }));
    },
    keep: (text: string) =>
      cache.putNote(openStore(), "team", "w1", { path: "a.md", text, etag: "1", visibility: "team", inherited: "team", exception: false, readOnly: false } as never, Date.now()),
    copy: async () => (await cache.getNote(openStore(), "team", "w1", "a.md"))?.value.text ?? null,
    rememberPage: (text: string) => pages.rememberBody(source, "a.md", { kind: "text", text }),
    page: () => pages.cachedBody(source, "a.md"),
  };
}
const kept = (words: string) => [...mockHeld.values()].some((value) => value.includes(words));

beforeEach(async () => {
  globalThis.WebSocket = NoSocket as never;
  localStorage.clear();
  mockHeld = new Map();
  mockUnread = false;
  mockStuck = false;
  localStorage.setItem(KEY, jwt("ana"));
  const first = start();
  await first.openedFor("ana");
  expect(mockHeld.get(LAST)).toBe("ana");
  await first.keep("first words");
  expect(await first.copy()).toBe("first words");
});

test("a replacement clears the previous account's in-memory page when the record cannot be read", async () => {
  mockUnread = true;
  const unread = start();
  await unread.openedFor("ana");
  unread.rememberPage("private words");
  expect(unread.page()).toEqual({ kind: "text", text: "private words" });

  unread.signIn("bo");
  await unread.openedFor("bo");
  expect(unread.page()).toBeUndefined();
});
afterEach(() => {
  root?.unmount();
  root = null;
  globalThis.WebSocket = browserSocket;
});

test("a clean-up is owed and the record cannot be read", async () => {
  mockStuck = true;
  localStorage.setItem(KEY, jwt("bo"));
  await start().openedFor("bo");
  const mark = mockHeld.get(LAST);
  expect(mark).not.toBe("bo");

  mockUnread = true;
  const unread = start();
  await unread.openedFor("bo");
  expect(await unread.copy()).toBeNull();
  await unread.keep("second words");
  expect(kept("second words")).toBe(false);
  expect(mockHeld.get(LAST)).toBe(mark);

  mockUnread = false;
  mockStuck = false;
  const cleared = start();
  await cleared.openedFor("bo");
  expect(await cleared.copy()).toBeNull();
  expect(kept("first words")).toBe(false);
  expect(mockHeld.get(LAST)).toBe("bo");
});

test("the same account, and the record cannot be read: its copies are back at the next start", async () => {
  mockUnread = true;
  const unread = start();
  await unread.openedFor("ana");
  expect(await unread.copy()).toBeNull();
  expect(mockHeld.get(LAST)).toBe("ana");

  mockUnread = false;
  const next = start();
  await next.openedFor("ana");
  expect(await next.copy()).toBe("first words");
});

test("signed out, and the record cannot be read: it is left alone until a sign-in clears the copies", async () => {
  mockUnread = true;
  localStorage.removeItem(KEY);
  const unread = start();
  await unread.openedFor(null);
  expect(mockHeld.get(LAST)).toBe("ana");
  unread.signIn("bo");
  await unread.openedFor("bo");
  expect(kept("first words")).toBe(false);
  expect(mockHeld.get(LAST)).toBe("bo");
  // The clean-up is done, so the device keeps copies again.
  await unread.keep("second words");
  expect(await unread.copy()).toBe("second words");
});
