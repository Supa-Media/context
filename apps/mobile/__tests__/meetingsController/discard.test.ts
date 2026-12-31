import { expect, jest, test } from "@jest/globals";
import { fakeSegment } from "../../features/meetings/capture/fake";
import { DEVICE, fakeRecorder, harness, memoryStore, settle } from "./fixtures";
import { bucket, writerOver } from "./checkpointFixture";

test("a failed discard retries cleanup after restart and never files the abandoned draft", async () => {
  const { controller, store } = await harness();
  const id = await controller.start({ title: "Discard" });
  controller.setNotes(id, "do not publish");
  const remove = jest.spyOn(store, "remove").mockResolvedValue(undefined);
  await controller.discard(id);
  expect(controller.getSnapshot().live).toBeNull();
  expect(controller.find(id)?.discarding).toBe(true);
  remove.mockRestore();
  const restarted = await harness({ store });
  await settle();
  expect(restarted.controller.find(id)).toBeUndefined();
  expect(restarted.gateway.held.has(id)).toBe(false);
});

test("a transcript arriving during discard cannot replace the pending cleanup journal", async () => {
  const { controller, store, recorder } = await harness();
  const id = await controller.start({ title: "Discard" });
  await settle();
  let resume!: () => void;
  const writing = new Promise<void>(resolve => { resume = resolve; });
  const write = store.set;
  const writes: boolean[] = [];
  store.set = async (key, value) => {
    const removing = JSON.parse(value).discarding === true;
    writes.push(removing);
    if (removing) await writing;
    await write(key, value);
  };
  store.remove = async () => {};
  const discarding = controller.discard(id);
  recorder.emit(fakeSegment(id + "-mic-0-s000", 0, "late"));
  await expect(controller.persistNow(id)).rejects.toThrow();
  resume();
  await discarding;
  await settle();
  expect(writes).toEqual([true]);
  expect(controller.find(id)?.discarding).toBe(true);
});

test("a remount during recorder shutdown cannot restore a discarded live draft", async () => {
  const { controller, store, recorder, gateway } = await harness();
  const id = await controller.start({ title: "Leaving" });
  controller.setNotes(id, "never file");
  const release = recorder.holdStop();
  const removing = controller.discard(id);
  await settle();
  await controller.configure({ workspaceId: "ws-1", store, recorder: fakeRecorder(), gateway, device: DEVICE });
  release();
  await removing;
  expect(controller.getSnapshot().live).toBeNull();
  expect(controller.find(id)).toBeUndefined();
  expect((await harness({ store })).controller.find(id)).toBeUndefined();
});

test("leaving an account cannot flush an ordinary draft over the discard marker", async () => {
  const { controller, store } = await harness();
  const id = await controller.start({ title: "Leaving" });
  await settle();
  let release!: () => void;
  const waiting = new Promise<void>(done => { release = done; });
  const write = store.set;
  const writes: boolean[] = [];
  store.set = async (key, value) => {
    writes.push(JSON.parse(value).discarding === true);
    await write(key, value);
    await waiting;
  };
  const removing = controller.discard(id);
  controller.setNotes(id, "late typing");
  controller.leaveAccount({ keep: true });
  release();
  await removing;
  expect(writes).toEqual([true]);
  expect((await harness({ store })).controller.find(id)).toBeUndefined();
});

test("discard stops capture even when the marker cannot be written", async () => {
  const { controller, store, recorder } = await harness();
  const id = await controller.start({ title: "Stopping" });
  await settle();
  store.set = async () => { throw Error("disk full"); };
  await controller.discard(id);
  expect(recorder.state).toBe("stopped");
  expect(controller.find(id)?.discarding).toBe(true);
  expect(controller.getSnapshot().captureError).toContain("Try again");
});

test("a discard between segment acceptance and checkpoint prevents the later write", async () => {
  const { controller, gateway, recorder } = await harness();
  const id = await controller.start({ title: "Private" });
  recorder.emit(fakeSegment(id + "-mic-0-s000", 0, "never checkpoint"));
  const send = gateway.putSegments.bind(gateway);
  let release!: () => void;
  let started!: () => void;
  const began = new Promise<void>(resolve => { started = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  gateway.putSegments = async (...args) => { started(); await gate; return send(...args); };
  const checkpoint = jest.fn(async () => null);
  gateway.checkpoint = checkpoint;
  const sending = controller.sync();
  await began;
  await controller.discard(id);
  release();
  await sending;
  expect(checkpoint).not.toHaveBeenCalled();
  expect(controller.find(id)).toBeUndefined();
});

test("a second recording waits until discard has released the first device", async () => {
  const { controller, recorder } = await harness();
  const id = await controller.start({ title: "First" });
  const finish = recorder.holdStop();
  const removing = controller.discard(id);
  const starting = controller.start({ title: "Second" });
  await settle();
  expect(recorder.calls.filter(call => call === "start")).toHaveLength(1);
  finish();
  await removing;
  expect((await starting)).not.toBe(id);
  expect(recorder.state).toBe("recording");
});

test("discard during a checkpoint read blocks the later conditional write", async () => {
  const notes = bucket();
  const read = notes.readNote;
  let resume!: () => void, enter!: () => void;
  const waiting = new Promise<void>(done => { resume = done; });
  const started = new Promise<void>(done => { enter = done; });
  notes.readNote = async input => { enter(); await waiting; return read(input); };
  const tab = await harness({ gateway: writerOver(notes) });
  const id = await tab.controller.start({ title: "Call" });
  tab.recorder.emit(fakeSegment("seg-1", 0, "already saved"));
  await tab.controller.sync();
  tab.recorder.emit(fakeSegment("seg-2", 20000, "discard this update"));
  const saving = tab.controller.sync();
  await started;
  const removing = tab.controller.discard(id);
  resume();
  await Promise.all([saving, removing]);
  expect(notes.writes()).toBe(1);
  // The note saved before it goes to the trash with the discard, without the update.
  expect(notes.trashed).toHaveLength(1);
  expect(notes.trashed[0]).not.toContain("discard this update");
});

test.each([
  ["discarded", "the first save"], ["discarded", "a later save"], ["reset", "the first save"], ["reset", "a later save"],
])("a meeting %s while the device writes down %s sends nothing", async (how, which) => {
  const notes = bucket();
  const store = memoryStore();
  const set = store.set.bind(store);
  let resume!: () => void, enter!: () => void;
  const waiting = new Promise<void>(done => { resume = done; });
  const started = new Promise<void>(done => { enter = done; });
  store.set = async (key, value) => {
    const { checkpoint } = JSON.parse(value) as { checkpoint?: { trying?: { segmentWords: string[] } } };
    if (checkpoint?.trying?.segmentWords.includes("secret words")) { enter(); await waiting; }
    await set(key, value);
  };
  const tab = await harness({ store, gateway: writerOver(notes) });
  const id = await tab.controller.start({ title: "Call" });
  if (which === "a later save") {
    tab.recorder.emit(fakeSegment("seg-1", 0, "already saved"));
    await settle();
    await tab.controller.sync();
  }
  const before = notes.writes();
  tab.recorder.emit(fakeSegment("seg-2", 20000, "secret words"));
  const saving = tab.controller.sync();
  await started;
  // Written down first, sent second.
  await settle();
  expect(notes.writes()).toBe(before);
  const closing = how === "discarded" ? tab.controller.discard(id) : tab.controller.reset();
  resume();
  await Promise.all([closing, saving]);
  await settle();
  expect(notes.writes()).toBe(before);
  expect([...notes.notes.values()].map(({ text }) => text).join()).not.toContain("secret words");
});
