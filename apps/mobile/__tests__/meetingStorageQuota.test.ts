/** @jest-environment jsdom */
import { expect, jest, test } from "@jest/globals";
import { openStoreAs } from "../features/offline/store.web";
import { forgetLocalCopies } from "../features/offline/forget";
import { meetingKey } from "../features/meetings/keys";
import { DEVICE, harness, settle } from "./meetingsController/fixtures";
import { setCurrentAccount } from "../features/offline/account";

test("storage recovery reads unsent tab journals and clears them through real sign-out", async () => {
  setCurrentAccount("alice");
  const disk = openStoreAs("alice");
  const full = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw Error("quota"); });
  try {
    const memory = openStoreAs("alice");
    expect(memory.durable).toBe(false);
    const { controller, recorder, gateway } = await harness({ store: disk });
    await controller.configure({ workspaceId: "ws-1", store: memory, recorder, gateway, device: DEVICE });
    const id = await controller.start({ title: "Call" });
    full.mockRestore();
    const restored = openStoreAs("alice");
    await controller.configure({ workspaceId: "ws-1", store: restored, recorder, gateway, device: DEVICE });
    controller.setNotes(id, "private words");
    controller.flush(id);
    await settle();
    const key = meetingKey("ws-1", id);
    expect(await restored.get(key)).toContain("private words");
    expect(await restored.keys()).toContain(key);
    expect(await openStoreAs("bob").get(key)).toBeNull();
    controller.setOffline(true);
    await controller.end();
    await settle();
    const reopened = await harness({ store: restored });
    expect(reopened.controller.getSnapshot().durable).toBe(false);
    expect(reopened.controller.getSnapshot().durabilityReason).toBeTruthy();
    await forgetLocalCopies();
    expect(await memory.get(key)).toBeNull();
    expect(await restored.get(key)).toBeNull();
  } finally {
    full.mockRestore();
    setCurrentAccount(null);
  }
});
