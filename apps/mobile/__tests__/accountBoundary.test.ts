/**
 * @jest-environment jsdom
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { createRoot, type Root } from "react-dom/client";
import { memoryMirrorStore, type MirrorStore } from "../features/offline/mirrorStoreCore";

let mockMirror: MirrorStore;
jest.mock("../features/offline/mirrorStore", () => ({ openMirrorStore: async () => mockMirror, mirrorSupported: () => false }));
// jsdom has no IndexedDB, and the line above also stands in for the file the page store opens it through.
jest.mock("../features/offline/pageCopyStore", () => ({ openPageCopyStore: async () => null }));
jest.mock("@supa-media/core/providers", () => ({ SupaConvexProvider: () => null }));
jest.mock("expo-secure-store", () => ({}));
jest.mock("react-native", () => ({ ...(jest.requireActual("react-native") as object), Platform: { OS: "web", select: (of: Record<string, unknown>) => of.web ?? of.default } }));

const jwt = (account: string, session = "sessionone") => `x.${btoa(JSON.stringify({ sub: `${account}|${session}`, exp: 1 }))}.x`;
const KEY = "__convexAuthJWT_httpsexampledeploymentconvexcloud";
let root: Root | null = null;
let auths = 0;
// The first load of these modules is the slow part of this file.
jest.setTimeout(60_000);
jest.spyOn(console, "log").mockImplementation(() => {});

/** Nothing here reaches a server: a connection that never opens. */
class NoSocket { readyState = 0; send() {} close() {} }
const browserSocket = globalThis.WebSocket;

/** A fresh app: module state is a tab's, so each test loads its own. */
function app() {
  jest.resetModules();
  /* eslint-disable @typescript-eslint/no-require-imports */
  const react = require("react") as typeof import("react");
  const { createRoot: makeRoot } = require("react-dom/client") as { createRoot: typeof createRoot };
  const { useAuthToken } = require("@convex-dev/auth/react") as typeof import("@convex-dev/auth/react");
  const { ConvexReactClient } = require("convex/react") as typeof import("convex/react");
  const { AccountConnection } = require("../features/auth/AccountConnection") as typeof import("../features/auth/AccountConnection");
  const account = require("../features/offline/account") as typeof import("../features/offline/account");
  const { openStore } = require("../features/offline/store") as typeof import("../features/offline/store");
  const cache = require("../features/offline/cache") as typeof import("../features/offline/cache");
  const { emptyOutbox, enqueue } = require("../features/offline/outbox") as typeof import("../features/offline/outbox");
  const forget = require("../features/offline/forget") as typeof import("../features/offline/forget");
  /* eslint-enable @typescript-eslint/no-require-imports */
  account.setCurrentAccount(null);
  const signIn = ConvexReactClient.prototype.setAuth;
  ConvexReactClient.prototype.setAuth = function (this: never, ...args: Parameters<typeof signIn>) {
    auths += 1;
    return signIn.apply(this, args);
  };
  const drawn: string[] = [];
  let mounts = 0;
  function Screen() {
    const [mine] = react.useState(() => (mounts += 1));
    useAuthToken(); // Drawn again when the sign-in changes, as the app's screens are.
    drawn.push(`${mine}:${account.currentAccount()}:${localStorage.getItem("context.lc.offline\u001fv2\u001fnote\u001fteam\u001fw1\u001fa.md") === null ? "no copy" : "a copy"}`);
    return null;
  }
  root = makeRoot(document.createElement("div"));
  root.render(react.createElement(AccountConnection, { url: "https://example-deployment.convex.cloud", unsavedChangesWarning: false, shouldHandleCode: () => false, children: react.createElement(Screen) }));
  const otherTab = (token: string | null) => {
    if (token === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, token);
    window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: token, storageArea: localStorage }));
  };
  return { account, openStore, cache, emptyOutbox, enqueue, drawn, otherTab, forget, mounts: () => mounts };
}
const wait = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));
/** Waits for the result, however long a busy machine takes. */
const until = async (met: () => boolean) => {
  for (let at = 0; at < 800 && !met(); at += 1) await wait(25);
  expect(met()).toBe(true);
};
/** The app is open as this account, its screens drawn. */
const openAs = (tab: ReturnType<typeof app>, account: string) => until(() => tab.drawn.at(-1)?.includes(`:${account}:`) === true);
const out = (tab: ReturnType<typeof app>) => until(() => tab.account.currentAccount() === null && tab.drawn.at(-1)?.includes(":null:") === true);
const LAST = "context.lc.last-account";
/** The last account is on record, so the next launch knows it. */
const recorded = (account: string) => until(() => localStorage.getItem(LAST) === account);
/** A device that will not let go of its copies. */
const stuck = () => {
  const remove = Storage.prototype.removeItem;
  let tried = 0;
  const spy = jest.spyOn(Storage.prototype, "removeItem").mockImplementation(function (this: Storage, key: string) {
    if (key.includes("\u001fnote\u001f")) {
      tried += 1;
      throw new Error("busy");
    }
    remove.call(this, key);
  });
  return { tried: () => tried, free: () => spy.mockRestore() };
};
const saveCopy = (tab: ReturnType<typeof app>) =>
  tab.cache.putNote(tab.openStore(), "team", "w1", { path: "a.md", text: "words read here", etag: "1", visibility: "team", inherited: "team", exception: false, readOnly: false } as never, Date.now());
