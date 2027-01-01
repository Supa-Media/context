/**
 * @jest-environment jsdom
 */
/** File waiting edits by account. */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import type { Root } from "react-dom/client";
import { memoryMirrorStore, type MirrorStore } from "../features/offline/mirrorStoreCore";

let mockMirror: MirrorStore;
jest.mock("../features/offline/mirrorStore", () => ({ openMirrorStore: async () => mockMirror, mirrorSupported: () => false }));
// A grant is for whoever is signed in when it is asked for, as the control plane's are.
let mockAccount: () => string | null = () => null;
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => async () => ({ accessToken: String(mockAccount()) }) }));
jest.mock("expo-secure-store", () => ({}));
jest.mock("@supa-media/core/providers", () => ({ SupaConvexProvider: () => null }));
jest.mock("react-native", () => ({ ...(jest.requireActual("react-native") as object), Platform: { OS: "web", select: (of: Record<string, unknown>) => of.web ?? of.default } }));

jest.setTimeout(60_000);
jest.spyOn(console, "log").mockImplementation(() => {});

const part = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, "");
const now = Math.floor(Date.now() / 1000);
const jwt = (account: string) => `${part({ alg: "none" })}.${part({ sub: `${account}|s`, iat: now, exp: now + 3600 })}.x`;
const who = (token?: string) => (token ? (JSON.parse(atob(token.split(".")[1]!)) as { sub: string }).sub.split("|")[0] : "nobody");
const URL = "https://example-deployment.convex.cloud";
const KEY = "__convexAuthJWT_httpsexampledeploymentconvexcloud";

/** The server's end: what reached it, on which connection, and as whom. */
let sockets: Socket[] = [];
let up = true;
class Socket {
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  readyState = 0;
  as = "nobody";
  calls: string[] = [];
  private version = { querySet: 0, identity: 0, ts: "AAAAAAAAAAA=" };
  constructor() {
    sockets.push(this);
    if (up) setTimeout(() => this.open(), 1);
  }
  open() {
    if (this.readyState !== 0) return;
    this.readyState = 1;
    this.onopen?.({});
  }
  send(data: string) {
    const message = JSON.parse(data) as { type: string; value?: string; udfPath?: string; args?: unknown; newVersion?: number; modifications?: { type: string; queryId: number }[] };
    if (message.type === "Authenticate") {
      this.as = who(message.value)!;
      this.answer({ identity: this.version.identity + 1 }, []);
    }
    // The one query a save asks: its own workspace's slug, which both accounts here can reach.
    if (message.type === "ModifyQuerySet") {
      this.answer({ querySet: message.newVersion! }, message.modifications!.filter((one) => one.type === "Add").map(({ queryId }) => (
        { type: "QueryUpdated", queryId, value: [{ workspaceId: "wShared", slug: "shared" }], logLines: [], journal: null })));
    }
    if (message.type === "Action" || message.type === "Mutation") this.calls.push(`${this.as}: ${message.udfPath} ${JSON.stringify(message.args)}`);
  }
  private answer(to: Partial<Socket["version"]>, modifications: unknown[]) {
    const startVersion = this.version;
    this.version = { ...startVersion, ...to };
    const data = JSON.stringify({ type: "Transition", startVersion, endVersion: this.version, modifications });
    setTimeout(() => this.onmessage?.({ data }), 0);
  }
  close() {
    this.readyState = 3;
    setTimeout(() => this.onclose?.({ code: 1000, reason: "" }), 0);
  }
}
/** What reached a server: over the connection, and the saves the gateway was sent, each with whose grant it carried. */
let saved: string[] = [];
const calls = () => [...sockets.flatMap((socket) => socket.calls), ...saved];
const connect = () => {
  up = true;
  for (const socket of sockets) socket.open();
};
const until = async (met: () => boolean) => {
  for (let at = 0; at < 400 && !met(); at += 1) await new Promise((resolve) => setTimeout(resolve, 25));
  expect(met()).toBe(true);
};
const settle = (ms = 300) => new Promise((resolve) => setTimeout(resolve, ms));
const otherTab = (token: string | null) => {
  if (token === null) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, token);
  window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: token, storageArea: localStorage }));
};

