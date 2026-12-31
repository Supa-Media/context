import { expect, test } from "@jest/globals";
import { releaseRecordingLease } from "../../features/recordings/recordingLease";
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
  await remount(disk);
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
