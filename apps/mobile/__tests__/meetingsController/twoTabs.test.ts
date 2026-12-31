import { forgetAllMeetings } from "../../features/meetings/local";
import { resumeRowFor } from "../../features/meetings/resume";
import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { fakeSegment } from "../../features/meetings/capture/fake";
import { releaseRecordingLease } from "../../features/recordings/recordingLease";
import { DEVICE, MeetingsController, fakeGateway, fakeRecorder, harness, memoryStore, settle } from "./fixtures";

/**
 * TWO TABS OF ONE BROWSER, ONE MEETING.
 *
 * Every tab of context.lc shares one `localStorage`, so a tab opened while
 * another is recording reads that meeting back as `recording`. Before
 * `recordingLease.ts`, its controller took that as a recording whose process
 * had died and ended it: on 2026-11-30 that filed a 39-minute meeting as its
 * first two minutes, while the recording tab went on for thirty-seven more.
 *
 * Two controllers over one store are two tabs. The Web Locks API is one per
 * browser, so the fake below is shared by both, the way the real one is.
 *
 * ## Sabotage record
 *
 *   `recoverInterruptedRecordings` ignoring the leased set       1 of 3 fail
 *   `start` not taking the lease                                2 of 3 fail
 */

type Held = { name: string; release: () => void };

function fakeLocks() {
  const held: Held[] = [];
  return {
    held,
    request(name: string, _options: unknown, callback: (lock: unknown) => Promise<void>) {
      if (held.some((lock) => lock.name === name)) return Promise.resolve(callback(null));
      const entry: Held = { name, release: () => {} };
      held.push(entry);
      return callback({ name }).finally(() => {
        held.splice(held.indexOf(entry), 1);
      });
    },
    query: async () => ({ held: held.map(({ name }) => ({ name })) }),
  };
}

const originalNavigator = (globalThis as { navigator?: unknown }).navigator;

beforeEach(() => {
  Object.defineProperty(globalThis, "navigator", {
    value: { locks: fakeLocks() },
    configurable: true,
    writable: true,
  });
});

afterEach(() => {
  Object.defineProperty(globalThis, "navigator", {
    value: originalNavigator,
    configurable: true,
    writable: true,
  });
});

describe("a second tab of the same browser", () => {
  test("does not end a meeting another tab is still recording", async () => {
    const store = memoryStore();
    const first = await harness({ store });
    const id = await first.controller.start({ title: "Untitled meeting" });
    first.recorder.emit(fakeSegment("seg-1", 0, "what are some things we want to test"));
    first.clock.advance(2 * 60_000);
    await settle();

    const second = await harness({ store, startAt: first.clock.now() });
    const seen = second.controller.getSnapshot().records.find((r) => r.session.id === id)!;
    expect(seen).toBeUndefined();
    expect(second.controller.getSnapshot().canContinue).toBe(false);
    expect(second.controller.getSnapshot().live).toBeNull();

    await expect(second.controller.start({ title: "Duplicate" })).rejects.toThrow("another tab");
    await second.controller.sync();
    await settle();
    expect(second.gateway.notesWritten()).toBe(0);

    // The recording tab ends it, and files all of it.
    first.recorder.emit(fakeSegment("seg-2", 30 * 60_000, "ship it on Monday"));
    first.clock.advance(37 * 60_000);
    await first.controller.end();
    await first.controller.sync();
    await settle();
    const finished = first.controller.getSnapshot().records.find((r) => r.session.id === id)!;
    expect(finished.session.state).toBe("complete");
    expect(finished.session.transcript).toHaveLength(2);
  });

  test("a lease acquired during the journal read keeps a second tab from rewriting a discard", async () => {
    const store = memoryStore();
    const first = await harness({ store });
    const keys = store.keys;
    let release!: () => void;
    const waiting = new Promise<void>(done => { release = done; });
    const opening = harness({ store: { ...store, keys: async () => { await waiting; return keys(); } } });
    const id = await first.controller.start({ title: "Private" });
    first.controller.setNotes(id, "not for sharing");
    await settle();
    release();
    const second = await opening;
    await first.controller.discard(id);
    await second.controller.sync();
    expect(second.gateway.calls).toEqual([]);
    expect((await harness({ store })).controller.find(id)).toBeUndefined();
  });

  test("still recovers a meeting whose tab is gone", async () => {
    const store = memoryStore();
    const first = await harness({ store });
    const id = await first.controller.start({ title: "Untitled meeting" });
    first.recorder.emit(fakeSegment("seg-1", 0, "what are some things we want to test"));
    first.clock.advance(5 * 60_000);
    await settle();

    // The tab closed or crashed: the browser lets its lock go.
    releaseRecordingLease(id);
    await settle();

    const second = await harness({ store, startAt: first.clock.now() });
    const restored = second.controller.getSnapshot().records.find((r) => r.session.id === id)!;
    expect(restored.session.state).toBe("finalizing");
    expect(restored.interrupted).toBe(true);
  });

  test("the lease goes when the meeting ends", async () => {
    const first = await harness();
    await first.controller.start({ title: "Untitled meeting" });
    const locks = (globalThis as unknown as { navigator: { locks: ReturnType<typeof fakeLocks> } }).navigator.locks;
    expect(locks.held).toHaveLength(1);
    await first.controller.end();
    await settle();
    expect(locks.held).toHaveLength(0);
  });
});

