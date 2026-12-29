import { expect, test } from "@jest/globals";
import { releaseRecordingLease } from "../../features/meetings/recordingLease";
import { DEVICE, harness, memoryStore, settle } from "./fixtures";

test("a quota fallback during remount cannot redirect deletion to a temporary store", async () => {
  const store = { ...memoryStore(), durable: true };
  const { controller, recorder, gateway } = await harness({ store });
  const id = await controller.start({ title: "Call" });
  controller.setNotes(id, "delete");
  await settle();
  await controller.configure({ workspaceId: "ws-1", store: memoryStore(), recorder, gateway, device: DEVICE });
  await controller.discard(id);
  releaseRecordingLease(id);
  await settle();
  expect((await harness({ store })).controller.find(id)).toBeUndefined();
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
  const second = await harness({ store: { ...first.store, getOrThrow: async () => { throw Error("read"); } } });
  expect(second.controller.getSnapshot().unreadable).toBe(1);
});

test("a recovered store takes new journals while the earlier draft stays bound to memory", async () => {
  const memory = memoryStore();
  const disk = { ...memoryStore(), durable: true };
  const { controller, recorder, gateway } = await harness({ store: memory });
  const id = await controller.start({ title: "First" });
  await settle();
  const remount = (store: typeof memory) => controller.configure({ workspaceId: "ws-1", store, recorder, gateway, device: DEVICE });
  await remount(disk);
  await remount(memory);
  await controller.discard(id);
  releaseRecordingLease(id);
  await settle();
  expect(await memory.keys()).toEqual([]);
  const next = await controller.start({ title: "Second" });
  await settle();
  expect((await disk.keys()).some(key => key.endsWith(next))).toBe(true);
});

test("a late acknowledgement cannot recreate a discarded in-memory journal on disk", async () => {
  const memory = memoryStore();
  const disk = { ...memoryStore(), durable: true };
  const { controller, recorder, gateway } = await harness({ store: memory });
  const id = await controller.start({ title: "Call" });
  await controller.configure({ workspaceId: "ws-1", store: disk, recorder, gateway, device: DEVICE });
  const put = gateway.putSession.bind(gateway);
  let enter!: () => void, release!: () => void;
  const started = new Promise<void>(done => { enter = done; });
  const blocked = new Promise<void>(done => { release = done; });
  gateway.putSession = async (...args) => { enter(); await blocked; return put(...args); };
  const syncing = controller.sync();
  await started;
  await controller.discard(id);
  release();
  await syncing;
  await settle();
  expect(controller.find(id)).toBeUndefined();
  expect(await disk.keys()).toEqual([]);
  expect(await memory.keys()).toEqual([]);
});
