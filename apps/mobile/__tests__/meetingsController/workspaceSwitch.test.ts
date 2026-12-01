import { describe, expect, test } from "@jest/globals";
import { fakeSegment } from "../../features/meetings/capture/fake";
import { loadMeetings } from "../../features/meetings/local";
import { DEVICE, fakeGateway, fakeRecorder, harness, settle } from "./fixtures";

/**
 * A WORKSPACE SWITCH WHILE A MEETING RECORDS.
 *
 * The app configures the meetings controller for whichever workspace is on
 * screen. Switching away mid-meeting used to drop the meeting's projection, so
 * the recorder, still running, folded every word of that stretch into nothing;
 * and the switch back brought a fresh recorder, which is the one End stopped.
 * The switch now waits for the meeting to end.
 *
 * ## Sabotage record
 *
 *   the deferral removed from `configure`                       2 of 2 fail
 */

describe("switching workspace mid-meeting", () => {
  test("keeps every word, and End stops the recorder that was recording", async () => {
    const { controller, store, recorder, clock } = await harness();
    const id = await controller.start({ title: "Standup" });
    recorder.emit(fakeSegment("seg-1", 0, "before the switch"));

    const elsewhere = fakeRecorder();
    await controller.configure({
      workspaceId: "ws-2",
      store,
      gateway: fakeGateway(),
      recorder: elsewhere,
      device: DEVICE,
      now: clock.now,
      persistDebounceMs: 0,
    });
    recorder.emit(fakeSegment("seg-2", 60_000, "while looking at another workspace"));
    clock.advance(2 * 60_000);
    await controller.end();
    await settle();

    // The controller has moved on to ws-2; the meeting is ws-1's, on the device.
    const { records } = await loadMeetings(store, "ws-1");
    const ended = records.find((r) => r.session.id === id);
    expect(ended?.session.transcript.map((s) => s.text)).toEqual([
      "before the switch",
      "while looking at another workspace",
    ]);
    expect(recorder.state).not.toBe("recording");
  });

  test("the switch happens once the meeting has ended", async () => {
    const { controller, store, clock } = await harness();
    await controller.start({ title: "Standup" });
    await controller.configure({
      workspaceId: "ws-2",
      store,
      gateway: fakeGateway(),
      recorder: fakeRecorder(),
      device: DEVICE,
      now: clock.now,
      persistDebounceMs: 0,
    });
    expect(controller.getSnapshot().workspaceId).toBe("ws-1");
    await controller.end();
    await settle();
    expect(controller.getSnapshot().workspaceId).toBe("ws-2");
  });
});
