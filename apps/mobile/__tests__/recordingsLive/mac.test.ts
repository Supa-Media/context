/** @jest-environment jsdom */
import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { fakeDesktopBridge } from "@context/desktop-bridge/fake";
import { CLOUD_TRANSCRIPTION_CONSENT_VERSION, NO_TRANSCRIPTION_CONSENT } from "@context/shared";
import type { RecorderError } from "@context/sdk/recordings";
import { recordings } from "../../features/meetings/recordings";
import { memorySpool, setAudioSpool } from "../../features/recordings/spool";
import { fakeTranscriber, setTranscriber, setTranscriptionConsent } from "../../features/recordings/transcriber";
import type { TranscriptSegment } from "../../features/meetings/protocol";
import { setCurrentAccount } from "../../features/offline/account";
import { endSession } from "../../features/offline/epoch";
import { advance, resetWebBrowser, teardownWebBrowser, webState } from "../meetingsCaptureWeb/fixtures";

/**
 * THE RECORDER PEOPLE USE IN THE MAC APP: `appRecorder` over the shell's bridge, up to the bridge.
 *
 * What the Mac itself does with its microphone is Rust's to prove; this is what the page asks of it and says of it.
 */

const MEETING = `mtg_${"a".repeat(20)}`;
const OTHER = `mtg_${"b".repeat(20)}`;

beforeEach(() => {
  resetWebBrowser();
  setCurrentAccount("alice");
  setAudioSpool(memorySpool());
});
afterEach(() => {
  Reflect.deleteProperty(globalThis, "desktop");
  teardownWebBrowser();
  setCurrentAccount(null);
});

async function open(localSpeech: boolean) {
  const host = fakeDesktopBridge({
    capabilities: { mic: true, localSpeech, systemAudio: true }, started: { transcribesAt: localSpeech ? "device" : "cloud" },
  });
  const calls = { start: 0, stop: 0 };
  Object.defineProperty(globalThis, "desktop", { configurable: true, value: Object.freeze({
    ...host.bridge,
    startCapture: (options: never) => { calls.start += 1; return host.bridge.startCapture(options); },
    stopCapture: () => { calls.stop += 1; return host.bridge.stopCapture(); },
  }) });
  setTranscriber(fakeTranscriber());
  setTranscriptionConsent(CLOUD_TRANSCRIPTION_CONSENT_VERSION);
  const recorder = await recordings.recorder("work");
  const errors: RecorderError[] = [];
  const rows: TranscriptSegment[] = [];
  recorder.onError((error) => errors.push(error));
  recorder.onSegment((row) => rows.push(row));
  const start = (sessionId = MEETING) => recorder.start({ sessionId, systemAudio: true, persistTranscript: async () => {} });
  const say = (sessionId: string, clip: number, text: string) => host.emitSegment({
    id: `${sessionId}-mic-${clip}-s000`, startMs: clip * 1000, endMs: clip * 1000 + 500, channel: "mic", text, speaker: null, confidence: null,
  });
  return { host, calls, recorder, errors, rows, start, say };
}

describe("consent", () => {
  test.each([
    ["no answer yet", null, false],
    ["turned off", null, true],
    ["a yes to another version", CLOUD_TRANSCRIPTION_CONSENT_VERSION + 1, false],
  ] as [string, number | null, boolean][])("%s: a Mac that needs the cloud is not asked to record", async (_, version, withdrawn) => {
    const { start, calls } = await open(false);
    setTranscriptionConsent(version, withdrawn);
    await expect(start()).rejects.toThrow(NO_TRANSCRIPTION_CONSENT);
    expect(calls.start).toBe(0);
  });

  test("turning it off mid-meeting stops a Mac that was using the cloud, once", async () => {
    const { start, calls, errors, recorder } = await open(false);
    await start();
    setTranscriptionConsent(null, true);
    await advance(50);
    expect(calls.stop).toBe(1);
    expect(errors).toEqual([expect.objectContaining({ recoverable: false, message: NO_TRANSCRIPTION_CONSENT })]);
    await recorder.stop();
    expect(calls.stop).toBe(1);
  });

  test("a Mac that hears for itself records without a yes to the cloud", async () => {
    const { start, calls, host } = await open(true);
    setTranscriptionConsent(null, true);
    await start();
    expect(calls.start).toBe(1);
    expect(host.lastStart).toMatchObject({ sessionId: MEETING, localSpeech: true });
  });
});