let root: Root | null = null;
let write: (args: never) => Promise<unknown>;
let currentAccount: () => string | null = () => null;
let rename: (args: never) => Promise<unknown>;
let client: unknown;
let mounts = 0;
const browserSocket = globalThis.WebSocket;
const browserFetch = globalThis.fetch;
beforeEach(() => {
  saved = [];
  globalThis.fetch = (async (_url: string, init: { headers: Record<string, string>; body: string }) => {
    saved.push(`${init.headers.authorization!.replace("Bearer ", "")}: ${init.body}`);
    return { status: 503, json: async () => ({}) };
  }) as never;
  globalThis.WebSocket = Socket as never;
  localStorage.clear();
  sockets = [];
  up = true;
  mounts = 0;
  mockMirror = memoryMirrorStore();
});
afterEach(async () => {
  otherTab(null);
  root?.unmount();
  root = null;
  await settle(50);
  globalThis.WebSocket = browserSocket;
  globalThis.fetch = browserFetch;
});

/** A fresh page: the connection is the page's, so each test loads its own. */
async function openAs(account: string) {
  jest.resetModules();
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { createElement, useState } = require("react") as typeof import("react");
  const { createRoot } = require("react-dom/client") as typeof import("react-dom/client");
  const { useAction, useConvex } = require("convex/react") as typeof import("convex/react");
  const { AccountConnection } = require("../features/auth/AccountConnection") as typeof import("../features/auth/AccountConnection");
  const { useWriteNote } = require("../features/console/files/useWriteNote") as typeof import("../features/console/files/useWriteNote");
  currentAccount = (require("../features/offline/account") as typeof import("../features/offline/account")).currentAccount;
  mockAccount = currentAccount;
  /* eslint-enable @typescript-eslint/no-require-imports */
  function Screen() {
    useState(() => (mounts += 1));
    client = useConvex();
    write = useWriteNote() as never;
    rename = useAction("functions/files:moveNote" as never) as never;
    return null;
  }
  localStorage.setItem(KEY, jwt(account));
  root = createRoot(document.createElement("div"));
  root.render(createElement(AccountConnection, { url: URL, unsavedChangesWarning: false, shouldHandleCode: () => false, children: createElement(Screen) }));
  await until(() => currentAccount() === account && sockets.length > 0);
}
const save = { workspaceId: "wShared", path: "sheet.csv", text: "ANA WORDS", expectedEtag: "v1" } as never;

for (const [name, signedOutBetween] of [["1", false], ["2", true]] as const) {
  test(`file waiting edits by account ${name}`, async () => {
    up = false;
    await openAs("ana");
    await settle();
    void write(save).catch(() => {});
    void rename({ path: "a.md", to: "b.md" } as never).catch(() => {});
    await settle(50);
    const first = client;
    if (signedOutBetween) {
      otherTab(null);
      await until(() => currentAccount() === null);
    }
    otherTab(jwt("bo"));
    await until(() => currentAccount() === "bo");
    connect();
    await until(() => sockets.some((socket) => socket.as === "bo"));
    await settle();
    expect(calls()).toEqual([]);
    expect(client).not.toBe(first);
    // And the second account's own go as it, on the new connection.
    void write({ workspaceId: "wShared", path: "sheet.csv", text: "BO WORDS" } as never).catch(() => {});
    await until(() => calls().length > 0);
    expect(calls()).toEqual([expect.stringMatching(/^bo: .*BO WORDS/)]);
  });
}

test("file waiting edits by account 3", async () => {
  up = false;
  await openAs("ana");
  await settle();
  void write(save).catch(() => {});
  await settle(50);
  connect();
  await until(() => calls().length > 0);
  expect(calls()).toEqual([expect.stringMatching(/^ana: .*ANA WORDS/)]);
});

test("file waiting edits by account 4", async () => {
  await openAs("ana");
  await settle();
  const first = client;
  const drawn = mounts;
  otherTab(null);
  await until(() => currentAccount() === null);
  otherTab(jwt("ana"));
  await until(() => currentAccount() === "ana");
  await settle(50);
  expect(client).toBe(first);
  expect(mounts).toBe(drawn);
});
