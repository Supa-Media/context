/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { fakeDesktopBridge } from "@context/desktop-bridge/fake";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

import {
  MIC_ONLY_SENTENCE,
  desktopState,
  installShell,
  resetDesktop,
  resolveRecorder,
  teardownDesktop,
} from "./fixtures";

/**
 * A browser with no shell is unchanged, and inside the shell the shell
 * records. See `fixtures.ts` for the fake shell, fake browser and the
 * sabotage record that proves it.
 */

beforeEach(() => {
  resetDesktop();
});

afterEach(() => {
  teardownDesktop();
});

describe("a browser with no shell is unchanged", () => {
  test("the web build still drives MediaRecorder", async () => {
    const recorder = await resolveRecorder();
    expect(recorder.capability.audio).toBe(true);
    expect(recorder.capability.systemAudio).toBe(false);

    await recorder.start({ persistTranscript: async () => {}, sessionId: "mtg_bbbbbbbbbbbbbbbbbbbb", systemAudio: false });
    expect(desktopState.getUserMediaCalls).toBe(1);
    expect(desktopState.recorderInstances).toBe(1);
    await recorder.stop();
  });

  /**
   * The honest sentence a browser has always made, now in the one place
   * somebody reads before pressing Record rather than only in a file header.
   */
  test("...and says the far side of a call is not in the recording", () => {
    expect(MIC_ONLY_SENTENCE).toMatch(/far side of a call/i);
  });

  /**
   * Detection is `getDesktopBridge()`, not `"desktop" in window`.
   *
   * An object a page put there itself is not a shell: it is not frozen, and the
   * validator refuses it. Without this the browser path would be replaced by a
   * recorder wired to whatever a compromised page decided to expose — and the
   * person would be told they were recording.
   */
  test("an object pretending to be a shell gets the browser path", async () => {
    (globalThis as Record<string, unknown>).desktop = {
      version: 1,
      capabilities: async () => ({ mic: true, systemAudio: true }),
      startCapture: async () => ({}),
    };
    const recorder = await resolveRecorder();
    await recorder.start({ persistTranscript: async () => {}, sessionId: "mtg_bbbbbbbbbbbbbbbbbbbb", systemAudio: false });
    expect(desktopState.getUserMediaCalls).toBe(1);
    await recorder.stop();
  });
});

