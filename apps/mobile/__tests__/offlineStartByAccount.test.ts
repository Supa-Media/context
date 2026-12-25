/**
 * @jest-environment jsdom
 */
/** File waiting edits by account, across a start with no network. */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import type { Root } from "react-dom/client";
import { memoryStore, type KeyValueStore } from "../features/offline/memory";
import type { MirrorStore } from "../features/offline/mirrorStoreCore";

let mockMirror: MirrorStore;
jest.mock("../features/offline/mirrorStore", () => ({ openMirrorStore: async () => mockMirror, mirrorSupported: () => true }));
let mockDesktop = false;
jest.mock("../features/offline/opensFromDevice", () => ({ opensFromDevice: () => mockDesktop }));
jest.mock("@supa-media/core/providers", () => ({ SupaConvexProvider: () => null }));
jest.mock("expo-secure-store", () => ({}));
jest.mock("expo-router", () => ({ useRouter: () => ({ replace: () => {} }) }));
jest.mock("../features/observability/client", () => ({ resetObservabilityUser: () => {} }));
jest.mock("react-native", () => ({ ...(jest.requireActual("react-native") as object), Platform: { OS: "web", select: (of: Record<string, unknown>) => of.web ?? of.default } }));
let mockSignOut: () => Promise<void> = async () => {};
jest.mock("@convex-dev/auth/react", () => ({ ...(jest.requireActual("@convex-dev/auth/react") as object), useAuthActions: () => ({ signOut: () => mockSignOut() }) }));

jest.setTimeout(60_000);
jest.spyOn(console, "log").mockImplementation(() => {});

const now = Math.floor(Date.now() / 1000);
const jwt = (account: string) => `x.${btoa(JSON.stringify({ sub: `${account}|s`, iat: now, exp: now + 3600 }))}.x`;
const KEY = "__convexAuthJWT_httpsexampledeploymentconvexcloud";
const wait = (ms = 25) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (met: () => boolean) => {
  for (let at = 0; at < 800 && !met(); at += 1) await wait();
  expect(met()).toBe(true);
};
const setToken = (token: string | null) => {
  if (token === null) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, token);
  window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: token, storageArea: localStorage }));
};

const WS = "wShared";
const PATH = "private/plan.md";
/** Nothing here reaches a server: a connection that never opens. */
class NoSocket {
  readyState = 0;
  send() {}
  close() {}
}
const browserSocket = globalThis.WebSocket;
let root: Root | null = null;
/** What the device keeps from one start to the next, beside `localStorage`. */
let disk: KeyValueStore;
const warned = jest.spyOn(console, "warn").mockImplementation(() => {});
const onDevice = async (words: string) => {
  const kept = await Promise.all((await disk.keys()).map((key) => disk.get(key)));
  return [...kept, ...Object.keys(localStorage).map((key) => localStorage.getItem(key))].filter((value) => value?.includes(words)).length;
};