const edit = (tab: ReturnType<typeof app>) =>
  tab.cache.putOutbox(tab.openStore(), tab.enqueue(tab.emptyOutbox("w1"), { path: "a.md", text: "words typed here", baseEtag: null, now: 1 }));
const has = (words: string) => Object.keys(localStorage).some((key) => localStorage.getItem(key)!.includes(words));

afterEach(() => {
  globalThis.WebSocket = browserSocket;
});

beforeEach(() => {
  globalThis.WebSocket = NoSocket as never;
  root?.unmount();
  root = null;
  auths = 0;
  localStorage.clear();
  mockMirror = memoryMirrorStore();
});

test("file waiting edits by account 1", async () => {
  localStorage.setItem(KEY, jwt("ana"));
  const tab = app();
  await openAs(tab, "ana");
  await saveCopy(tab);
  await edit(tab);
  tab.otherTab(null);
  await out(tab);
  expect(has("words read here")).toBe(true);
  const before = tab.drawn.length;
  tab.otherTab(jwt("bo"));
  await openAs(tab, "bo");
  expect(tab.drawn.slice(before).filter((one) => one.includes(":bo:a copy"))).toEqual([]);
  expect(has("words read here")).toBe(false);
  expect(has("words typed here")).toBe(true);
  expect((await tab.cache.getOutbox(tab.openStore(), "w1")).writes).toEqual([]);
});

test("file waiting edits by account 2", async () => {
  localStorage.setItem(KEY, jwt("ana"));
  const first = app();
  await openAs(first, "ana");
  await recorded("ana");
  await saveCopy(first);
  root!.unmount();
  localStorage.setItem(KEY, jwt("bo"));
  const second = app();
  await openAs(second, "bo");
  expect(second.drawn.filter((one) => one.includes(":bo:a copy"))).toEqual([]);
});

test("file waiting edits by account 3", async () => {
  localStorage.setItem(KEY, jwt("ana"));
  const tab = app();
  await openAs(tab, "ana");
  await saveCopy(tab);
  tab.otherTab(null);
  await out(tab);
  const mounted = tab.mounts();
  tab.otherTab(jwt("ana", "sessiontwo"));
  await openAs(tab, "ana");
  await wait(150); // Nothing is to happen, so there is nothing to wait for.
  expect(has("words read here")).toBe(true);
  expect(tab.mounts()).toBe(mounted);
});

test("file waiting edits by account 4", async () => {
  localStorage.setItem(KEY, jwt("ana"));
  const tab = app();
  await openAs(tab, "ana");
  await saveCopy(tab);
  const signedIn = auths;
  const mounted = tab.mounts();
  tab.otherTab(jwt("bo"));
  await openAs(tab, "bo");
  expect(auths).toBeGreaterThan(signedIn);
  expect(tab.mounts()).toBeGreaterThan(mounted);
  expect(tab.drawn.filter((one) => one.includes(":bo:a copy"))).toEqual([]);
});