test("two meetings in one run: each line is delivered once, to its own meeting", async () => {
  const { start, say, rows, recorder } = await open(true);
  await start();
  say(MEETING, 0, "one");
  await recorder.stop();
  await start(OTHER);
  say(MEETING, 1, "late");
  say(OTHER, 0, "two");
  await recorder.stop();
  say(OTHER, 1, "after the end");
  await advance(50);
  expect(rows.map((row) => [row.id, row.text])).toEqual([[`${MEETING}-mic-0-s000`, "one"], [`${OTHER}-mic-0-s000`, "two"]]);
});

test("a second meeting is refused while one is recording, and the first goes on", async () => {
  const { start, say, rows, calls, recorder } = await open(true);
  await start();
  await expect(start(OTHER)).rejects.toThrow(/already recording another meeting/);
  say(MEETING, 0, "still here");
  await advance(50);
  expect(calls).toEqual({ start: 1, stop: 0 });
  expect(rows.map((row) => row.text)).toEqual(["still here"]);
  await recorder.stop();
});

test("Record pressed twice starts one recording, and each line is said once", async () => {
  const { start, recorder, calls, rows, say } = await open(true);
  const [first, second] = await Promise.allSettled([start(), start()]);
  expect([first.status, second.status]).toEqual(["fulfilled", "rejected"]);
  expect(calls.start).toBe(1);
  say(MEETING, 0, "said once");
  await advance(50);
  expect(rows.map((row) => row.text)).toEqual(["said once"]);
  await recorder.stop();
});

test("what the Mac says about its microphone is said in its words, and recording goes on", async () => {
  const { host, start, errors, recorder } = await open(true);
  await start();
  host.emitCaptureState({ state: "recording", capturing: true, notice: "The microphone changed." } as never);
  await advance(50);
  expect(errors).toEqual([expect.objectContaining({ recoverable: true, message: "The microphone changed." })]);
  expect(recorder.state).toBe("recording");
  // The Mac repeats what is up with every push. It is said again only after it went away.
  const push = (notice: string | null) => host.emitCaptureState({ state: "recording", capturing: true, notice } as never);
  push("The microphone changed.");
  expect(errors).toHaveLength(1);
  push(null);
  push("The microphone changed.");
  expect(errors).toHaveLength(2);
  await recorder.stop();
});

test("a Mac that stops by itself is stopped, and the person is told", async () => {
  const { host, start, errors, recorder } = await open(true);
  await start();
  host.emitCaptureState({ state: "stopped", capturing: false } as never);
  await advance(50);
  expect(errors).toEqual([expect.objectContaining({ recoverable: false, message: expect.stringMatching(/rest of this meeting is typed/) })]);
  await recorder.stop();
  expect(recorder.state).toBe("stopped");
});

test("the browser's own microphone is never opened, and End cannot be undone", async () => {
  const { start, recorder, calls } = await open(true);
  await start();
  await recorder.stop();
  await recorder.resume();
  expect(calls).toEqual({ start: 1, stop: 1 });
  expect(webState.prompts).toEqual([]);
});

test("after signing out, the last person's lines go nowhere", async () => {
  const { start, say, rows } = await open(true);
  await start();
  endSession();
  setCurrentAccount("bob");
  say(MEETING, 0, "not bob's");
  await advance(50);
  expect(rows).toEqual([]);
});
