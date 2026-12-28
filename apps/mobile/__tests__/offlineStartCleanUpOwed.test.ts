/**
 * @jest-environment jsdom
 */
/** A start on a device whose clean-up of saved copies is still owed. */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { Root } from "react-dom/client";
import { memoryStore, type KeyValueStore } from "../features/offline/memory";
import type { MirrorStore } from "../features/offline/mirrorStoreCore";

let mockMirror: MirrorStore;
jest.mock("../features/offline/mirrorStore", () => ({ openMirrorStore: async () => mockMirror, mirrorSupported: () => true }));
let mockDesktop = false;
jest.mock("../features/offline/opensFromDevice", () => ({ opensFromDevice: () => mockDesktop }));
jest.mock("@supa-media/core/providers", () => ({ SupaConvexProvider: () => null }));
jest.mock("expo-secure-store", () => ({}));
jest.mock("react-native", () => ({ ...(jest.requireActual("react-native") as object), Platform: { OS: "web", select: (of: Record<string, unknown>) => of.web ?? of.default } }));

jest.setTimeout(120_000);
jest.spyOn(console, "log").mockImplementation(() => {});
jest.spyOn(console, "warn").mockImplementation(() => {});

const now = Math.floor(Date.now() / 1000);
const jwt = (account: string) => `x.${btoa(JSON.stringify({ sub: `${account}|s`, iat: now, exp: now + 3600 }))}.x`;
const KEY = "__convexAuthJWT_httpsexampledeploymentconvexcloud";
const LAST = "context.lc.last-account";
const wait = (ms = 25) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (met: () => boolean) => {
  for (let at = 0; at < 1200 && !met(); at += 1) await wait();
  expect(met()).toBe(true);
};

const WS = "wShared";
const PATH = "projects/plan.md";
const PICTURE = "paste-0123456789abcdef.png";
/** Nothing here reaches a server: a connection that never opens. */
class NoSocket {
  readyState = 0;
  send() {}
  close() {}
}
const browserSocket = globalThis.WebSocket;
let root: Root | null = null;
let disk: KeyValueStore;
/** Whether the device refuses to delete: what it keeps beside `localStorage`, and in it. */
let refuses = false;
const removeItem = Storage.prototype.removeItem;
const onDevice = async (words: string) => {
  const kept = await Promise.all((await disk.keys()).map((key) => disk.get(key)));
  return [...kept, ...Object.keys(localStorage).map((key) => localStorage.getItem(key))].some((value) => value?.includes(words));
};