test("file waiting edits by account 5", async () => {
  localStorage.setItem(KEY, jwt("ana"));
  const tab = app();
  await openAs(tab, "ana");
  await recorded("ana");
  await tab.forget.forgetLocalCopies();
  tab.otherTab(null);
  await out(tab);
  const mounted = tab.mounts();
  tab.otherTab(jwt("bo"));
  await openAs(tab, "bo");
  expect(tab.mounts()).toBe(mounted);
});

const seed = () => localStorage.setItem("context.lc.offline\u001fv2\u001fnote\u001fteam\u001fw1\u001fa.md", JSON.stringify({ value: { path: "a.md", text: "words read here" }, cachedAt: Date.now() }));

test("file waiting edits by account 6", async () => {
  seed();
  localStorage.setItem(KEY, jwt("ana"));
  await openAs(app(), "ana");
  await recorded("ana");
  expect(has("words read here")).toBe(true);
});

test("file waiting edits by account 7", async () => {
  seed();
  const tab = app();
  await out(tab);
  await until(() => localStorage.getItem(LAST) !== null); // It knows it is signed out.
  tab.otherTab(jwt("bo"));
  await openAs(tab, "bo");
  expect(has("words read here")).toBe(false);
});

test("file waiting edits by account 8", async () => {
  seed();
  const first = app();
  await out(first);
  await until(() => localStorage.getItem(LAST) !== null);
  root!.unmount();
  localStorage.setItem(KEY, jwt("bo"));
  const second = app();
  await openAs(second, "bo");
  expect(second.drawn.filter((one) => one.includes(":bo:a copy"))).toEqual([]);
  expect(has("words read here")).toBe(false);
});

test("file waiting edits by account 9", async () => {
  localStorage.setItem(KEY, jwt("ana"));
  const tab = app();
  await openAs(tab, "ana");
  await recorded("ana");
  await saveCopy(tab);
  const device = stuck();
  try {
    tab.otherTab(jwt("bo"));
    await until(() => device.tried() > 0);
    expect(tab.drawn.some((one) => one.includes(":bo:"))).toBe(false);
  } finally {
    device.free();
  }
  await openAs(tab, "bo");
  await recorded("bo");
  expect(tab.drawn.filter((one) => one.includes(":bo:a copy"))).toEqual([]);
  expect(has("words read here")).toBe(false);
});

test("file waiting edits by account 10", async () => {
  localStorage.setItem(KEY, jwt("ana"));
  const tab = app();
  await openAs(tab, "ana");
  await recorded("ana");
  await saveCopy(tab);
  const device = stuck();
  try {
    tab.otherTab(jwt("bo"));
    // Not locked out for good, and still owed.
    await openAs(tab, "bo");
    expect(localStorage.getItem(LAST)).not.toBe("bo");
    // What could not be cleared is not opened.
    expect(has("words read here")).toBe(true);
    expect(await tab.cache.getNote(tab.openStore(), "team", "w1", "a.md")).toBeNull();
  } finally {
    device.free();
  }
  root!.unmount();
  const next = app();
  await openAs(next, "bo");
  await recorded("bo");
  expect(next.drawn.filter((one) => one.includes(":bo:a copy"))).toEqual([]);
  expect(has("words read here")).toBe(false);
});

test("file waiting edits by account 11", async () => {
  localStorage.setItem(KEY, jwt("ana"));
  const tab = app();
  await openAs(tab, "ana");
  await recorded("ana");
  await saveCopy(tab);
  const device = stuck();
  try {
    tab.otherTab(jwt("bo"));
    await until(() => device.tried() > 0);
    root!.unmount();
  } finally {
    device.free();
  }
  localStorage.setItem(KEY, jwt("ana"));
  const next = app();
  await openAs(next, "ana");
  expect(has("words read here")).toBe(false);
});
