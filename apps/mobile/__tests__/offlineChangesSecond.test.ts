/** @jest-environment jsdom */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConvexError } from "convex/values";
import type { FolderListSource } from "../features/console/files/listBlock/model";
import type { ReadNote } from "../features/console/files/useReadNote";
import type { WriteNote } from "../features/console/files/useWriteNote";
import { endSession } from "../features/offline/epoch";
import { memoryStore } from "../features/offline/memory";
import { publishMirrorListed } from "../features/offline/mirrorEvents";
import { changeStore } from "../features/offline/changes/changeStore";
import { changeIO } from "../features/offline/changes/changeIO";
import { sendChanges } from "../features/offline/changes/sendChanges";
import { waitingLists, sendWaiting, type WaitingSource } from "../features/offline/changes/waitingLists";
import { useWaitingLists } from "../features/offline/changes/useWaitingLists";
import { WaitingSign } from "../features/offline/changes/WaitingSign";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../features/offline/deviceFirst", () => ({ deviceFirst: () => true }));
jest.mock("../features/offline/store", () => ({ openStore: () => mockDevice }));
jest.mock("../features/offline/savedCopies", () => ({ openSavedCopies: async () => null }));

const path = "tasks/a.md";
const change = { path, noteId: "a", key: "status", was: "open", value: "done", at: 1, id: "c" };
const asked = { ...change, theirs: "parked" };
const refused = { ...change, refused: "read only" };
const note = {
  path, noteId: "a", etag: "v1", text: "---\nstatus: open\n---\nWords.\n",
  kind: "file", visibility: "team", inherited: "team", encrypted: false, readOnly: false, exception: false,
} as const;
let mockDevice = memoryStore();
let store = changeStore(mockDevice, "ws");
let root: Root;
let online = true;
let sequence = 0;
const source: FolderListSource = {
  load: async () => ({ notes: [{ path, noteId: "a", properties: { status: "open" } }], complete: true }),
  setProperty: async () => online ? null : "That note could not be opened.",
  isOffline: () => !online,
};
const lists = (setProperty: FolderListSource["setProperty"]) => waitingLists({ ...source, setProperty }, {
  workspaceId: "ws", store, online: () => online, mine: () => true, send: () => {}, newId: () => "pick" + ++sequence,
});
beforeEach(() => {
  endSession();
  mockDevice = memoryStore();
  store = changeStore(mockDevice, "ws");
  online = true;
  sequence = 0;
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  jest.useRealTimers();
});

test("1. the online folder writer cannot replace a value the list never showed", async () => {
  await store.add(asked);
  const direct = jest.fn(async () => null);
  const folder = lists(direct);
  expect(await folder.setProperty!(path, "status", "review")).toBeNull();
  expect(direct).not.toHaveBeenCalled();
  expect(await store.list()).toMatchObject([{ was: "open", value: "review" }]);
  const sent = await sendChanges(store, {
    read: async () => ({ ...note, text: note.text.replace("open", "parked") }),
    write: async () => "saved",
  });
  expect([sent.saved, sent.left.map(entry => entry.why)]).toEqual([0, ["asked"]]);
});

test.each([
  { newest: "open", answer: "That note could not be opened." },
  { newest: "review", answer: null },
])("2. a newer pick of $newest survives a hanging direct save", async ({ newest, answer }) => {
  let start!: () => void, finish!: (result: string | null) => void;
  const started = new Promise<void>(resolve => { start = resolve; });
  const result = new Promise<string | null>(resolve => { finish = resolve; });
  const folder = lists(async () => { start(); return result; });
  const first = folder.setProperty!(path, "status", "done");
  await started;
  online = false;
  expect(await folder.setProperty!(path, "status", newest)).toBeNull();
  finish(answer);
  await first;
  expect(await store.list()).toMatchObject([{ value: newest, tried: "done" }]);
  const sent = await sendChanges(store, {
    read: async () => ({ ...note, text: note.text.replace("open", "done") }),
    write: async () => "saved",
  });
  expect(sent).toEqual({ saved: 1, left: [], stopped: false });
});

test.each(["MOVED", "FILE_NOT_FOUND"])("3. a %s during save looks up the same note again", async code => {
  await store.add(change);
  const writes: string[] = [];
  const moved = "archive/a.md";
  const io = changeIO({
    whereIs: async () => writes.length ? moved : path,
    readNote: async at => ({ ...note, path: at }),
    writeNote: async at => {
      writes.push(at);
      if (at === path) throw new ConvexError({ code, message: code });
    },
  });
  const sent = await sendChanges(store, io);
  expect([writes, sent.saved, await store.list()]).toEqual([[path, moved], 1, []]);
});

function mount(base: FolderListSource = source, read: ReadNote = async () => note) {
  let page: FolderListSource & Partial<WaitingSource>;
  const writes: string[] = [];
  const write: WriteNote = async args => {
    writes.push(args.path);
    return { path: args.path } as Awaited<ReturnType<WriteNote>>;
  };
  function Probe() {
    page = useWaitingLists(base, "ws", "team", online ? "online" : "offline", read, write)!;
    return null;
  }
  return {
    writes,
    async draw() {
      await act(async () => { root.render(createElement(Probe)); });
      return page!;
    },
  };
}