/** Start the app: a fresh page over the same device, with no answer from the server. */
function start() {
  root?.unmount();
  jest.resetModules();
  /* eslint-disable @typescript-eslint/no-require-imports */
  const react = require("react") as typeof import("react");
  const { createRoot } = require("react-dom/client") as typeof import("react-dom/client");
  const { AccountConnection } = require("../features/auth/AccountConnection") as typeof import("../features/auth/AccountConnection");
  const { useSwitchAccount } = require("../features/auth/useSwitchAccount") as typeof import("../features/auth/useSwitchAccount");
  const { useAuthToken } = require("@convex-dev/auth/react") as typeof import("@convex-dev/auth/react");
  const { useRememberedContexts } = require("../features/offline/useRememberedContexts") as typeof import("../features/offline/useRememberedContexts");
  const { visibilityTierForRole } = require("../features/console/visibility") as typeof import("../features/console/visibility");
  const { kvMirrorStore } = require("../features/offline/mirrorStoreCore") as typeof import("../features/offline/mirrorStoreCore");
  mockMirror = kvMirrorStore(disk, "indexeddb");
  const mirror = require("../features/offline/mirror") as typeof import("../features/offline/mirror");
  const cache = require("../features/offline/cache") as typeof import("../features/offline/cache");
  const outbox = require("../features/offline/outbox") as typeof import("../features/offline/outbox");
  const { openStore } = require("../features/offline/store") as typeof import("../features/offline/store");
  const { currentEpoch } = require("../features/offline/epoch") as typeof import("../features/offline/epoch");
  /* eslint-enable @typescript-eslint/no-require-imports */
  const page = { drawn: 0, who: null as string | null, lists: [] as string[], words: [] as string[], leave: (_next: string) => {}, cache, outbox, mirror, openStore, currentEpoch };
  function Screen() {
    const token = useAuthToken();
    const contexts = useRememberedContexts(undefined);
    page.leave = useSwitchAccount();
    page.drawn += 1;
    page.who = token;
    const listed = JSON.stringify(contexts ?? []);
    react.useEffect(() => {
      for (const context of JSON.parse(listed) as { workspaceId: string; role: string }[]) {
        const tier = visibilityTierForRole(context.role);
        page.lists.push(context.workspaceId);
        if (tier === "unknown") continue;
        void mirror.mirroredNote(mockMirror, tier, context.workspaceId, PATH).then((note) => note && page.words.push(note.value.text));
        void cache.getNote(openStore(), tier, context.workspaceId, PATH).then((note) => note && page.words.push(note.value.text));
      }
    }, [listed]);
    return null;
  }
  root = createRoot(document.createElement("div"));
  root.render(react.createElement(AccountConnection, { url: "https://example-deployment.convex.cloud", unsavedChangesWarning: false, shouldHandleCode: () => false, children: react.createElement(Screen) }));
  return page;
}

beforeEach(() => {
  globalThis.WebSocket = NoSocket as never;
  localStorage.clear();
  disk = memoryStore();
  warned.mockClear();
  mockDesktop = false;
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
  mockSignOut = async () => setToken(null);
});
afterEach(() => {
  root?.unmount();
  root = null;
  globalThis.WebSocket = browserSocket;
  Reflect.deleteProperty(window.navigator, "onLine");
});

for (const [name, desktop] of [["1", false], ["2", true]] as const) {
  test(`file waiting edits by account ${name}`, async () => {
    setToken(jwt("ana"));
    const first = start();
    await until(() => first.drawn > 0 && first.who !== null);
    const note = { path: PATH, text: "words Ana read", etag: "v1", visibility: "private", inherited: "private", exception: false, readOnly: false } as never;
    const store = first.openStore();
    await first.cache.rememberContexts(store, [{ workspaceId: WS, slug: "shared", displayName: "Shared", kind: "shared", role: "owner" }], Date.now());
    await first.mirror.putMirroredNotes(mockMirror, first.currentEpoch(), "private", WS, [note], first.mirror.NOTHING_NEEDED, Date.now());
    await first.cache.putNote(store, "private", WS, note, Date.now());
    await first.cache.putOutbox(store, first.outbox.enqueue(first.outbox.emptyOutbox(WS), { path: PATH, text: "words Ana typed", baseEtag: "v1", now: 1 }));

    // Started again with nobody else here, it opens from the device.
    const again = start();
    await until(() => again.words.length === 2);
    expect(again.lists).toEqual([WS]);

    again.leave("/");
    await until(() => localStorage.getItem(KEY) === null && again.who === null);

    const nobody = start();
    await until(() => nobody.drawn > 0);
    await wait(500); // Nothing is to appear, so there is nothing to wait for.
    expect([nobody.lists, nobody.words]).toEqual([[], []]);

    mockDesktop = desktop;
    if (desktop) Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
    setToken(jwt("bo"));
    const second = start();
    await until(() => second.drawn > 0 && second.who !== null);
    await wait(500);
    expect([second.lists, second.words]).toEqual([[], []]);
    expect((await second.cache.getOutbox(second.openStore(), WS)).writes).toEqual([]);
    // Only the version the waiting edit was made against, filed with it.
    expect(await onDevice("words Ana read")).toBe(1);
    expect(localStorage.getItem("context.lc.last-account")).toBe("bo");
    expect(warned).not.toHaveBeenCalled();

    // The edit is still waiting for the account that made it.
    setToken(jwt("ana"));
    const back = start();
    await until(() => back.drawn > 0 && back.who !== null);
    expect((await back.cache.getOutbox(back.openStore(), WS)).writes.map((write) => write.text)).toEqual(["words Ana typed"]);
  });
}
