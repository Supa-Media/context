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
import { holdOpenNote, timesReplaced } from "../features/console/files/openEdits";
import { GATHER_MS, LOOK_BEHIND_MS, LOOK_MS, QUIET_MS, SPREAD_MS, useMacLive } from "../features/console/files/fileBrowser/useMacLive";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom has none; only the gateway makes a signal.
Object.defineProperty(globalThis.crypto, "randomUUID", { value: () => `${Math.random().toString(16).slice(2, 10).padEnd(8, "0")}-0000-4000-8000-000000000000`, configurable: true });

const file = (path: string) => ({ kind: "file", name: path, path, visibility: "private" });
const page = (paths: string[]) => ({ path: "", folderDefault: "private", entries: paths.map(file), truncated: false, manifestUsable: true });
const note = (text: string, version: number) =>
  ({ path: "a.md", noteId: "n", text, etag: `n-${version}`, readOnly: false, visibility: "private", inherited: "private", exception: false }) as any;

let root: Root | null = null;
let hidden = false;
Object.defineProperty(document, "visibilityState", { get: () => (hidden ? "hidden" : "visible"), configurable: true });
const show = (on: boolean) => act(() => { hidden = !on; document.dispatchEvent(new Event("visibilitychange")); });
beforeEach(() => { hidden = false; jest.spyOn(Math, "random").mockReturnValue(0); jest.useFakeTimers(); mockSockets.length = 0; });
afterEach(() => { act(() => root?.unmount()); root = null; jest.useRealTimers(); jest.restoreAllMocks(); });

function open(options: { device?: unknown; isOwner?: boolean } = { device: () => {}, isOwner: true }) {
  const world = {
    editor: { current: editorReducer(emptyEditor, { type: "opened", note: note("one", 1) }) as EditorState },
    listFiles: jest.fn(async (_: { path: string }) => page(["a.md"]) as any),
    readNote: jest.fn(async (_: { path: string }) => note("one", 1)),
    landed: [] as [string, any][],
    gone: [] as string[][],
    order: [] as string[],
  };
  let stamp = 0;
  const deps = {
    options, workspaceId: "w1", workspaceGenerationRef: { current: { epoch: 1 } }, listFiles: world.listFiles, readNote: world.readNote,
    dispatch: (action: any) => void (world.editor.current = editorReducer(world.editor.current, action)),
    editorRef: world.editor, expanded: new Set(), selectedPath: "a.md", nextListingStamp: () => ++stamp, openRun: { current: 1 },
    landPage: (folder: string, next: any) => (world.order.push("landed"), void world.landed.push([folder, next])), onVanished: (paths: string[]) => (world.order.push("gone"), void world.gone.push(paths)),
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
  // Said before the list lands without it, so its tab is held when the tab strip looks.
  expect(w.gone).toEqual([["a.md"]]);
  expect(w.order.slice(-2)).toEqual(["gone", "landed"]);
});

test("the first change after a quiet moment is read at once, and those close behind it in one look", async () => {
  const w = open();
  await pass(GATHER_MS + QUIET_MS);
  w.readNote.mockClear();
  await signal("note");
  await pass(0);
  expect(w.readNote).toHaveBeenCalledTimes(1);
  for (let i = 0; i < 5; i += 1) await signal("note");
  await pass(0);
  expect(w.readNote).toHaveBeenCalledTimes(1);
  await pass(GATHER_MS + SPREAD_MS);
  expect(w.readNote).toHaveBeenCalledTimes(2);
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

test("a cell being typed in, or a menu open on a row, holds the note until it is done", async () => {
  const w = open();
  await pass(GATHER_MS);
  w.readNote.mockResolvedValue(note("two", 2));
  const release = holdOpenNote();
  await signal("tree");
  await pass(GATHER_MS);
  expect(w.editor.current.draft).toBe("one");
  release();
  release();
  const before = timesReplaced();
  await signal("note");
  await pass(GATHER_MS);
  expect(w.editor.current.draft).toBe("two");
  expect(timesReplaced()).toBe(before + 1);
});

test("a note moved, or gone with its folder, is said to have left its name, once, typed in or not", async () => {
  const w = open();
  await pass(GATHER_MS);
  w.readNote.mockResolvedValue({ ...note("two", 2), path: "area/a.md" });
  w.editor.current = editorReducer(w.editor.current, { type: "edited", text: "one and more" });
  await signal("tree");
  await pass(GATHER_MS);
  await signal("tree");
  await pass(GATHER_MS);
  expect(w.gone).toEqual([["a.md"]]);
  expect(w.editor.current).toMatchObject({ path: "a.md", draft: "one and more" });
  act(() => root!.unmount());
  const other = open();
  other.readNote.mockRejectedValue(new ConvexError({ code: "FILE_NOT_FOUND", message: "gone" }));
  await pass(GATHER_MS);
  expect(other.gone).toEqual([["a.md"]]);
});

test("a new note not saved yet is never asked for, nor said to be gone", async () => {
  const w = open();
  w.editor.current = editorReducer(emptyEditor, { type: "opened", note: note("", 0), unsent: true });
  w.listFiles.mockResolvedValue(page([]));
  await pass(LOOK_BEHIND_MS);
  expect(w.readNote).not.toHaveBeenCalled();
  expect(w.gone).toEqual([]);
});

test("out of sight nothing is asked, and coming back is a look", async () => {
  const w = open();
  await pass(GATHER_MS);
  show(false);
  w.listFiles.mockClear();
  await signal("tree");
  await pass(LOOK_BEHIND_MS * 2);
  expect(w.listFiles).not.toHaveBeenCalled();
  show(true);
  await pass(GATHER_MS);
  expect(w.listFiles).toHaveBeenCalledTimes(1);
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

test("a computer that is asleep changes nothing on screen; a folder that is gone goes", async () => {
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