test("an old read returned after a discard cannot resurrect the former recording", async () => {
  const store = memoryStore();
  const first = await harness({ store });
  const id = await first.controller.start({ title: "Private" });
  first.controller.setNotes(id, "not for sharing");
  await settle();
  let resume!: () => void, captured!: () => void;
  const waiting = new Promise<void>(done => { resume = done; });
  const read = new Promise<void>(done => { captured = done; });
  const opening = harness({ store: { ...store, get: async key => {
    const old = await store.get(key);
    captured();
    await waiting;
    return old;
  } } });
  await read;
  await first.controller.discard(id);
  releaseRecordingLease(id);
  await settle();
  resume();
  const second = await opening;
  expect(second.controller.find(id)).toBeUndefined();
  await second.controller.sync();
  expect(second.gateway.calls).toEqual([]);
});

test("a late recovery cannot install a live journal into another workspace", async () => {
  const first = await harness();
  const id = await first.controller.start({ title: "Private" });
  first.controller.setNotes(id, "not in workspace two");
  await settle();
  releaseRecordingLease(id);
  await settle();
  let resume!: () => void, captured!: () => void;
  const waiting = new Promise<void>(done => { resume = done; });
  const read = new Promise<void>(done => { captured = done; });
  const controller = new MeetingsController();
  const config = { workspaceId: "ws-1", gateway: fakeGateway({ canContinue: true }), recorder: fakeRecorder(), device: DEVICE };
  const opening = controller.configure({ ...config, store: { ...first.store, getOrThrow: async key => {
    captured();
    await waiting;
    return first.store.get(key);
  } } });
  await read;
  expect(controller.getSnapshot().canContinue).toBe(false);
  await expect(controller.start({ title: "Too early" })).rejects.toThrow();
  const other = memoryStore();
  await controller.configure({ ...config, workspaceId: "ws-2", store: other });
  resume();
  await opening;
  expect(controller.getSnapshot().workspaceId).toBe("ws-2");
  expect(controller.find(id)).toBeUndefined();
  expect(await other.keys()).toHaveLength(0);
});

test("a verification read error counts as unreadable, never as a deleted recording", async () => {
  const first = await harness();
  const id = await first.controller.start({ title: "Private" });
  await settle();
  releaseRecordingLease(id);
  await settle();
  const second = await harness({ gateway: fakeGateway({ canContinue: true }), store: { ...first.store, getOrThrow: async () => { throw Error("read"); } } });
  expect(second.controller.getSnapshot().unreadable).toBe(1);
  expect(second.controller.getSnapshot().canContinue).toBe(false);
});

