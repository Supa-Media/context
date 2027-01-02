/**
 * @jest-environment jsdom
 */
/**
 * A project's page and its notes read the front notes above them through `useFolderLists`, which sends the Projects
 * folder's own read to the server so that a refusal is heard. Everything else under Projects answers from the phone:
 * sent to the server too, each page waited for the network and a note left open asked again at every change.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockAsked: string[] = [];
let mockCopies: MirrorStore;
jest.mock("../../features/offline/reachability", () => ({ useReachability: () => "online", knownOffline: () => false }));
jest.mock("../../features/offline/deviceFirst", () => ({ deviceFirst: () => true }));
jest.mock("../../features/offline/store", () => {
  const kept = (jest.requireActual("../../features/offline/memory") as typeof import("../../features/offline/memory")).memoryStore();
  return { openStore: () => kept };
});
jest.mock("../../features/offline/savedCopies", () => ({ openSavedCopies: async () => mockCopies }));
jest.mock("../../features/offline/gatewayFolderNotes", () => ({
  frontNotesThroughGateway: async ({ folders }: { folders: string[] }) => {
    mockAsked.push(`behind ${folders.join(" ")}`);
    throw new Error("no line");
  },
  peekNoteThroughGateway: async ({ path }: { path: string }) => {
    mockAsked.push(`sheet ${path}`);
    return { text: "step", encrypted: false };
  },
  projectNotesThroughGateway: async () => [
    { path: "projects/tea/about.md", properties: {}, lifecycle: { path: "projects/tea/lifecycle.csv", own: true, etag: "e", text: "step" } },
    { path: "projects/jam/about.md", properties: {}, lifecycle: { path: "projects/jam/lifecycle.csv", own: true, etag: null, text: null } },
  ],
}));
jest.mock("../../features/agent/useConsoleGrant", () => {
  const grant = async () => ({ accessToken: "t" });
  return { useConsoleGrant: () => grant };
});
jest.mock("convex/react", () => {
  const client = { query: async () => [] };
  const action = async () => { throw new Error("not asked"); };
  return { useConvex: () => client, useAction: () => action };
});
jest.mock("@context/convex/_generated/api", () => {
  const any: unknown = new Proxy({}, { get: (_t, key) => (typeof key === "string" ? any : undefined) });
  return { api: any };
});

import { openSqlNotes } from "@context/offline-store";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { currentEpoch } from "../../features/offline/epoch";
import { serialiseIndex, type MirrorEntry } from "../../features/offline/mirrorIndex";
import { guardMirror, type MirrorStore } from "../../features/offline/mirrorStoreCore";
import { useFolderLists } from "../../features/offline/useFolderLists";
import type { FolderListSource } from "../../features/console/files/listBlock/model";
import { testDb } from "./sqliteDb";

let root: Root;
let lists: FolderListSource;
function Probe() { lists = useFolderLists("ws_one", "owner")!; return null; }

const saved = globalThis.fetch;
beforeEach(async () => {
  globalThis.fetch = (async (url: unknown, init?: { body?: unknown }) => {
    mockAsked.push(`waited ${new URL(String(url)).pathname} ${String(init?.body).includes("projects/about.md")}`);
    throw new Error("no line");
  }) as unknown as typeof fetch;
  mockCopies = guardMirror(await openSqlNotes(testDb().db));
  const paths = ["projects/about.md", "projects/tea/about.md"];
  const entry = (path: string): MirrorEntry => ({ path, etag: "e1", visibility: "private", inherited: "private", exception: false, readOnly: false, body: true, syncedAt: 1, updatedAt: 1 });
  await mockCopies.writeIndex(currentEpoch(), "private", "ws_one", serialiseIndex({ v: 1, entries: new Map(paths.map((path) => [path, entry(path)])), folders: new Map(), listedComplete: true }));
  for (const path of paths) await mockCopies.writeBody(currentEpoch(), "private", "ws_one", "current", path, JSON.stringify({ path, etag: "e1", text: `# ${path}` }));
  root = createRoot(document.createElement("div"));
  await act(async () => { root.render(createElement(Probe)); await new Promise((done) => setTimeout(done, 20)); });
  mockAsked.length = 0;
});
afterEach(() => { act(() => root.unmount()); globalThis.fetch = saved; });

test("what is above a project comes from the phone", async () => {
  const fronts = await lists.loadFront!(["projects/tea", "projects"]);
  expect(fronts.map((note) => note.path).sort()).toEqual(["projects/about.md", "projects/tea/about.md"]);
  expect(mockAsked.filter((each) => each.startsWith("waited"))).toEqual([]);
});

test("the Projects folder's own read still asks the server", async () => {
  await lists.loadFront!(["projects", ""], { refusals: true });
  expect(mockAsked).toEqual(["waited /files/read-many true"]);
});

test("a sheet the project index named is asked for, and one it said is not there is not", async () => {
  expect(await lists.readBody!("projects/tea/lifecycle.csv", { guessed: true })).toBeNull();
  await lists.loadProjects!();
  expect((await lists.readBody!("projects/tea/lifecycle.csv", { guessed: true }))?.text).toBe("step");
  expect(await lists.readBody!("projects/jam/lifecycle.csv", { guessed: true })).toBeNull();
  expect(mockAsked).toEqual(["sheet projects/tea/lifecycle.csv"]);
});
