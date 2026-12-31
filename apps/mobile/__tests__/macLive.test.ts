/** @jest-environment jsdom */
/* eslint-disable @typescript-eslint/no-explicit-any -- the stand-ins for the file browser are loose on purpose */
/** A workspace on a Mac, read again when it changes (`useMacLive.ts`, SUPA-544). */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConvexError } from "convex/values";
jest.mock("react-native", () => ({ Platform: { OS: "web" }, AppState: { currentState: "active" } }));
const mockMint = jest.fn(async () => ({ accessToken: "console-token", scopes: [] }));
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockMint }));
const mockSockets: any[] = [];
jest.mock("../features/console/files/fileBrowser/objectTree", () => ({
  openObjectTree: (options: any) => {
    const socket = { options, closed: false, close: () => void (socket.closed = true), watch: () => {} };
    mockSockets.push(socket);
    return socket;
  },
}));
import { macHead } from "@context/shared/src/treeFrames.cjs";
import { editorReducer, emptyEditor, type EditorState } from "../features/console/files/editor";
import { GATHER_MS, LOOK_BEHIND_MS, LOOK_MS, useMacLive } from "../features/console/files/fileBrowser/useMacLive";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom has none; only the gateway makes a signal.
Object.defineProperty(globalThis.crypto, "randomUUID", { value: () => `${Math.random().toString(16).slice(2, 10).padEnd(8, "0")}-0000-4000-8000-000000000000`, configurable: true });

const file = (path: string) => ({ kind: "file", name: path, path, visibility: "private" });
const page = (paths: string[]) => ({ path: "", folderDefault: "private", entries: paths.map(file), truncated: false, manifestUsable: true });
const note = (text: string, version: number) =>
  ({ path: "a.md", noteId: "n", text, etag: `n-${version}`, readOnly: false, visibility: "private", inherited: "private", exception: false }) as any;

let root: Root | null = null;
beforeEach(() => { jest.useFakeTimers(); mockSockets.length = 0; });
afterEach(() => { act(() => root?.unmount()); root = null; jest.useRealTimers(); });

function open(options: { device?: unknown; isOwner?: boolean } = { device: () => {}, isOwner: true }) {
  const world = {
    editor: { current: editorReducer(emptyEditor, { type: "opened", note: note("one", 1) }) as EditorState },
    listFiles: jest.fn(async (_: { path: string }) => page(["a.md"]) as any),
    readNote: jest.fn(async (_: { path: string }) => note("one", 1)),
    landed: [] as [string, any][],
    gone: [] as string[][],
  };
  let stamp = 0;
  const deps = {
    options, workspaceId: "w1", workspaceGenerationRef: { current: { epoch: 1 } }, listFiles: world.listFiles, readNote: world.readNote,
    dispatch: (action: any) => void (world.editor.current = editorReducer(world.editor.current, action)),
    editorRef: world.editor, expanded: new Set(), selectedPath: "a.md", nextListingStamp: () => ++stamp, openRun: { current: 1 },
    landPage: (folder: string, next: any) => void world.landed.push([folder, next]), onVanished: (paths: string[]) => void world.gone.push(paths),
    listings: { "": page(["a.md"]) }, offlineRef: { current: { reachability: "online" } },
  };
  const Probe = () => (useMacLive(deps as any), null);
  root = createRoot(document.createElement("div"));
  act(() => root!.render(createElement(Probe)));
  return world;
}
const pass = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const signal = (kind: "note" | "tree") => act(async () => { mockSockets[0].options.onServed(true); mockSockets[0].options.onHead(macHead(kind)); });

test("a signal brings the open note's new words, and a list only when the list changed", async () => {
  const w = open();
  await pass(GATHER_MS);
  w.listFiles.mockClear();
  w.readNote.mockResolvedValue(note("two", 2));
  await signal("note");
  await signal("note");
  await pass(GATHER_MS);
  expect(w.editor.current).toMatchObject({ draft: "two", baseline: "two", etag: "n-2", status: "clean" });
  expect(w.readNote).toHaveBeenCalledTimes(2);
  expect(w.listFiles).not.toHaveBeenCalled();
  w.listFiles.mockResolvedValue(page(["b.md"]));
  await signal("tree");
  await pass(GATHER_MS);
  expect(w.landed).toEqual([["", page(["b.md"])]]);
  expect(w.gone).toEqual([["a.md"]]);
});

test("words being typed are never replaced, whether typed before the look or during it", async () => {
  const w = open();
  await pass(GATHER_MS);
  w.readNote.mockClear();
  w.readNote.mockImplementation(async () => {
    w.editor.current = editorReducer(w.editor.current, { type: "edited", text: "one and more" });
    return note("two", 2);
  });
  await signal("note");
  await pass(GATHER_MS);
  expect(w.editor.current).toMatchObject({ draft: "one and more", etag: "n-1", status: "dirty" });
  await signal("note");
  await pass(GATHER_MS);
  expect(w.readNote).toHaveBeenCalledTimes(1);
});

test("an answer older than a save made meanwhile is dropped", async () => {
  const w = open();
  await pass(GATHER_MS);
  w.readNote.mockImplementation(async () => {
    w.editor.current = { ...w.editor.current, draft: "three", baseline: "three", etag: "n-3", status: "saved" };
    return note("two", 2);
  });
  await signal("note");
  await pass(GATHER_MS);
  expect(w.editor.current).toMatchObject({ draft: "three", etag: "n-3" });
});

test("a Mac that is asleep changes nothing on screen; a folder that is gone goes", async () => {
  const w = open();
  await pass(GATHER_MS);
  w.readNote.mockRejectedValue(new ConvexError({ code: "MAC_ASLEEP", message: "asleep" }));
  w.listFiles.mockRejectedValue(new ConvexError({ code: "MAC_ASLEEP", message: "asleep" }));
  await signal("tree");
  await pass(GATHER_MS);
  expect(w.landed).toEqual([]);
  expect(w.editor.current.draft).toBe("one");
  w.listFiles.mockRejectedValue(new ConvexError({ code: "FILE_NOT_FOUND", message: "gone" }));
  await signal("tree");
  await pass(GATHER_MS);
  expect(w.landed).toEqual([["", null]]);
});

test("a member opens no socket and looks now and then; an owner behind a signal looks less often", async () => {
  const member = open({ device: () => {}, isOwner: false });
  await pass(GATHER_MS);
  expect(mockSockets).toHaveLength(0);
  expect(member.listFiles).toHaveBeenCalledTimes(1);
  await pass(LOOK_MS + GATHER_MS);
  expect(member.listFiles).toHaveBeenCalledTimes(2);
  act(() => root!.unmount());
  const owner = open();
  await signal("note");
  await pass(LOOK_MS + GATHER_MS);
  const before = owner.listFiles.mock.calls.length;
  await pass(LOOK_BEHIND_MS + GATHER_MS);
  expect(owner.listFiles.mock.calls.length).toBe(before + 1);
  act(() => root!.unmount());
  root = null;
  expect(mockSockets[0].closed).toBe(true);
});

test("a workspace in the cloud is left to its own live tree", async () => {
  const w = open({ isOwner: true });
  await pass(LOOK_BEHIND_MS);
  expect(mockSockets).toHaveLength(0);
  expect(w.listFiles).not.toHaveBeenCalled();
  expect(w.readNote).not.toHaveBeenCalled();
});
