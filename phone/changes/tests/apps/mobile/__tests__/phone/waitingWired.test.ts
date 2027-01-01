/**
 * @jest-environment jsdom
 */
/**
 * The app's own lists, without signal and then with it (`useFolderLists` through `changes/useWaitingLists.ts`): a phone
 * keeps the change and sends it by the app's one save when the line is back; a browser does neither.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mockReach: "online" | "offline" = "offline";
let mockPhone = true;
const mockKv = (jest.requireActual("../../features/offline/memory") as typeof import("../../features/offline/memory")).memoryStore();
const mockCopies = (jest.requireActual("../../features/offline/mirrorStoreCore") as typeof import("../../features/offline/mirrorStoreCore")).memoryMirrorStore();
jest.mock("../../features/offline/reachability", () => ({ useReachability: () => mockReach, knownOffline: () => mockReach === "offline" }));
jest.mock("../../features/offline/deviceFirst", () => ({ deviceFirst: () => mockPhone }));
jest.mock("../../features/offline/store", () => ({ openStore: () => mockKv }));
jest.mock("../../features/offline/savedCopies", () => ({ openSavedCopies: async () => mockCopies }));
jest.mock("../../features/agent/useConsoleGrant", () => {
  const grant = async ({ workspaceId }: { workspaceId: string }) => ({ accessToken: workspaceId });
  return { useConsoleGrant: () => grant };
});
jest.mock("convex/react", () => {
  const client = { query: async (_: unknown, args?: { workspaceId?: string }) => [{ workspaceId: args?.workspaceId ?? "ws_one", slug: "ws-one" }] };
  const action = async () => { throw new Error("not asked"); };
  return { useConvex: () => client, useAction: () => action };
});
jest.mock("@context/convex/_generated/api", () => {
  const any: unknown = new Proxy({}, { get: (_t, key) => (typeof key === "string" ? any : undefined) });
  return { api: any };
});

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { changeStore } from "../../features/offline/changes/changeStore";
import { currentEpoch } from "../../features/offline/epoch";
import { putMirroredNotes } from "../../features/offline/mirror";
import { useFolderLists } from "../../features/offline/useFolderLists";
import type { FolderListSource } from "../../features/console/files/listBlock/model";
import type { OpenNote } from "../../features/console/files/types";

const TEA = "projects/tea.md";
const note = (text: string, etag: string) => ({ kind: "file", path: TEA, noteId: "tea", text, etag, visibility: "team", inherited: "team", exception: false, readOnly: false, encrypted: false });
let asked: string[];
let root: Root;
let lists: FolderListSource | undefined;
const saved = globalThis.fetch;
function Probe() { lists = useFolderLists("ws_one", "owner"); return null; }
const draw = async () => { await act(async () => { root.render(createElement(Probe)); await new Promise((done) => setTimeout(done, 50)); }); };

beforeEach(async () => {
  asked = [];
  mockReach = "offline";
  mockPhone = true;
  for (const key of await mockKv.keys()) await mockKv.remove(key);
  await putMirroredNotes(mockCopies, currentEpoch(), "private", "ws_one", [{ ...note("---\nstatus: open\n---\n", "e1"), updatedAt: 1 } as unknown as OpenNote & { updatedAt: number }], () => new Set(), 1);
  globalThis.fetch = (async (url: unknown, init?: { body?: unknown }) => {
    const path = new URL(String(url)).pathname;
    if (mockReach === "offline") throw new Error("no line");
    const body = JSON.parse(String(init?.body ?? "{}")) as { text?: string; expectedNoteId?: string; expectedEtag?: string };
    if (path.endsWith("/files/write")) {
      asked.push(`write ${body.expectedNoteId} ${body.expectedEtag} ${/status: (.*)/.exec(body.text ?? "")?.[1]}`);
      return { status: 200, json: async () => ({ kind: "written", path: TEA, etag: "e2", bytes: 1, conflictCheck: "conditional", forms: { created: [], occupied: [] } }) };
    }
    return { status: 200, json: async () => note("---\nstatus: open\n---\n", "e1") };
  }) as unknown as typeof fetch;
  root = createRoot(document.createElement("div"));
  await draw();
});
afterEach(() => { act(() => root.unmount()); globalThis.fetch = saved; });

test("a phone keeps the change, and sends it once the line is back", async () => {
  let answer: string | null = "";
  await act(async () => { answer = await lists!.setProperty!(TEA, "status", "done"); });
  expect([answer, asked]).toEqual([null, []]);
  expect(await changeStore(mockKv, "ws_one").list()).toMatchObject([{ noteId: "tea", value: "done" }]);
  mockReach = "online";
  await draw();
  await draw();
  expect(asked).toEqual(["write tea e1 done"]);
  expect(await changeStore(mockKv, "ws_one").list()).toEqual([]);
});

test("a workspace that isn't open is sent too", async () => {
  await changeStore(mockKv, "ws_two").add({ id: "x", noteId: "tea", path: TEA, key: "status", was: "open", value: "parked", at: 1 });
  mockReach = "online";
  await draw();
  await draw();
  expect(asked).toEqual(["write tea e1 parked"]);
});

test("a browser refuses, as it does today", async () => {
  mockPhone = false;
  act(() => root.unmount());
  root = createRoot(document.createElement("div"));
  await draw();
  let answer: string | null = null;
  await act(async () => { answer = await lists!.setProperty!(TEA, "status", "done"); });
  expect(answer).not.toBeNull();
  expect(await changeStore(mockKv, "ws_one").list()).toEqual([]);
});