function start() {
  root?.unmount();
  jest.resetModules();
  /* eslint-disable @typescript-eslint/no-require-imports */
  const react = require("react") as typeof import("react");
  const { createRoot } = require("react-dom/client") as typeof import("react-dom/client");
  const { AccountConnection } = require("../features/auth/AccountConnection") as typeof import("../features/auth/AccountConnection");
  const { useRememberedContexts } = require("../features/offline/useRememberedContexts") as typeof import("../features/offline/useRememberedContexts");
  const { useOfflineNotes } = require("../features/offline/useOfflineNotes") as typeof import("../features/offline/useOfflineNotes");
  const { useDeviceSearch } = require("../features/offline/useDeviceSearch") as typeof import("../features/offline/useDeviceSearch");
  const { kvMirrorStore } = require("../features/offline/mirrorStoreCore") as typeof import("../features/offline/mirrorStoreCore");
  mockMirror = kvMirrorStore(disk, "indexeddb");
  const mirror = require("../features/offline/mirror") as typeof import("../features/offline/mirror");
  const cache = require("../features/offline/cache") as typeof import("../features/offline/cache");
  const pictures = require("../features/offline/devicePictures") as typeof import("../features/offline/devicePictures");
  const place = require("../features/console/lastPlace") as typeof import("../features/console/lastPlace");
  const outbox = require("../features/offline/outbox") as typeof import("../features/offline/outbox");
  const { openStore } = require("../features/offline/store") as typeof import("../features/offline/store");
  const { currentEpoch } = require("../features/offline/epoch") as typeof import("../features/offline/epoch");
  const { currentAccount } = require("../features/offline/account") as typeof import("../features/offline/account");
  const { forgetLocalCopies } = require("../features/offline/forget") as typeof import("../features/offline/forget");
  /* eslint-enable @typescript-eslint/no-require-imports */
  let notes: ReturnType<typeof useOfflineNotes> | null = null;
  let search: ReturnType<typeof useDeviceSearch> = null;
  const lists = new Set<string>();
  let drawnFor: string | null = null;
  function Screen() {
    drawnFor = currentAccount();
    for (const context of useRememberedContexts(undefined) ?? []) lists.add(context.workspaceId);
    notes = useOfflineNotes({ workspaceId: WS, tier: "private", write: (async () => ({ kind: "offline" })) as never });
    search = useDeviceSearch(WS, "owner");
    return null;
  }
  root = createRoot(document.createElement("div"));
  root.render(react.createElement(AccountConnection, { url: "https://example-deployment.convex.cloud", unsavedChangesWarning: false, shouldHandleCode: () => false, children: react.createElement(Screen) }));

  const type = (path: string, text: string) => cache.getOutbox(openStore(), WS).then((box) => cache.putOutbox(openStore(), outbox.enqueue(box, { path, text, baseEtag: null, now: 1 })));
  return {
    forgetLocalCopies,
    /** Drawn for this account, and not only while the sign-in is still being read. */
    openedFor: (account: string) => until(() => notes !== null && drawnFor === account && currentAccount() === account),
    typed: async () => (await cache.getOutbox(openStore(), WS)).writes.map((write) => write.text),
    type,
    /** Everything the app keeps of what somebody read here, in every place it keeps it. */
    keep: async (words: string) => {
      const note = { path: PATH, text: words, etag: "v1", visibility: "private", inherited: "private", exception: false, readOnly: false } as never;
      const store = openStore();
      await cache.rememberContexts(store, [{ workspaceId: WS, slug: "shared", displayName: "Shared", kind: "shared", role: "owner" }], Date.now());
      await cache.putNote(store, "private", WS, note, Date.now());
      await place.rememberPlace(store, { slug: "shared", note: PATH });
      await mirror.putMirroredNotes(mockMirror, currentEpoch(), "private", WS, [note], mirror.NOTHING_NEEDED, Date.now());
      await pictures.keepPicture(mockMirror, currentEpoch(), "private", WS, { leaf: PICTURE, src: "data:image/png;base64,AAAA" }, Date.now());
    },
    deviceFirst: () => notes!.deviceFirst,
    /** Everything this start lists or opens, as the app's own screens ask for it. */
    shows: async () => {
      await wait(400);
      const found = [
        ...lists,
        (await notes!.cachedNote(PATH))?.value.text,
        (await notes!.instantCopy(PATH))?.value.text,
        (await notes!.ancestorFor(PATH, "v1"))?.text,
        (await cache.getNote(openStore(), "private", WS, PATH))?.value.text,
        ...[...((await notes!.cachedTree(WS))?.value.keys() ?? [])].map((folder) => `listed: ${folder}`),
        ...(await openStore().keys()).filter((key) => key.includes(PATH)),
        (await place.recallPlace(openStore()))?.note,
        (await notes!.devicePicture(PICTURE)) === null ? null : PICTURE,
        ...((await search!("words"))?.hits ?? []).map((hit) => hit.path),
      ];
      return found.filter((one) => one !== undefined && one !== null);
    },
  };
}

beforeEach(() => {
  globalThis.WebSocket = NoSocket as never;
  refuses = false;
  Storage.prototype.removeItem = function (this: Storage, key: string) {
    if (refuses && !key.includes("\u001foutbox\u001f") && key.startsWith("context.lc.") && key !== "context.lc.probe") throw new Error("busy");
    removeItem.call(this, key);
  };
  localStorage.clear();
  const held = memoryStore();
  disk = { ...held, remove: async (key) => (refuses ? Promise.reject(new Error("busy")) : held.remove(key)) };
});
afterEach(() => {
  root?.unmount();
  root = null;
  globalThis.WebSocket = browserSocket;
  Storage.prototype.removeItem = removeItem;
  Reflect.deleteProperty(window.navigator, "onLine");
});