test("4. an unanswered question and twenty mirror listings cause no folder reload", async () => {
  jest.useFakeTimers();
  await store.add(asked);
  const load = jest.fn(source.load);
  const page = await mount({ ...source, load }).draw();
  const stop = page.subscribe!(() => { void page.load("tasks", false); });
  for (let i = 0; i < 20; i++) {
    publishMirrorListed("ws");
    await jest.advanceTimersByTimeAsync(0);
  }
  stop();
  expect(load).not.toHaveBeenCalled();
});

test("4. listings do not wake other workspaces or restart the retry clock", async () => {
  jest.useFakeTimers();
  await store.add(change);
  const read = jest.fn<ReadNote>(async () => { throw new ConvexError({ code: "FILE_NOT_FOUND", message: "Missing" }); });
  await mount(source, read).draw();
  await jest.advanceTimersByTimeAsync(60_000);
  expect(read).toHaveBeenCalledTimes(2);
  publishMirrorListed("elsewhere");
  await jest.advanceTimersByTimeAsync(0);
  expect(read).toHaveBeenCalledTimes(2);
  publishMirrorListed("ws");
  await jest.advanceTimersByTimeAsync(0);
  expect(read).toHaveBeenCalledTimes(3);
  await jest.advanceTimersByTimeAsync(60_000);
  expect(read).toHaveBeenCalledTimes(3);
});

test("5. a mounted page stays out after sign-out even if it renders again and reconnects", async () => {
  online = false;
  await store.add(change);
  const hook = mount();
  await hook.draw();
  endSession({ keepTyping: true });
  const after = await hook.draw();
  await after.setProperty!(path, "status", "review");
  online = true;
  const again = await hook.draw();
  expect(hook.writes).toEqual([]);
  expect(await changeStore(mockDevice, "ws").list()).toEqual([change]);
  expect(after).toBe(source);
  expect(again).toBe(source);
});

test("6. readers can see and dismiss a refusal without gaining a writer", async () => {
  online = false;
  await store.add(refused);
  const page = await mount({ load: source.load }).draw();
  expect(page.setProperty).toBeUndefined();
  expect(page.setProperties).toBeUndefined();
  expect(await page.waiting?.list()).toEqual([refused]);
  expect(await page.waiting!.answer(refused, "theirs")).toBe(true);
  expect(await store.list()).toEqual([]);
});

test.each([
  { action: "Choose", entry: asked },
  { action: "Dismiss", entry: refused },
])("7. $action fits on the same text line and invokes only its own action", ({ action, entry }) => {
  const onChoose = jest.fn(), onDismiss = jest.fn();
  const props = { title: "Paint the door", change: entry, say: String, onChoose, onDismiss };
  act(() => root.render(createElement(WaitingSign, props)));
  const button = document.querySelector<HTMLElement>('[role="button"]');
  expect(button?.getAttribute("aria-label")).toBe(action + ": " + props.title);
  expect(button!.textContent).toContain(action);
  if (action === "Dismiss") expect(document.body.textContent).toContain("Not saved");
  // jsdom does no layout. Check that the target doesn't force a second line's worth of height.
  const style = getComputedStyle(button!);
  const line = parseFloat(getComputedStyle(button!.firstElementChild!).lineHeight);
  expect(Math.max(parseFloat(style.height) || 0, parseFloat(style.minHeight) || 0)).toBeLessThanOrEqual(line);
  act(() => button!.click());
  expect([onChoose.mock.calls.length, onDismiss.mock.calls.length]).toEqual(action === "Choose" ? [1, 0] : [0, 1]);
});

test("reconnecting while the direct save hangs cannot consume an undo", async () => {
  let start!: () => void, finish!: (result: null) => void;
  const started = new Promise<void>(resolve => { start = resolve; });
  const result = new Promise<null>(resolve => { finish = resolve; });
  const folder = lists(async () => { start(); return result; });
  const first = folder.setProperty!(path, "status", "done");
  await started;
  online = false;
  await folder.setProperty!(path, "status", "open");
  online = true;
  await sendWaiting("ws", store, { read: async () => note, write: async () => "saved" });
  finish(null);
  await first;
  expect(await store.list()).toMatchObject([{ value: "open", tried: "done" }]);
});

test("a missing list cannot establish which answer the person saw", async () => {
  await store.add(asked);
  const direct = jest.fn(async () => null);
  const list = waitingLists({ load: async () => null, setProperty: direct }, {
    workspaceId: "ws", store, online: () => true, mine: () => true, send: () => {}, newId: () => "x",
  });
  expect(await list.setProperty!(path, "status", "review")).not.toBeNull();
  expect(direct).not.toHaveBeenCalled();
  expect(await store.list()).toEqual([asked]);
});
