/** @jest-environment jsdom */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConvexError } from "convex/values";
import { writeNoteProperty } from "../features/console/files/listBlock/writeProperty";
import type { FolderListSource } from "../features/console/files/listBlock/model";
import type { ReadNote } from "../features/console/files/useReadNote";
import type { WriteNote } from "../features/console/files/useWriteNote";
import type { OpenNote } from "../features/console/files/types";
import { memoryStore } from "../features/offline/memory";
import { setCurrentAccount } from "../features/offline/account";
import { filedStore } from "../features/offline/filed";
import { currentEpoch, endSession } from "../features/offline/epoch";
import { putMirroredNotes } from "../features/offline/mirror";
import { publishMirrorListed } from "../features/offline/mirrorEvents";
import { memoryMirrorStore } from "../features/offline/mirrorStoreCore";
import { changeIO } from "../features/offline/changes/changeIO";
import { changesWaiting, changeStore } from "../features/offline/changes/changeStore";
import { sendChanges, type ChangeIO } from "../features/offline/changes/sendChanges";
import { waitingLists, sendWaiting } from "../features/offline/changes/waitingLists";
import { useWaitingLists } from "../features/offline/changes/useWaitingLists";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../features/offline/deviceFirst", () => ({ deviceFirst: () => true }));
jest.mock("../features/offline/store", () => ({ openStore: () => mockOpen() }));
jest.mock("../features/offline/savedCopies", () => ({
  openSavedCopies: async () => mockCopies, cleanUpOwed: () => false,
}));
let mockCopies = memoryMirrorStore();
let device = memoryStore();
const mockOpen = () => filedStore(device);
const path = "tasks/a.md";
const change = { path, noteId: "a", key: "status", was: "open", value: "done", at: 1, id: "c" };
const note = { path, noteId: "a", etag: "v1", text: "---\nstatus: open\n---\nWords.\n" };
const io: ChangeIO = { read: async () => note, write: async () => "saved" };
let online = false;
let store = changeStore(device, "ws");
let serial = 0;
const source: FolderListSource = {
  load: async () => ({ notes: [{ path, noteId: "a", properties: { status: "open" } }], complete: true }),
  setProperty: async () => online ? null : "That note could not be opened.",
  isOffline: () => !online,
};
const lists = (patch: Partial<FolderListSource> = {}) => waitingLists({ ...source, ...patch }, {
  workspaceId: "ws", store, online: () => online, mine: () => true, send: () => {}, newId: () => "pick" + ++serial,
});
const shown = async (list: FolderListSource) => (await list.load("tasks", false))?.notes[0]?.properties.status;
let root: Root | undefined;
beforeEach(() => {
  endSession();
  setCurrentAccount("first");
  device = memoryStore();
  mockCopies = memoryMirrorStore();
  store = changeStore(mockOpen(), "ws");
  online = false;
  serial = 0;
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  setCurrentAccount(null);
  jest.useRealTimers();
});

test("1. editing from an old list does not approve a value never seen", async () => {
  await store.add({ ...change, theirs: "parked" });
  await lists().setProperty!(path, "status", "review");
  const sent = await sendChanges(store, { ...io, read: async () => ({ ...note, text: note.text.replace("open", "parked") }) });
  expect([sent.saved, sent.left.map(x => x.why)]).toEqual([0, ["asked"]]);
});

test("2. an earlier save fails last, within the same clock tick", async () => {
  jest.useFakeTimers();
  let start!: () => void;
  const started = new Promise<void>(resolve => { start = resolve; });
  let finish!: (answer: string) => void;
  const reply = new Promise<string>(resolve => { finish = resolve; });
  const list = lists({ setProperty: async () => { start(); return reply; } });
  online = true;
  const first = list.setProperty!(path, "status", "review");
  await started;
  online = false;
  await list.setProperty!(path, "status", "done");
  finish("That note could not be opened.");
  await first;
  expect(await store.list()).toMatchObject([{ id: "pick2", value: "done", tried: "review" }]);
});

test.each(["asked", "refused"])("4. an online edit over a %s entry uses the ordinary writer", async why => {
  await store.add(change);
  await sendChanges(store, { ...io, read: async () => why === "asked"
    ? { ...note, text: note.text.replace("open", "parked") } : { ...note, readOnly: true } });
  online = true;
  let answer: string | null = "Try again.";
  const list = lists({
    load: async () => ({ notes: [{ path, noteId: "a", properties: { status: "parked" } }], complete: true }),
    setProperty: async () => answer,
  });
  const first = await list.setProperty!(path, "status", "review");
  const kept = (await store.list()).length;
  answer = null;
  expect([first, kept, await list.setProperty!(path, "status", "review"), await store.list()]).toEqual(["Try again.", 1, null, []]);
});