for (const [name, desktop, online] of [["offline", false, false], ["desktop, online", true, true], ["phone, online", false, true]] as const) {
  test(`a clean-up still owed: ${name}`, async () => {
    mockDesktop = desktop;
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => online });

    localStorage.setItem(KEY, jwt("ana"));
    const first = start();
    await first.openedFor("ana");
    await until(() => localStorage.getItem(LAST) === "ana");
    await first.keep("first words");
    await first.type(PATH, "first typing");
    // It is all there to be shown.
    expect(await first.shows()).toEqual(expect.arrayContaining(["first words", PATH, "listed: projects", PICTURE]));

    refuses = true;
    localStorage.setItem(KEY, jwt("bo"));
    // Twice: it is still owed after a restart.
    for (const typing of ["second typing", "third typing"]) {
      const owed = start();
      await owed.openedFor("bo");
      expect(await onDevice("first words")).toBe(true);
      expect(owed.deviceFirst()).toBe(false); // The server answers first, as for a device with no copies.
      expect(await owed.shows()).toEqual([]);
      expect(await owed.typed()).not.toContain("first typing");
      // The app works: typing is kept. No saved copy is added.
      await owed.type(`${typing}.md`, typing);
      expect(await owed.typed()).toContain(typing);
      await owed.keep("second words");
      expect(await owed.shows()).toEqual([]);
      expect(localStorage.getItem(LAST)).not.toBe("bo");
    }

    // The clean-up goes through, and the device keeps copies again.
    refuses = false;
    const cleared = start();
    await cleared.openedFor("bo");
    await until(() => localStorage.getItem(LAST) === "bo");
    expect(await cleared.shows()).toEqual([]);
    expect(await onDevice("first words")).toBe(false);
    expect(await cleared.typed()).toEqual(["second typing", "third typing"]);
    await cleared.keep("fourth words");
    const normal = start();
    await normal.openedFor("bo");
    expect(await normal.shows()).toEqual(expect.arrayContaining(["fourth words", PATH, PICTURE]));
    expect(normal.deviceFirst()).toBe(true);

    localStorage.setItem(KEY, jwt("ana"));
    const back = start();
    await back.openedFor("ana");
    expect(await back.typed()).toEqual(["first typing"]);
  });
}

test("a sign-out while a clean-up is owed", async () => {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
  localStorage.setItem(KEY, jwt("ana"));
  const first = start();
  await first.openedFor("ana");
  await until(() => localStorage.getItem(LAST) === "ana");
  await first.keep("first words");

  refuses = true;
  localStorage.setItem(KEY, jwt("bo"));
  const owed = start();
  await owed.openedFor("bo");
  // Not reported as done while anything is left, and still owed.
  expect((await owed.forgetLocalCopies()).verdict).not.toBe("cleared");
  expect(await owed.shows()).toEqual([]);
  expect(await onDevice("first words")).toBe(true);

  refuses = false;
  expect((await owed.forgetLocalCopies()).verdict).toBe("cleared");
  expect(await onDevice("first words")).toBe(false);
});

test("only a clean-up, and work filed by account, open the offline copy itself", () => {
  const features = join(__dirname, "..", "features");
  const opens = readdirSync(features, { recursive: true, encoding: "utf8" })
    .filter((path) => /\.tsx?$/.test(path) && /import [^;]*\bopenMirrorStore\b[^;]*;/.test(readFileSync(join(features, path), "utf8")))
    .map((path) => relative("offline", path));
  // A screen or a sync opens `openSavedCopies` (`savedCopies.ts`) instead.
  expect(opens.sort()).toEqual(["forget.ts", "lastAccount.ts", "moveFiled.ts", "offlineNotes/api.ts", "savedCopies.ts"]);
});
