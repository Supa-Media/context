/**
 * @jest-environment jsdom
 */
import { beforeEach, expect, jest, test } from "@jest/globals";
import { createRoot, type Root } from "react-dom/client";
import { memoryMirrorStore, type MirrorStore } from "../features/offline/mirrorStoreCore";

let mockMirror: MirrorStore;
jest.mock("../features/offline/mirrorStore", () => ({ openMirrorStore: async () => mockMirror, mirrorSupported: () => false }));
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
  const tree = require("../features/offline/serverTree") as typeof import("../features/offline/serverTree");
  const { currentEpoch } = require("../features/offline/epoch") as typeof import("../features/offline/epoch");
  /* eslint-enable @typescript-eslint/no-require-imports */
  account.setCurrentAccount(null);
  const signIn = ConvexReactClient.prototype.setAuth;
  ConvexReactClient.prototype.setAuth = function (this: never, ...args: Parameters<typeof signIn>) {
    auths += 1;
    return signIn.apply(this, args);
  };
  const drawn: string[] = [];
  let mounts = 0;
  let held: ReturnType<typeof openStore>;
  function Screen() {
    const [mine] = react.useState(() => (mounts += 1));
    [held] = react.useState(openStore); // As the console holds one for as long as it is open.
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
  return { account, openStore, cache, emptyOutbox, enqueue, drawn, otherTab, forget, tree, currentEpoch, mounts: () => mounts, screen: () => held };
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
const saveCopy = (tab: ReturnType<typeof app>) =>
  tab.cache.putNote(tab.openStore(), "team", "w1", { path: "a.md", text: "words read here", etag: "1", visibility: "team", inherited: "team", exception: false, readOnly: false } as never, Date.now());
const edit = (tab: ReturnType<typeof app>) =>
  tab.cache.putOutbox(tab.openStore(), tab.enqueue(tab.emptyOutbox("w1"), { path: "a.md", text: "words typed here", baseEtag: null, now: 1 }));
const has = (words: string) => Object.keys(localStorage).some((key) => localStorage.getItem(key)!.includes(words));

beforeEach(() => {
  root?.unmount();
  root = null;
  auths = 0;
  localStorage.clear();
  sessionStorage.clear();
  mockMirror = memoryMirrorStore();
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

for (const [name, signedOutBetween] of [["1", false], ["2", true]] as const) {
  test(`file waiting edits by account ${name}`, async () => {
    localStorage.setItem(KEY, jwt("ana"));
    const tab = app();
    await openAs(tab, "ana");
    await recorded("ana");
    await saveCopy(tab);
    await edit(tab);
    const folder = { path: "", folderDefault: "team", truncated: false, manifestUsable: true, entries: [{ kind: "file", name: "a.md", path: "a.md", visibility: "team", inherited: "team", exception: false, readOnly: false }] };
    const listed = { value: new Map([["", folder]]), cachedAt: 1, listedAt: 1, complete: true, live: true } as never;
    tab.tree.holdServerTree("team", "w1", listed, tab.currentEpoch());
    tab.tree.keepServerTree("team", "w1", listed);
    expect(tab.tree.serverTree("team", "w1", tab.currentEpoch())).not.toBeNull();
    expect(tab.tree.keptServerTree("team", "w1")).not.toBeNull();
    const mounted = tab.mounts();
    if (signedOutBetween) {
      tab.otherTab(null);
      await out(tab);
      expect(tab.mounts()).toBe(mounted);
    }
    tab.otherTab(jwt("bo"));
    await openAs(tab, "bo");
    // The screen left open is a new one, over the second account's own work.
    expect(tab.mounts()).toBeGreaterThan(mounted);
    expect((await tab.cache.getOutbox(tab.screen(), "w1")).writes).toEqual([]);
    expect(has("words read here")).toBe(true);
    expect(await tab.cache.getNote(tab.screen(), "team", "w1", "a.md")).toBeNull();
    // Nor the list of files this tab held.
    expect(tab.tree.serverTree("team", "w1", tab.currentEpoch())).toBeNull();
    expect(tab.tree.keptServerTree("team", "w1")).toBeNull();
    await tab.cache.putOutbox(tab.screen(), tab.enqueue(tab.emptyOutbox("w1"), { path: "b.md", text: "second words", baseEtag: null, now: 2 }));
    const under = (account: string) => Object.keys(localStorage).filter((key) => key.includes(`\u001f${account}\u001f`)).map((key) => localStorage.getItem(key)!);
    expect(under("bo").join()).toContain("second words");
    expect(under("ana").join()).toContain("words typed here");
    expect(under("ana").join()).not.toContain("second words");
    // The clean-up that was skipped is still owed.
    await until(() => localStorage.getItem(LAST) !== "ana");
    expect(localStorage.getItem(LAST)).not.toBe("bo");
  });
}