test("4. an unrelated missing row and an unreadable queue do not block online edits", async () => {
  await store.add(change);
  online = true;
  const other = await lists().setProperty!("tasks/b.md", "status", "review");
  const [key] = await device.keys();
  await device.set(key!, "{");
  expect([other, await lists().setProperty!(path, "status", "review"), await device.get(key!)]).toEqual([null, null, "{"]);
});

test.each(["readOnly", "encrypted", "denied"])("5. a %s refusal stays filed but is hidden and counted", async reason => {
  await store.add(change);
  await sendChanges(store, { read: async () => ({ ...note, [reason]: true }), write: async () => "refused" });
  expect(await store.list()).toMatchObject([{ refused: expect.any(String) }]);
  expect([await shown(lists()), await changesWaiting(mockOpen())]).toEqual(["open", { pending: 0, conflicted: 1 }]);
});

test.each(["STORAGE_UNSAFE", "429", "500", "599"])("6. %s stops both reads and writes", async code => {
  const fail = async () => { throw new ConvexError({ code, message: code }); };
  const gateway = changeIO({ readNote: fail, writeNote: fail, whereIs: async () => null });
  const answers = await Promise.allSettled([gateway.read("a", path), gateway.write(path, note.text, "v1", "a")]);
  expect(answers.map(answer => answer.status)).toEqual(["rejected", "rejected"]);
});

test("6. three conflicts leave the note busy", async () => {
  await store.add(change);
  let calls = 0;
  const sent = await sendChanges(store, { ...io, write: async () => { calls++; return "conflict"; } });
  expect([calls, sent.left.map(x => x.why), (await store.list()).length]).toEqual([3, ["busy"], 1]);
});

test("7. invalid values get the same answer before being queued as online", async () => {
  const value = "two\nlines";
  const expected = await writeNoteProperty({ read: async () => note, write: async () => {} }, path, "status", value);
  expect(expected).not.toBeNull();
  expect([await lists().setProperty!(path, "status", value), await store.list()]).toEqual([expected, []]);
});

test("7. a value trimmed by the folder writer also sends offline without touching the body", async () => {
  let expected = "", saved = "";
  const value = " review ";
  expect(await writeNoteProperty({ read: async () => note, write: async (_, text) => { expected = text; } }, path, "status", value)).toBeNull();
  expect(await lists().setProperty!(path, "status", value)).toBeNull();
  await sendChanges(store, { ...io, write: async (_, text) => { saved = text; return "saved"; } });
  expect(saved).toBe(expected);
  expect(saved).toBe(note.text.replace("open", "review"));
});

test("9. the list hears once when its saved value expires", async () => {
  jest.useFakeTimers();
  const list = lists();
  await store.add(change);
  let calls = 0;
  const stop = list.subscribe!(() => calls++);
  await sendWaiting("ws", store, io);
  calls = 0;
  await jest.advanceTimersByTimeAsync(14_999);
  expect([calls, await shown(list)]).toEqual([0, "done"]);
  await jest.advanceTimersByTimeAsync(15_001);
  stop();
  expect([calls, await shown(list)]).toEqual([1, "open"]);
});

// Drive the real hook through a mounted list. Only the storage device and network are local doubles.
const missing = () => new ConvexError({ code: "FILE_NOT_FOUND", message: "Missing" });
const mount = (opts: { readOnly?: boolean; read?: ReadNote } = {}) => {
  const base = opts.readOnly ? { load: source.load } : source;
  const writes: string[] = [];
  const read: ReadNote = opts.read ?? (async ({ path }) => ({ ...note, path } as Awaited<ReturnType<ReadNote>>));
  const write: WriteNote = async ({ workspaceId, path, text }) => {
    writes.push([workspaceId, path, /status: (.*)/.exec(text)?.[1]].join(" "));
    return { path } as Awaited<ReturnType<WriteNote>>;
  };
  let list: FolderListSource;
  function Probe() {
    list = useWaitingLists(base, "ws", "team", online ? "online" : "offline", read, write)!;
    return null;
  }
  root = createRoot(document.createElement("div"));
  return {
    writes,
    async draw() {
      await act(async () => { root!.render(createElement(Probe)); });
      return list!;
    },
  };
};

test("3. a list mounted after sign-out and before sign-in cannot keep using the previous account", async () => {
  await store.add(change);
  endSession({ keepTyping: true });
  // The old account is still current while sign-out finishes. No second epoch bump follows.
  const hook = mount();
  const old = await hook.draw();
  setCurrentAccount("second");
  const second = await hook.draw();
  const before = await shown(second);
  await second.setProperty!(path, "status", "review");
  const filed = (await changeStore(mockOpen(), "ws").list()).map(x => x.value);
  const stale = await shown(old);
  online = true;
  await hook.draw();
  setCurrentAccount("first");
  expect([before, filed, stale, hook.writes, (await changeStore(mockOpen(), "ws").list()).map(x => x.value)])
    .toEqual(["open", ["review"], "open", ["ws tasks/a.md review"], ["done"]]);
});

