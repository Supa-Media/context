/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { ChangesPage, ManifestEntry, ManifestPage } from "../features/offline/mirrorSync";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * A browser tab asks the workspace's object only what changed since the whole list it walked this session (SUPA-203).
 *
 * Sabotage, confirmed: each of these fails a test here. Keeping the marker of a doubted walk, or of one the control
 * plane finished; asking past the hour; walking, or waiting for the next change, after an ask that failed; not
 * removing what went.
 */

jest.mock("../features/offline/mirrorStore", () => ({ openMirrorStore: async () => null, mirrorSupported: () => false }));
jest.mock("../features/offline/reachability", () => ({ useReachability: () => "online" }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { useMirrorSync, NODES_TREE_FLOOR_MS, SERVER_TREE_FLOOR_MS } = require("../features/offline/useMirrorSync") as typeof import("../features/offline/useMirrorSync");
const events = require("../features/offline/mirrorEvents") as typeof import("../features/offline/mirrorEvents");
const { serverTree, keepServerTree, treeOfWalk, forgetServerTrees } = require("../features/offline/serverTree") as typeof import("../features/offline/serverTree");
const { currentEpoch } = require("../features/offline/epoch") as typeof import("../features/offline/epoch");
const { UNANSWERED_RETRY_MS } = require("../features/offline/feedPasses") as typeof import("../features/offline/feedPasses");
const { FULL_WALK_MS } = require("../features/offline/mirrorListing") as typeof import("../features/offline/mirrorListing");
/* eslint-enable @typescript-eslint/no-require-imports */

const M1 = "object:0f8fad5b-d9cb-469f-a165-70867728950e";
const M2 = "object:7c9e6679-7425-40de-944b-e07fc1f90ae7";
const file = (path: string): ManifestEntry => ({ path, etag: "1", visibility: "team", inherited: "team", exception: false, readOnly: false });
const folder = (path: string) => ({ path, visibility: "team" as const });
const whole = (extra: Partial<ManifestPage> = {}): ManifestPage => ({
  entries: [file("a/one.md"), file("b/two.md")], folders: [folder(""), folder("a"), folder("b")], cursor: null, truncated: false, manifestUsable: true, since: 0, privacy: M1, ...extra,
});
const changed = (extra: Partial<ChangesPage> = {}): ChangesPage => ({
  full: false, entries: [], folders: [], gone: [], goneFolders: [], since: 0, after: "", more: false, privacy: M1, manifestUsable: true, ...extra,
});

let now: number;
let asked: string[];
let walks: ((cursor?: string) => ManifestPage | null)[];
let answers: (ChangesPage | Error)[];
let root: ReturnType<typeof createRoot>;
let spy: { mockRestore: () => void };

const settle = () => act(async () => { for (let i = 0; i < 40; i += 1) await Promise.resolve(); });
async function advance(ms: number) {
  now += ms;
  await act(async () => { jest.advanceTimersByTime(ms); });
  await settle();
}
async function open(workspaceId: string) {
  const actions = {
    gatewayTree: async ({ cursor }: { cursor?: string }) => {
      asked.push(cursor === undefined ? "walk" : `walk:${cursor}`);
      return (walks.length > 1 ? walks.shift()! : walks[0]!)(cursor);
    },
    gatewayChanges: async ({ marker }: { marker: string }) => {
      asked.push(`changes:${marker}`);
      const next = answers.shift() ?? new Error("no answer scripted");
      if (next instanceof Error) throw next;
      return next;
    },
    syncManifest: async () => {
      asked.push("control");
      return whole({ since: 7, privacy: "nodes:e1" });
    },
    readNotes: async () => ({ results: [] }),
  };
  const contexts = [{ workspaceId, role: "member" }];
  function Harness() {
    useMirrorSync({ contexts, actions });
    return null;
  }
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness)));
  await refresh(workspaceId);
}
/** Somebody opening the context again, past the floor that holds it. */
async function refresh(workspaceId: string) {
  await advance(NODES_TREE_FLOOR_MS);
  await act(async () => events.requestMirrorRefresh(workspaceId));
  await settle();
}
const drawn = (workspaceId: string) => {
  const tree = serverTree("team", workspaceId, currentEpoch())!;
  return [...tree.value].flatMap(([, listing]) => listing.entries.map((entry) => entry.path)).sort();
};

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ["nextTick", "queueMicrotask"] });
  now = 5_000_000;
  spy = jest.spyOn(Date, "now").mockImplementation(() => now);
  asked = [];
  walks = [() => whole()];
  answers = [];
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.useRealTimers();
  spy.mockRestore();
  forgetServerTrees();
});

