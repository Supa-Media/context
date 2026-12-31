import { afterEach, expect, test } from "@jest/globals";
import { fakeRecorder } from "../../features/meetings/capture/fake";
import { meetings } from "../../features/meetings/controller";
import { fakeGateway } from "../../features/meetings/fakeGateway";
import { memoryStore } from "../../features/offline/memory";
import { microphoneInUse } from "../../features/recordings";

afterEach(() => meetings.end());

/** The app's own controller, not one made here: it is the one that has to tell the rest of the app. */
test("a meeting has the microphone from Start to End, paused included", async () => {
  await meetings.configure({
    workspaceId: "ws-1", store: memoryStore(), gateway: fakeGateway(), recorder: fakeRecorder(),
    device: { platform: "ios", name: "a phone" }, persistDebounceMs: 0,
  });
  expect(microphoneInUse()).toBe(false);
  await meetings.start({ title: "Design review" });
  expect(microphoneInUse()).toBe(true);
  await meetings.pause();
  expect(microphoneInUse()).toBe(true);
  await meetings.resume();
  await meetings.end();
  expect(microphoneInUse()).toBe(false);
});
