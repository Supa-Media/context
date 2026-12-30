/**
 * @jest-environment jsdom
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { ManifestPage } from "../features/offline/mirrorSync";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * A plain browser tab has no mirror, and the request to re-list a context —
 * opening it, or the tree signal saying somebody changed it — walks the
 * server's manifest into memory and tells the tree. Before this, the request
 * reached a mirror that was not there and nothing happened: folders loaded one
 * request at a time, and another writer's changes never appeared (2026-10-08).
 *
 * Sabotage: returning early when `openMirrorStore` gives `null` (the old code)
 * fails "a refresh request walks the server and redraws the tree".
 */

jest.mock("../features/offline/mirrorStore", () => ({
  openMirrorStore: async () => null,
  mirrorSupported: () => false,
}));
jest.mock("../features/offline/reachability", () => ({
  useReachability: () => "online",
}));

/* eslint-disable @typescript-eslint/no-require-imports */
const { useMirrorSync, SERVER_TREE_FLOOR_MS, NODES_TREE_FLOOR_MS, TREE_SIGNAL_FLOOR_MS } = require("../features/offline/useMirrorSync") as typeof import("../features/offline/useMirrorSync");
const events = require("../features/offline/mirrorEvents") as typeof import("../features/offline/mirrorEvents");
const { serverTree, keptServerTree, forgetServerTrees } = require("../features/offline/serverTree") as typeof import("../features/offline/serverTree");
const { currentEpoch } = require("../features/offline/epoch") as typeof import("../features/offline/epoch");
const { buildOfflineNotesApi } = require("../features/offline/offlineNotes/api") as typeof import("../features/offline/offlineNotes/api");
const { keepServerTree, holdServerTree, treeOfWalk } = require("../features/offline/serverTree") as typeof import("../features/offline/serverTree");
const { emptyOutbox } = require("../features/offline/outbox") as typeof import("../features/offline/outbox");
/* eslint-enable @typescript-eslint/no-require-imports */

async function settle(rounds = 30) {
  await act(async () => {
    for (let i = 0; i < rounds; i += 1) await Promise.resolve();
  });
}

afterEach(() => forgetServerTrees());