describe("inside the shell, the shell records", () => {
  test("start goes over the bridge and never touches the microphone", async () => {
    const shell = fakeDesktopBridge({ capabilities: { mic: true } });
    installShell(shell);

    const recorder = await resolveRecorder();
    expect(recorder.capability.audio).toBe(true);
    expect(recorder.capability.transcribesAt).toBe("cloud");

    await recorder.start({ persistTranscript: async () => {}, sessionId: "mtg_dddddddddddddddddddd", systemAudio: false });

    expect(shell.calls).toContain("startCapture");
    expect(shell.lastStart?.sessionId).toBe("mtg_dddddddddddddddddddd");
    expect(shell.lastStart?.mic).toBe(true);
    // The whole claim: no getUserMedia, no MediaRecorder, no stream on the page.
    expect(desktopState.getUserMediaCalls).toBe(0);
    expect(desktopState.recorderInstances).toBe(0);
  });

  /**
   * Ending a meeting detaches, and this is why every bridge subscription
   * returns its own unsubscribe: the controller keeps one recorder for many
   * meetings, so a subscription left attached would deliver the next meeting's
   * segments through the previous meeting's listeners as well.
   */
  test("ending detaches from the shell", async () => {
    const shell = fakeDesktopBridge({ capabilities: { mic: true } });
    installShell(shell);
    const recorder = await resolveRecorder();
    const heard: string[] = [];
    recorder.onSegment((segment) => heard.push(segment.text));

    await recorder.start({ persistTranscript: async () => {}, sessionId: "mtg_dddddddddddddddddddd", systemAudio: false });
    await recorder.stop();
    expect(shell.calls).toContain("stopCapture");
    expect(shell.listenerCount()).toBe(0);

    shell.emitSegment({
      id: "seg-2",
      startMs: 0,
      endMs: 1_000,
      text: "after the end",
      speaker: null,
      channel: "mic",
      confidence: null,
    });
    expect(heard).toEqual([]);
  });

  /**
   * THREE MEETINGS IN ONE RUN, AND EVERY SEGMENT CROSSES THE BRIDGE ONCE.
   *
   * A recorder is kept across meetings, so `stop()` must genuinely detach, or a
   * second meeting is fed by two subscriptions and every segment is emitted
   * twice. One meeting is the one length at which that leak is invisible.
   *
   * So the shape here is deliberate and is the one that was asked for after a
   * hardware measurement of the same failure at the layer above: three
   * meetings, and a ratio of deliveries to unique ids of exactly one at each.
   * Two meetings would not do it — a fix that halved a leak would pass — and
   * counting deliveries is not enough on its own either, so the subscription
   * count is asserted back at its baseline between meetings. A leak that
   * accumulates is a leak whether or not this run happened to observe a
   * duplicate.
   */
  test("THREE MEETINGS IN ONE RUN, AND EACH SEGMENT IS DELIVERED EXACTLY ONCE", async () => {
    const shell = fakeDesktopBridge({ capabilities: { mic: true } });
    installShell(shell);
    // One recorder for the whole run, which is what a real app has: it is made
    // per configuration and `retainedRecorder` deliberately keeps it across
    // re-configures, so its subscriptions are what accumulate.
    const recorder = await resolveRecorder();
    const delivered: string[] = [];
    recorder.onSegment((segment) => delivered.push(segment.id));

    // Nothing is attached before a meeting, and that is the baseline every
    // meeting has to come back to.
    const idle = shell.listenerCount();
    expect(idle).toBe(0);

    for (const index of [1, 2, 3]) {
      const sessionId = `mtg_${String(index).repeat(20)}`;
      await recorder.start({ persistTranscript: async () => {}, sessionId, systemAudio: false });
      const attached = shell.listenerCount();

      delivered.length = 0;
      for (const n of [0, 1, 2]) {
        shell.emitSegment({
          id: `${sessionId}-mic-0-s00${n}`,
          startMs: n * 1_000,
          endMs: (n + 1) * 1_000,
          text: `meeting ${index}, segment ${n}`,
          speaker: null,
          channel: "mic",
          confidence: null,
        });
      }

      // A line is delivered once it is safe to save, so give the last one its turn.
      await new Promise((resolve) => setTimeout(resolve, 0));
      // The ratio the hardware measurement reported as equal to the meeting
      // index. One, at every index, is the whole property.
      expect({ meeting: index, deliveries: delivered.length }).toEqual({
        meeting: index,
        deliveries: 3,
      });
      expect(new Set(delivered).size).toBe(3);

      await recorder.stop();
      // The stricter half: a run that leaks one subscription per meeting would
      // pass a delivery count that happened not to duplicate, and would fail
      // this. `attached` is read rather than typed, so adding a subscription
      // does not silently loosen the check.
      expect({ meeting: index, betweenMeetings: shell.listenerCount() }).toEqual({
        meeting: index,
        betweenMeetings: idle,
      });
      expect(attached).toBeGreaterThan(idle);
    }
  });

  /**
   * The other consumer of the same channel, checked rather than assumed.
   *
   * The duplicates were called benign downstream because the meeting
   * projection keys a map on the segment id — but that argument is about one
   * consumer, and the bridge's subscriptions are shared machinery. The level
   * meter subscribes to the same shell, and a recorder that leaked would leak
   * *its* subscription too if the two were ever taken together. They are not:
   * `capture/level.ts` attaches on its own effect and detaches in the effect's
   * cleanup, and it is on `onLevel` rather than `onSegment`. What this checks
   * is the property that makes that safe — a recorder's whole subscription set
   * is released by `stop()`, so nothing it took outlives a meeting.
   */
  test("a recorder releases every subscription it took, not only the segment one", async () => {
    const shell = fakeDesktopBridge({ capabilities: { mic: true } });
    installShell(shell);
    const recorder = await resolveRecorder();

    await recorder.start({ persistTranscript: async () => {}, sessionId: "mtg_dddddddddddddddddddd", systemAudio: false });
    // More than one: it takes the capture-state stream as well, and a
    // detach that released only the segments would leave the notice handler of
    // every past meeting attached to the shell for the life of the app.
    expect(shell.listenerCount()).toBeGreaterThan(1);
    await recorder.stop();
    expect(shell.listenerCount()).toBe(0);
  });

  /**
   * Ending a meeting is not a failure, and must not be reported as one.
   *
   * The shell pushes a final `{ state: "stopped", capturing: false }` on its
   * way out, which is byte-identical to the shell giving up on its own. Read
   * without knowing who asked, every single End produced "The Context app
   * stopped recording" — the kind of noise that teaches somebody to ignore the
   * one time it is true. The stop is not awaited before the event so that the
   * event lands where a real one does: inside the stop, before the recorder has
   * detached.
   */
  test("a normal End reports nothing", async () => {
    const shell = fakeDesktopBridge({ capabilities: { mic: true } });
    installShell(shell);
    const recorder = await resolveRecorder();
    const errors: string[] = [];
    recorder.onError((error) => errors.push(error.message));

    await recorder.start({ persistTranscript: async () => {}, sessionId: "mtg_dddddddddddddddddddd", systemAudio: false });
    const stopping = recorder.stop();
    shell.emitCaptureState({ state: "stopped", capturing: false, fault: null, notice: null });
    await stopping;

    expect(errors).toEqual([]);
  });

  test("a meeting that ended does not reopen the microphone", async () => {
    const shell = fakeDesktopBridge({ capabilities: { mic: true } });
    installShell(shell);
    const recorder = await resolveRecorder();

    await recorder.start({ persistTranscript: async () => {}, sessionId: "mtg_dddddddddddddddddddd", systemAudio: false });
    await recorder.stop();
    await recorder.resume();

    expect(shell.calls).not.toContain("resumeCapture");
    expect(recorder.state).toBe("stopped");
  });

  test("a refused start is reported rather than thrown away", async () => {
    const shell = fakeDesktopBridge({
      capabilities: { mic: true },
      refuseStart: "Microphone access is off for Context in System Settings.",
    });
    installShell(shell);
    const recorder = await resolveRecorder();

    await expect(
      recorder.start({ persistTranscript: async () => {}, sessionId: "mtg_dddddddddddddddddddd", systemAudio: false }),
    ).rejects.toThrow(/System Settings/);
  });
});