describe("a browser tab asks only what changed", () => {
  test("draws what came and went over the list it walked, and asks next with the new marker", async () => {
    await open("t1");
    expect(asked).toEqual(["walk"]);
    answers = [changed({ entries: [file("c/new.md")], folders: [folder("c")], gone: ["b/two.md"], goneFolders: ["b"], privacy: M2 }), changed({ privacy: M2 })];
    await refresh("t1");
    expect(asked).toEqual(["walk", `changes:${M1}`]);
    expect(drawn("t1")).toEqual(["a", "a/one.md", "c", "c/new.md"]);
    await refresh("t1");
    expect(asked[2]).toBe(`changes:${M2}`);
    expect(drawn("t1")).toEqual(["a", "a/one.md", "c", "c/new.md"]);
    // Nothing new is still the server's word as of now.
    expect(serverTree("team", "t1", currentEpoch())!.listedAt).toBe(now);
  });

  test("takes the whole list when told to, and every hour", async () => {
    await open("t2");
    answers = [changed({ full: true, privacy: null })];
    await refresh("t2");
    expect(asked).toEqual(["walk", `changes:${M1}`, "walk"]);
    answers = [changed()];
    await refresh("t2");
    asked = [];
    await advance(FULL_WALK_MS - 2 * NODES_TREE_FLOOR_MS);
    await refresh("t2");
    expect(asked).toEqual(["walk"]);
  });

  test("an ask that failed is made again with the same marker a minute later, and the tree stands", async () => {
    await open("t3");
    answers = [new Error("busy"), new Error("busy"), changed({ gone: ["b/two.md"], goneFolders: ["b"], privacy: M2 })];
    await refresh("t3");
    expect(asked).toEqual(["walk", `changes:${M1}`]);
    expect(drawn("t3")).toEqual(["a", "a/one.md", "b", "b/two.md"]);
    await advance(UNANSWERED_RETRY_MS - 1);
    expect(asked).toHaveLength(2);
    await advance(1);
    expect(asked).toHaveLength(3);
    await advance(UNANSWERED_RETRY_MS);
    expect(asked).toEqual(["walk", `changes:${M1}`, `changes:${M1}`, `changes:${M1}`]);
    expect(drawn("t3")).toEqual(["a", "a/one.md"]);
    await advance(UNANSWERED_RETRY_MS * 3);
    expect(asked).toHaveLength(4);
  });

  test("stops asking once the console is gone", async () => {
    await open("t4");
    answers = [new Error("busy")];
    await refresh("t4");
    await act(async () => root.unmount());
    await advance(UNANSWERED_RETRY_MS * 3);
    expect(asked).toEqual(["walk", `changes:${M1}`]);
  });

  test("never asks from the copy kept across a reload", async () => {
    keepServerTree("team", "t5", treeOfWalk(new Map([["old.md", file("old.md")]]), new Map(), true, now, now));
    await open("t5");
    expect(asked).toEqual(["walk"]);
  });

  test("never asks from a walk that stopped, one the server doubted, or one the control plane finished", async () => {
    const first = () => whole({ entries: [file("a/one.md")], cursor: "a/one.md" });
    const rest = (extra: Partial<ManifestPage> = {}) => whole({ entries: [file("b/two.md")], since: undefined, privacy: undefined, ...extra });
    const cases: [string, ((cursor?: string) => ManifestPage | null)[]][] = [
      ["t6", [first, () => rest({ truncated: true }), () => whole()]],
      ["t7", [first, () => rest({ unsure: true }), () => whole()]],
      ["t8", [first, () => null, () => whole()]],
    ];
    for (const [workspaceId, pages] of cases) {
      asked = [];
      walks = pages;
      await open(workspaceId);
      await refresh(workspaceId);
      // One the control plane finished is held to its longer floor.
      await advance(SERVER_TREE_FLOOR_MS - NODES_TREE_FLOOR_MS);
      expect(asked.filter((ask) => ask.startsWith("changes"))).toEqual([]);
      expect(asked.filter((ask) => ask === "walk")).toHaveLength(2);
      if (workspaceId !== "t8") await act(async () => root.unmount());
    }
  });
});
