/** Pause and End on the lock screen's card, without opening the app. */
import { afterEach, describe, expect, jest, test } from "@jest/globals";
import type { MeetingActivityControl } from "../../features/meetings/activityCore";
import { fakeActivity, harness, settle } from "../meetingsController/fixtures";

afterEach(() => { jest.useRealTimers(); });

async function recording() {
  const tokens = Array.from({ length: 20 }, (_, n) => `token-${n}`);
  let press: (control: MeetingActivityControl) => void = () => {};
  const activity = { ...fakeActivity(), onControl: (listener: (control: MeetingActivityControl) => void) => { press = listener; return () => {}; } };
  const made = await harness({ activity, activityToken: () => tokens.shift()! });
  const id = await made.controller.start({ title: "Boat plans" });
  const shown = () => (activity.update as jest.Mock).mock.calls.at(-1)![0] as { controlToken?: string; phase: string };
  return { ...made, activity, id, shown, tap: async (action: "pause" | "resume" | "end", controlToken = shown().controlToken!, meetingId = id) => { press({ meetingId, action, controlToken }); await settle(); } };
}

describe("a tap on the card", () => {
  test("pauses, and then ends, the meeting on it", async () => {
    const { recorder, shown, tap, activity, id } = await recording();
    await tap("pause");
    expect([recorder.state, shown().phase]).toEqual(["paused", "paused"]);
    await tap("end");
    expect(recorder.state).not.toBe("recording");
    expect(activity.end).toHaveBeenCalledWith(id);
  });

  test("with an old card's key does nothing, and neither does the same key twice", async () => {
    const { recorder, shown, tap, controller } = await recording();
    const old = shown().controlToken!;
    await tap("pause", old);
    await controller.resume();
    expect(recorder.state).toBe("recording");
    await tap("end", old);
    await tap("pause", old);
    expect(recorder.state).toBe("recording");
  });

  test("with no key, a guessed one or another meeting's name does nothing", async () => {
    const { recorder, shown, tap } = await recording();
    await tap("end", "");
    await tap("end", "token-19");
    await tap("end", shown().controlToken!, "another-meeting");
    expect(recorder.state).toBe("recording");
  });
});