test("a remount after the other tab finishes restores Resume", async () => {
  const first = await harness();
  const call = await first.controller.start({ title: "Call" });
  await settle();
  const gateway = fakeGateway({ canContinue: true });
  const other = await harness({ store: first.store, gateway });
  expect(other.controller.getSnapshot().canContinue).toBe(false);
  first.recorder.emit(fakeSegment("seg-final", 0, "still finishing"));
  const release = first.recorder.holdDrain();
  const ending = first.controller.end();
  await settle();
  await other.controller.configure({ workspaceId: "ws-1", store: first.store, recorder: other.recorder, gateway, device: DEVICE });
  expect(other.controller.getSnapshot().canContinue).toBe(false);
  release();
  await ending;
  await settle();
  const next = await first.controller.start({ title: "Another call" });
  await settle();
  await other.controller.configure({ workspaceId: "ws-1", store: memoryStore(), recorder: other.recorder, gateway, device: DEVICE });
  expect(other.controller.getSnapshot().canContinue).toBe(false);
  await first.controller.discard(next);
  await settle();
  await other.controller.configure({ workspaceId: "ws-1", store: first.store, recorder: other.recorder, gateway, device: DEVICE });
  expect(other.controller.getSnapshot().canContinue).toBe(true);
  expect(resumeRowFor({ ...other.controller.getSnapshot(), openNote: null, now: first.clock.now() })
    ?.input.continues.meetingId).toBe(call);
});

test("a failed lease recheck stays blocked, but discard frees Start even before the lease disappears", async () => {
  const first = await harness();
  await first.controller.start({ title: "One" });
  await settle();
  const other = await harness({ store: first.store });
  Object.defineProperty(navigator.locks, "query", { value: async () => { throw Error("query"); } });
  await expect(other.controller.start({ title: "Two" })).rejects.toThrow("another tab");
  await first.controller.discard(first.controller.getSnapshot().live!.session.id);
  await expect(other.controller.start({ title: "Two" })).resolves.toBeTruthy();
});

test("a failed discard marker keeps other tabs from filing the old journal", async () => {
  const store = { ...memoryStore(), durable: true };
  const first = await harness({ store });
  const id = await first.controller.start({ title: "Private" });
  first.controller.setNotes(id, "private notes");
  await first.controller.persistNow(id);
  const write = store.set;
  store.set = async () => { throw Error("quota"); };
  await first.controller.discard(id);
  await settle();
  expect(first.controller.find(id)?.discarding).toBe(true);
  const other = await harness({ store });
  expect(other.controller.find(id)).toBeUndefined();
  expect(other.gateway.held.has(id)).toBe(false);
  const swap = (workspaceId: string) => first.controller.configure({
    workspaceId, store: memoryStore(), recorder: first.recorder, gateway: first.gateway, device: DEVICE,
  });
  await swap("ws-2");
  expect(first.controller.find(id)).toBeUndefined();
  await swap("ws-1");
  expect(first.controller.find(id)?.discarding).toBe(true);
  store.set = write;
  await first.controller.discard(id);
  expect(first.controller.find(id)).toBeUndefined();
  expect(await store.keys()).toEqual([]);
});

test("full sign-out releases pending removals and their leases", async () => {
  const store = { ...memoryStore(), durable: true };
  const first = await harness({ store });
  const id = await first.controller.start({ title: "Private" });
  await settle();
  store.set = async () => { throw Error("quota"); };
  await first.controller.discard(id);
  expect(first.controller.pendingRemoval.has(id)).toBe(true);
  first.controller.leaveAccount({ keep: false });
  await settle();
  expect(first.controller.pendingRemoval.size).toBe(0);
  expect((await navigator.locks.query()).held).toHaveLength(1);
  await forgetAllMeetings({ ...store, remove: async () => {} }).catch(() => {});
  expect((await navigator.locks.query()).held).toHaveLength(1);
  expect((await harness({ store })).controller.find(id)).toBeUndefined();
  await forgetAllMeetings(store);
  await settle();
  expect((await navigator.locks.query()).held).toHaveLength(0);
});

test("failed full sign-out removal resumes only for the returning owner", async () => {
  const store = { ...memoryStore(), durable: true };
  const first = await harness({ store });
  const id = await first.controller.start({ title: "Private" });
  await settle();
  const write = store.set;
  store.set = async () => { throw Error("quota"); };
  await first.controller.discard(id);
  first.controller.leaveAccount({ keep: false });
  await forgetAllMeetings({ ...store, remove: async () => {} }).catch(() => {});
  expect(first.controller.pendingRemoval.size).toBe(0);
  store.set = write;
  await first.controller.configure({ workspaceId: "ws-1", store, recorder: first.recorder, gateway: first.gateway, device: DEVICE });
  expect(first.controller.find(id)).toBeUndefined();
  expect(await store.keys()).toEqual([]);
  expect(first.gateway.held.has(id)).toBe(false);
  await expect(first.controller.start({ title: "Another" })).resolves.toBeTruthy();
});