describe("a browser tab's tree", () => {
  test.each(["gateway", "control"])("a browser keeps pagination on the %s that served page one", async (first) => {
    const calls: string[] = [];
    const page = (cursor: string | null): ManifestPage => ({
      entries: [], folders: [{ path: "", visibility: "private" }], cursor, truncated: false, manifestUsable: true,
    });
    const actions = {
      gatewayTree: async ({ cursor }: { cursor?: string }) => {
        calls.push("gateway:" + (cursor ?? ""));
        return first === "gateway" && !cursor ? page("g1") : null;
      },
      syncManifest: async ({ cursor }: { cursor?: string }) => {
        calls.push("control:" + (cursor ?? ""));
        return page(cursor ? null : "c1");
      },
      readNotes: async () => { throw new Error("tree only"); },
    };
    const contexts = [{ workspaceId: first, role: "owner" }];
    function Harness() {
      useMirrorSync({ contexts, actions });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Harness)));
    await settle();
    await act(async () => events.requestMirrorRefresh(first));
    await settle();
    await act(async () => root.unmount());
    expect(calls).toEqual(first === "gateway" ? ["gateway:", "gateway:g1", "gateway:g1"] : ["gateway:", "control:", "control:c1"]);
  });

  test("a refresh request walks the server and redraws the tree, holding nothing on the device", async () => {
    const manifestCalls: (string | undefined)[] = [];
    const page = (cursor: string | undefined): ManifestPage =>
      cursor === undefined
        ? {
            entries: [
              { path: "0-inbox/google-chat/a.md", etag: "1", visibility: "private", inherited: "private", exception: false, readOnly: false },
            ],
            folders: [{ path: "", visibility: "private" }, { path: "0-inbox", visibility: "private" }, { path: "0-inbox/google-chat", visibility: "private" }],
            cursor: "0-inbox/google-chat/a.md",
            truncated: false,
            manifestUsable: true,
          }
        : {
            entries: [
              { path: "todo.md", etag: "2", visibility: "private", inherited: "private", exception: false, readOnly: false },
            ],
            folders: [{ path: "", visibility: "private" }],
            cursor: null,
            truncated: false,
            manifestUsable: true,
          };
    const actions = {
      syncManifest: async (args: { workspaceId: string; cursor?: string }) => {
        manifestCalls.push(args.cursor);
        return page(args.cursor);
      },
      readNotes: async () => {
        throw new Error("a browser tab reads no bodies for its tree");
      },
    };
    const contexts = [{ workspaceId: "w1", role: "owner" }];
    function Harness() {
      useMirrorSync({ contexts, actions });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Harness)));
    await settle();

    const listed: string[] = [];
    const stop = events.onMirrorListed((workspaceId) => listed.push(workspaceId));
    await act(async () => events.requestMirrorRefresh("w1"));
    await settle();
    stop();

    expect(manifestCalls).toEqual([undefined, "0-inbox/google-chat/a.md"]);
    expect(listed).toEqual(["w1"]);
    const tree = serverTree("private", "w1", currentEpoch())!;
    expect(tree.value.get("0-inbox/google-chat")!.entries.map((e) => e.path)).toEqual(["0-inbox/google-chat/a.md"]);
    expect(tree.value.get("")!.entries.map((e) => e.path)).toEqual(["0-inbox", "todo.md"]);
    // And kept for this tab, so a reload draws it at once.
    expect(keptServerTree("private", "w1")!.value.get("")!.entries.map((e) => e.path)).toEqual(["0-inbox", "todo.md"]);
    await act(async () => root.unmount());
  });

  test("a context opened before the context list landed is walked once it does", async () => {
    const calls: string[] = [];
    const actions = {
      syncManifest: async (args: { workspaceId: string; cursor?: string }): Promise<ManifestPage> => {
        calls.push(args.workspaceId);
        return { entries: [], folders: [{ path: "", visibility: "private" }], cursor: null, truncated: false, manifestUsable: true };
      },
      readNotes: async () => ({ results: [] }),
    };
    let contexts: { workspaceId: string; role: string }[] | undefined;
    function Harness() {
      useMirrorSync({ contexts, actions });
      return null;
    }
    // The console asks before the sync hook is even listening.
    events.requestMirrorRefresh("w2");
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Harness)));
    await settle();
    expect(calls).toEqual([]);
    contexts = [{ workspaceId: "w2", role: "owner" }];
    await act(async () => root.render(createElement(Harness)));
    await settle();
    expect(calls).toEqual(["w2"]);
    expect(serverTree("private", "w2", currentEpoch())).not.toBeNull();
    await act(async () => root.unmount());
  });

  test("opening a context draws this session's tree, else the one kept before a reload", async () => {
    const one = (path: string, listedAt: number) =>
      treeOfWalk(
        new Map([[path, { path, visibility: "private", inherited: "private", exception: false, readOnly: false }]]),
        new Map(),
        true,
        listedAt,
        listedAt,
      );
    const api = buildOfflineNotesApi({
      workspaceId: "w3",
      scope: "private",
      store: { durable: false },
      outbox: emptyOutbox("w3"),
      epochRef: { current: currentEpoch() },
    } as unknown as Parameters<typeof buildOfflineNotesApi>[0]);
    expect(await api.cachedTree("w3")).toBeNull();
    keepServerTree("private", "w3", one("kept.md", 100));
    expect((await api.cachedTree("w3"))!.value.get("")!.entries.map((e) => e.path)).toEqual(["kept.md"]);
    holdServerTree("private", "w3", one("live.md", 200), currentEpoch());
    expect((await api.cachedTree("w3"))!.value.get("")!.entries.map((e) => e.path)).toEqual(["live.md"]);
  });

  test("a busy workspace's signals walk its tree at most once per floor", async () => {
    const calls: number[] = [];
    let now = 1_000_000;
    const spy = jest.spyOn(Date, "now").mockImplementation(() => now);
    const actions = {
      syncManifest: async (): Promise<ManifestPage> => {
        calls.push(now);
        return { entries: [], folders: [{ path: "", visibility: "private" }], cursor: null, truncated: false, manifestUsable: true };
      },
      readNotes: async () => ({ results: [] }),
    };
    const contexts = [{ workspaceId: "w4", role: "owner" }];
    function Harness() {
      useMirrorSync({ contexts, actions });
      return null;
    }
    jest.useFakeTimers({ doNotFake: ["nextTick", "queueMicrotask"] });
    try {
      const root = createRoot(document.createElement("div"));
      await act(async () => root.render(createElement(Harness)));
      await act(async () => events.requestMirrorRefresh("w4"));
      await settle();
      const first = calls.length;
      now += 1_000;
      await act(async () => events.requestMirrorRefresh("w4"));
      await settle();
      expect(calls.length).toBe(first); // held back: inside the floor
      now += SERVER_TREE_FLOOR_MS;
      await act(async () => {
        jest.advanceTimersByTime(SERVER_TREE_FLOOR_MS);
      });
      await settle();
      expect(calls.length).toBe(first + 1);
      await act(async () => root.unmount());
    } finally {
      jest.useRealTimers();
      spy.mockRestore();
    }
  });
  test("a tree the Convex tree answers is walked again sooner than the bucket's, and asked for by name", async () => {
    const calls: { at: number; source?: string }[] = [];
    let now = 2_000_000;
    const spy = jest.spyOn(Date, "now").mockImplementation(() => now);
    const actions = {
      syncManifest: async (args: { source?: "tree" }) => {
        calls.push({ at: now, source: args.source });
        return {
          entries: [],
          folders: [{ path: "", visibility: "private" as const }],
          cursor: null,
          truncated: false,
          manifestUsable: true,
          source: "nodes" as const,
        };
      },
      readNotes: async () => ({ results: [] }),
    };
    const contexts = [{ workspaceId: "w5", role: "owner" }];
    function Harness() {
      useMirrorSync({ contexts, actions });
      return null;
    }
    jest.useFakeTimers({ doNotFake: ["nextTick", "queueMicrotask"] });
    try {
      const root = createRoot(document.createElement("div"));
      await act(async () => root.render(createElement(Harness)));
      await act(async () => events.requestMirrorRefresh("w5"));
      await settle();
      const first = calls.length;
      expect(first).toBeGreaterThan(0);
      expect(calls.every((call) => call.source === "tree")).toBe(true);
      expect(NODES_TREE_FLOOR_MS).toBeLessThan(SERVER_TREE_FLOOR_MS);
      now += NODES_TREE_FLOOR_MS;
      await act(async () => events.requestMirrorRefresh("w5"));
      await act(async () => {
        jest.advanceTimersByTime(NODES_TREE_FLOOR_MS);
      });
      await settle();
      // Walked again at the Convex tree's floor, not held for the bucket's fifteen.
      expect(calls.length).toBe(first + 1);
      await act(async () => root.unmount());
    } finally {
      jest.useRealTimers();
      spy.mockRestore();
    }
  });

  // 2026-12-16: every open @supa tab re-walked the whole tree every ten seconds as bots wrote. Sabotage: drop
  // `{ background: true }`'s longer floor in `useMirrorSync.ts` → the second walk comes at ten seconds.
  test("the tree signal's walk is held to its own floor, and somebody asking wakes it at the usual one", async () => {
    const calls: number[] = [];
    let now = 3_000_000;
    const spy = jest.spyOn(Date, "now").mockImplementation(() => now);
    const actions = {
      syncManifest: async () => {
        calls.push(now);
        return { entries: [], folders: [{ path: "", visibility: "private" as const }], cursor: null, truncated: false, manifestUsable: true, source: "nodes" as const };
      },
      readNotes: async () => ({ results: [] }),
    };
    const contexts = [{ workspaceId: "w6", role: "owner" }];
    function Harness() {
      useMirrorSync({ contexts, actions });
      return null;
    }
    jest.useFakeTimers({ doNotFake: ["nextTick", "queueMicrotask"] });
    try {
      const root = createRoot(document.createElement("div"));
      await act(async () => root.render(createElement(Harness)));
      await act(async () => events.requestMirrorRefresh("w6"));
      await settle();
      const first = calls.length;
      expect(first).toBeGreaterThan(0);
      // The signal: past the usual floor, still held.
      now += NODES_TREE_FLOOR_MS;
      await act(async () => events.requestMirrorRefresh("w6", { background: true }));
      await act(async () => {
        jest.advanceTimersByTime(NODES_TREE_FLOOR_MS * 3);
      });
      now += NODES_TREE_FLOOR_MS * 3;
      await settle();
      expect(calls.length).toBe(first);
      // Somebody opens the context: walked at once, the usual floor being long past.
      await act(async () => events.requestMirrorRefresh("w6"));
      await act(async () => {
        jest.advanceTimersByTime(0);
      });
      await settle();
      expect(calls.length).toBe(first + 1);
      // Another signal waits the whole signal floor.
      await act(async () => events.requestMirrorRefresh("w6", { background: true }));
      now += TREE_SIGNAL_FLOOR_MS - 1_000;
      await act(async () => {
        jest.advanceTimersByTime(TREE_SIGNAL_FLOOR_MS - 1_000);
      });
      await settle();
      expect(calls.length).toBe(first + 1);
      now += 1_000;
      await act(async () => {
        jest.advanceTimersByTime(1_000);
      });
      await settle();
      expect(calls.length).toBe(first + 2);
      await act(async () => root.unmount());
    } finally {
      jest.useRealTimers();
      spy.mockRestore();
    }
  });
});
