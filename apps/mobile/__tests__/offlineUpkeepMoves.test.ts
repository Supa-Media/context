/**
 * @jest-environment jsdom
 */

/**
 * What a rename, archive or delete queued offline in a workspace that is not on
 * screen is sent through (`liveConsole/useOfflineUpkeep.ts`): the workspace's
 * object, by the gateway, and Convex only where the object leaves it.
 *
 * 2026-12-30 (Dev2): the background drain sent them straight to Convex, whose
 * stopped copy of the tree said "That file does not exist." of every note made
 * since, and the change was set aside as refused.
 *
 * Sabotage: hand `queuedOpSender` the bare actions in `useOfflineUpkeep.ts` and
 * the first case fails; drop `entryMoves.ts`'s "nobody could ask" rule and the
 * second does; drop the `SYNCING` line in `queuedWrite.ts` and the third does.
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const convexCalls: string[] = [];
jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  const { ConvexError: Refusal } = require("convex/values") as typeof import("convex/values");
  return {
    useConvex: () => ({ query: async () => { convexCalls.push("discovery"); return []; } }),
    useAction: (ref: never) => async () => {
      convexCalls.push(getFunctionName(ref));
      throw new Refusal({ code: "FILE_NOT_FOUND", message: "That file does not exist." });
    },
  };
});
const mockGrant = jest.fn(async (_args: unknown, _refresh?: unknown) => ({ accessToken: "tok", expiresAt: Date.now() + 600_000, scopes: [] }));
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockGrant }));
type Read = (workspaceId: string, path: string) => Promise<unknown>;
let mockDrain: { read: Read; stored: Read; op: (workspaceId: string, op: unknown) => Promise<unknown> } | null = null;
jest.mock("../features/offline/useBackgroundDrain", () => ({ useBackgroundDrain: (given: never) => { mockDrain = given; } }));
jest.mock("../features/console/collaboration/useSendClosedNotes", () => ({ useSendClosedNotes: () => undefined }));
jest.mock("../features/console/liveConsole/useSendWaitingMail", () => ({ useSendWaitingMail: () => undefined }));
jest.mock("../features/offline/useMirrorSync", () => ({ useMirrorSync: () => undefined }));
jest.mock("../features/offline/useNodeFeed", () => ({ useNodeFeed: () => undefined }));
jest.mock("../features/offline/mirrorStatus", () => ({ useMirrorStatuses: () => new Map() }));

import { useReadNotes } from "../features/console/files/useReadNotes";
import { useOfflineUpkeep } from "../features/console/liveConsole/useOfflineUpkeep";

const NOTE = "projects/new.md";
let replies: { status: number; body: unknown }[] = [];
let sent: { url: string; body: unknown }[] = [];
let root: ReturnType<typeof createRoot>;
const realFetch = globalThis.fetch;

beforeEach(() => {
  convexCalls.length = 0;
  mockGrant.mockClear();
  sent = [];
  globalThis.fetch = jest.fn(async (url: string, init: { body: string }) => {
    sent.push({ url, body: JSON.parse(init.body) });
    const next = replies.shift()!;
    return { status: next.status, json: async () => next.body };
  }) as unknown as typeof fetch;
  const action = (async () => null) as never;
  const Probe = () => {
    useOfflineUpkeep({ writeNoteAction: action, syncManifestAction: action, readNotesAction: action, selectedContextId: "w-open" as never, liveWorkspaces: undefined });
    return null;
  };
  root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Probe)));
});
afterEach(() => {
  act(() => root.unmount());
  globalThis.fetch = realFetch;
});

const moved = (to: string) => ({ status: 200, body: { kind: "moved", from: NOTE, to, paths: [to], etag: "e2" } });
const op = (kind: string, more: object = {}) => ({ id: "o1", kind, path: NOTE, baseEtag: "c2.v1", state: "pending", attempts: 0, updatedAt: 1, ...more });

test("each change goes to its own workspace's object, with the version it was asked about", async () => {
  replies = [moved("projects/named.md"), moved("archive/projects/new.md"), moved(".context/trash/s/projects/new.md")];
  expect(await mockDrain!.op("w-other", op("move", { to: "projects/named.md" }))).toEqual({ kind: "done", to: "projects/named.md", etag: "e2" });
  expect(await mockDrain!.op("w-other", op("archive"))).toMatchObject({ kind: "done" });
  expect(await mockDrain!.op("w-other", op("trash"))).toMatchObject({ kind: "done" });
  expect(sent.map(({ url, body }) => [new URL(url).pathname, body])).toEqual([
    ["/files/move", { from: NOTE, to: "projects/named.md", expectedEtag: "c2.v1" }],
    ["/files/move", { from: NOTE, archive: true, expectedEtag: "c2.v1" }],
    ["/files/trash", { path: NOTE, expectedEtag: "c2.v1" }],
  ]);
  expect(mockGrant.mock.calls.map(([args]) => args)).toEqual(Array(3).fill({ workspaceId: "w-other" }));
  expect(convexCalls).toEqual([]);
});

test("a gateway that cannot answer leaves the change queued, never set aside", async () => {
  replies = [{ status: 503, body: { error: "unavailable" } }];
  expect(await mockDrain!.op("w-other", op("move", { to: "projects/named.md" }))).toMatchObject({ kind: "failed" });
});

test("a change the object has made and is still telling the control plane is done", async () => {
  replies = [{ status: 503, body: { error: "mirror_pending" } }];
  expect(await mockDrain!.op("w-other", op("trash"))).toEqual({ kind: "done" });
});

test("a refusal is the object's, and Convex is not asked", async () => {
  replies = [{ status: 409, body: { error: "changed", currentEtag: "e9" } }];
  expect(await mockDrain!.op("w-other", op("move", { to: "projects/named.md" }))).toMatchObject({ kind: "conflict", currentEtag: "e9" });
  expect(convexCalls).toEqual([]);
});

test("a pending link and a taken name read the object for the queued workspace without discovering slugs", async () => {
  const body = { kind: "file", path: NOTE, text: "kept", etag: "c2.v2", visibility: "team", inherited: "team", exception: false, readOnly: false, encrypted: false };
  replies = [{ status: 200, body }, { status: 200, body }];
  expect(await mockDrain!.read("w-left", NOTE)).toEqual({ text: "kept", etag: "c2.v2" });
  expect(await mockDrain!.stored("w-right", NOTE)).toEqual({ text: "kept", etag: "c2.v2" });
  expect(mockGrant.mock.calls.map(([args]) => args)).toEqual([{ workspaceId: "w-left" }, { workspaceId: "w-right" }]);
  expect(sent.map(({ url }) => new URL(url).pathname)).toEqual(["/files/read", "/files/read"]);
  expect(sent.map(({ body }) => body)).toEqual(Array(2).fill({ path: NOTE, background: true }));
  expect(convexCalls).toEqual([]);
});

test("a gateway outage cannot turn an occupied name into a free one", async () => {
  replies = [{ status: 503, body: { error: "unavailable" } }];
  await expect(mockDrain!.stored("w-other", NOTE)).rejects.toBeDefined();
  expect(convexCalls).toEqual([]);
});

test("a legacy workspace still checks the queued note against its control plane", async () => {
  replies = [{ status: 409, body: { error: "not_object" } }];
  expect(await mockDrain!.read("w-other", NOTE)).toBeNull();
  expect(sent).toHaveLength(1);
  expect(convexCalls).toEqual(["functions/files:readNote"]);
});

test("a batch uses the requested workspace's grant without a workspace list query", async () => {
  let read!: ReturnType<typeof useReadNotes>;
  function Batch() {
    read = useReadNotes();
    return null;
  }
  act(() => root.render(createElement(Batch)));
  const results = [{ path: NOTE, outcome: "deferred" }];
  replies = [{ status: 200, body: { results } }];
  expect(await read({ workspaceId: "w-other" as never, paths: [NOTE], plain: true })).toMatchObject({ results });
  expect(mockGrant).toHaveBeenCalledWith({ workspaceId: "w-other" }, false);
  expect(sent.map(({ url }) => new URL(url).pathname)).toEqual(["/files/read-many"]);
  expect(convexCalls).toEqual([]);
});