test("3. switching accounts during a read stops the send and the store write", async () => {
  await store.add(change);
  online = true;
  const hook = mount({ read: async () => {
    setCurrentAccount("second");
    return { ...note } as Awaited<ReturnType<ReadNote>>;
  } });
  await hook.draw();
  setCurrentAccount("first");
  expect([hook.writes, await store.list()]).toEqual([[], [change]]);
});

test("6. a missing note retries at 1, 5, 15 and 30 minutes and a mirror listing preserves the delay", async () => {
  jest.useFakeTimers();
  await store.add(change);
  online = true;
  let calls = 0;
  const hook = mount({ read: async () => { calls++; throw missing(); } });
  await hook.draw();
  expect(calls).toBe(1);
  for (const minutes of [1, 5, 15, 30, 30]) {
    const previous = calls;
    await jest.advanceTimersByTimeAsync(minutes * 60_000 - 1);
    expect(calls).toBe(previous);
    await jest.advanceTimersByTimeAsync(1);
    expect(calls).toBe(previous + 1);
  }
  publishMirrorListed("ws");
  await jest.advanceTimersByTimeAsync(0);
  expect(calls).toBe(7);
  await jest.advanceTimersByTimeAsync(60_000);
  expect(calls).toBe(7);
  await jest.advanceTimersByTimeAsync(29 * 60_000);
  expect(calls).toBe(8);
});

test("6. a failed read lets another workspace send, and the failed note goes last next time", async () => {
  jest.useFakeTimers();
  await store.addMany([change, { ...change, noteId: "b", id: "b", path: "b.md" }]);
  await changeStore(mockOpen(), "other").add(change);
  online = true;
  const hook = mount({ read: async ({ workspaceId, path: at }) => {
    if (workspaceId === "ws" && at === path) throw new Error("unavailable");
    return { ...note, path: at, noteId: at === path ? "a" : "b" } as Awaited<ReturnType<ReadNote>>;
  } });
  await hook.draw();
  expect(hook.writes).toEqual(["other tasks/a.md done"]);
  await jest.advanceTimersByTimeAsync(60_000);
  expect(hook.writes).toEqual(["other tasks/a.md done", "ws b.md done"]);
});

test.each([true, false])("8. another workspace can find a moved private note with open list readOnly=%s", async readOnly => {
  await changeStore(mockOpen(), "other").add(change);
  const moved = "archive/a.md";
  await putMirroredNotes(mockCopies, currentEpoch(), "private", "other", [
    { ...note, path: moved, updatedAt: 1, visibility: "private", inherited: "private", exception: false, encrypted: false, readOnly: false } as OpenNote & { updatedAt: number },
  ], () => new Set(), 1);
  online = true;
  const hook = mount({ readOnly, read: async ({ path }) => {
    if (path !== moved) throw missing();
    return { ...note, path } as Awaited<ReturnType<ReadNote>>;
  } });
  await hook.draw();
  expect(hook.writes).toEqual(["other archive/a.md done"]);
});

test("a direct save to a reused path does not answer the former note's question", async () => {
  await store.add({ ...change, theirs: "review" });
  online = true;
  const list = lists({ load: async () => ({ notes: [{ path, noteId: "replacement", properties: {} }], complete: true }) });
  expect(await list.setProperty!(path, "status", "parked")).toBeNull();
  expect(await store.list()).toEqual([{ ...change, theirs: "review" }]);
});

test("an edit after a clock rollback still comes after the persisted pick", async () => {
  const future = Date.now() + 86_400_000;
  await store.add({ ...change, at: future });
  expect(await lists().setProperty!(path, "status", "review")).toBeNull();
  const [next] = await store.list();
  expect(next?.value).toBe("review");
  expect(next!.at).toBeGreaterThan(future);
});

test("a refused field retries on reconnect, never on another note's timer", async () => {
  jest.useFakeTimers();
  await store.addMany([change, { ...change, noteId: "b", id: "b", path: "b.md" }]);
  let attempts = 0;
  online = true;
  const hook = mount({ read: async ({ path: at }) => {
    if (at !== path) throw missing();
    attempts++;
    return { ...note, readOnly: true } as Awaited<ReturnType<ReadNote>>;
  } });
  await hook.draw();
  await jest.advanceTimersByTimeAsync(60_000);
  expect(attempts).toBe(1);
  online = false;
  await hook.draw();
  online = true;
  await hook.draw();
  expect(attempts).toBe(2);
});
