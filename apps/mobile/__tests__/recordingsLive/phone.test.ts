import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { CLOUD_TRANSCRIPTION_CONSENT_VERSION, NO_TRANSCRIPTION_CONSENT } from "@context/shared";
import type { RecorderError } from "../../features/meetings/capture";
import type { TranscriptSegment } from "../../features/meetings/protocol";
import {
  mockAudioModule, mockDirectory, mockDisk, mockFile, mockLinkWav, mockPhone, mockSpeechHost, endCall, openMicrophones, resetPhone, startCall,
} from "./phoneFakes";

/**
 * THE RECORDER PEOPLE USE ON A PHONE, end to end: `appRecorder` over the Expo driver and the real clip store.
 */

jest.mock("convex/react", () => ({}));
// The question is drawn, and nothing is drawn here.
jest.mock("../../features/recordings/useTranscriptionConsent", () => ({}));
jest.mock("react-native", () => ({ AppState: { get currentState() { return mockPhone.onScreen ? "active" : "background"; } }, Platform: { get OS() { return mockPhone.os; } } }));
jest.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "sha256" }, digestStringAsync: async () => "a".repeat(64), randomUUID: () => "unused",
}));
jest.mock("expo-audio", () => mockAudioModule);
jest.mock("expo-file-system", () => ({
  File: mockFile, Directory: mockDirectory,
  Paths: {
    get cache() { return new mockDirectory("file:///cache"); },
    get document() { return new mockDirectory("file:///documents"); },
  },
}));
jest.mock("@context/recordings/expo/apple", () => ({
  linkWav: (from: string, to: string) => mockLinkWav(from, to), speechHost: () => mockSpeechHost(),
}));
jest.mock("../../features/recordings/appleSpeech", () => ({
  linkWav: (from: string, to: string) => mockLinkWav(from, to), speechHost: () => mockSpeechHost(),
}));
// Node does not apply Metro's `.native.ts` resolution.
jest.mock("@context/sdk/recordingPlatform", () => jest.requireActual("@context/sdk/recordingPlatform.native"));
jest.mock("../../features/recordings/spoolDevice", () => jest.requireActual("../../features/recordings/spoolDevice.ts"));

/* eslint-disable @typescript-eslint/no-require-imports */
const { recordings } = require("../../features/meetings/recordings") as typeof import("../../features/meetings/recordings");
const { fakeTranscriber, setTranscriber, setTranscriptionConsent } =
  require("../../features/recordings/transcriber") as typeof import("../../features/recordings/transcriber");
const { audioSpool, setAudioSpool } = require("../../features/recordings/spool") as typeof import("../../features/recordings/spool");
const { createDeviceSpool } = require("../../features/recordings/spoolDevice.ts") as typeof import("../../features/recordings/spoolDevice");
const { onRecorderLevel } = require("../../features/recordings/level") as typeof import("../../features/recordings/level");
const { setCaptureOffline } = require("../../features/recordings/connectivity") as typeof import("../../features/recordings/connectivity");
const { setCurrentAccount } = require("../../features/offline/account") as typeof import("../../features/offline/account");
const { endSession } = require("../../features/offline/epoch") as typeof import("../../features/offline/epoch");
/* eslint-enable @typescript-eslint/no-require-imports */

const MEETING = `mtg_${"a".repeat(20)}`;
const phones = ["android", "ios"] as const;

async function advance(ms: number) {
  await jest.advanceTimersByTimeAsync(ms);
}

async function open(os: "android" | "ios") {
  resetPhone(os);
  setAudioSpool(createDeviceSpool());
  const cloud = fakeTranscriber();
  cloud.answerWith([]);
  setTranscriber({
    ...cloud,
    async transcribe(clip) {
      const { segments } = await cloud.transcribe(clip);
      return { segments: [...segments, {
        id: clip.chunkId + "-0", startMs: clip.offsetMs, endMs: clip.offsetMs + clip.durationMs,
        channel: "mic", text: "words", speaker: null, confidence: null,
      }], refusedSegments: 0 };
    },
  });
  setTranscriptionConsent(CLOUD_TRANSCRIPTION_CONSENT_VERSION);
  const recorder = await recordings.recorder("work");
  const errors: RecorderError[] = [];
  const rows: TranscriptSegment[] = [];
  recorder.onError((error) => errors.push(error));
  recorder.onSegment((row) => rows.push(row));
  const start = (more = {}) => recorder.start({
    sessionId: MEETING, systemAudio: false, persistTranscript: async () => {}, ...more,
  });
  return { recorder, cloud, errors, rows, start, kept: () => audioSpool()!.list() };
}

const audioLeft = () => [...mockDisk.keys()].filter((name) => /\.(wav|m4a|localwav|part)$/.test(name));

beforeEach(() => {
  jest.useFakeTimers();
  setCurrentAccount("alice");
  setCaptureOffline(false);
});

afterEach(() => {
  setTranscriber(null);
  setTranscriptionConsent(null);
  setCaptureOffline(false);
  setAudioSpool(undefined);
  setCurrentAccount(null);
  jest.useRealTimers();
});

describe.each(phones)("no consent, no microphone (%s)", (os) => {
  test.each([
    ["no answer yet", null, false],
    ["turned off", null, true],
    ["a yes to another version", CLOUD_TRANSCRIPTION_CONSENT_VERSION + 1, false],
  ] as [string, number | null, boolean][])("%s: the phone is not even asked for its microphone", async (_, version, withdrawn) => {
    const { start, cloud, kept } = await open(os);
    setTranscriptionConsent(version, withdrawn);
    await expect(start()).rejects.toThrow(NO_TRANSCRIPTION_CONSENT);
    await advance(20_000);
    expect(mockPhone.asked).toEqual([]);
    expect(mockPhone.devices).toHaveLength(0);
    expect(cloud.chunks).toHaveLength(0);
    expect(kept()).toHaveLength(0);
  });

  test("turning it off mid-meeting gives the microphone back, sends nothing more and erases what is held", async () => {
    const { recorder, start, cloud, errors, kept } = await open(os);
    await start();
    await advance(11_000);
    expect(cloud.chunks.length).toBeGreaterThan(0);
    setCaptureOffline(true);
    await advance(11_000);
    expect(kept().length).toBeGreaterThan(0);
    const sent = cloud.chunks.length;

    setTranscriptionConsent(null, true);
    setCaptureOffline(false);
    await advance(20_000);
    expect(openMicrophones()).toBe(0);
    expect(cloud.chunks).toHaveLength(sent);
    expect(audioLeft()).toEqual([]);
    expect(errors.filter((error) => !error.recoverable).map((error) => error.message)).toEqual([NO_TRANSCRIPTION_CONSENT]);
    await recorder.stop();
    expect(audioLeft()).toEqual([]);
  });

  test("an answer that merely became unknown stops sending and keeps the audio", async () => {
    const { recorder, start, cloud, kept } = await open(os);
    await start();
    setCaptureOffline(true);
    await advance(15_000);
    setTranscriptionConsent(null);
    setCaptureOffline(false);
    await advance(20_000);
    await recorder.stop();
    expect(openMicrophones()).toBe(0);
    expect(cloud.chunks).toHaveLength(0);
    expect(kept().length).toBeGreaterThan(1);
  });
});

test("an iPhone meeting started without consent never goes to the cloud after a later yes", async () => {
  const { cloud, kept } = await open("ios");
  mockPhone.speech = async () => { throw Error("model missing"); };
  const withSpeech = await recordings.recorder("work");
  setTranscriptionConsent(null);
  await withSpeech.start({ sessionId: MEETING, systemAudio: false, persistTranscript: async () => {} });
  setTranscriptionConsent(CLOUD_TRANSCRIPTION_CONSENT_VERSION);
  await advance(15_000);
  await withSpeech.stop();
  await advance(1_000);
  expect(cloud.chunks).toHaveLength(0);
  expect(kept().length).toBeGreaterThan(1);
  expect(kept().every((clip) => clip.localOnly)).toBe(true);
});

describe.each(phones)("the microphone (%s)", (os) => {
  test("a refused permission opens nothing, and says what to do in words", async () => {
    const { recorder, start } = await open(os);
    mockPhone.granted = false;
    await expect(start()).rejects.toThrow(/Context needs microphone access/);
    expect(mockPhone.devices).toHaveLength(0);
    expect(recorder.state).toBe("idle");
  });

  test("a microphone that will not open leaves nothing held, and the meeting can be tried again", async () => {
    const { recorder, start } = await open(os);
    mockPhone.busy = true;
    await expect(start()).rejects.toThrow();
    expect(mockPhone.devices.every((device) => device.released)).toBe(true);
    mockPhone.busy = false;
    await start();
    expect(openMicrophones()).toBe(1);
    await recorder.stop();
  });

  test("a phone that refuses its audio session opens no microphone", async () => {
    const { recorder, start } = await open(os);
    mockPhone.noSession = true;
    await expect(start()).rejects.toThrow();
    expect(openMicrophones()).toBe(0);
    expect(recorder.state).toBe("idle");
  });

  test("shares the phone's sound with a call, records behind a locked screen, and asks for a meter", async () => {
    const { recorder, start } = await open(os);
    await start();
    expect(mockPhone.sessions.at(-1)).toEqual({
      allowsRecording: true, allowsBackgroundRecording: true, playsInSilentMode: true,
      shouldPlayInBackground: true, interruptionMode: "mixWithOthers",
    });
    expect(mockPhone.devices[0]!.options.isMeteringEnabled).toBe(true);
    await recorder.stop();
  });

  test("the level is a fraction, and no reading is never a silent room", async () => {
    const { recorder, start } = await open(os);
    const seen: (number | null)[] = [];
    const off = onRecorderLevel((level) => seen.push(level));
    mockPhone.meter = -20;
    await start();
    await advance(1_000);
    expect(seen.at(-1)).toBeGreaterThan(0);
    expect(seen.at(-1)).toBeLessThan(1);
    mockPhone.meter = null;
    await advance(1_000);
    expect(seen.at(-1)).toBeNull();
    mockPhone.meter = -20;
    await advance(1_000);
    await recorder.pause();
    expect(seen.at(-1)).toBeNull();
    await recorder.stop();
    off();
  });

  test("is given back by Pause and by End, and End cannot be undone", async () => {
    const { recorder, start } = await open(os);
    await start();
    expect(openMicrophones()).toBe(1);
    await recorder.pause();
    expect(openMicrophones()).toBe(0);
    await recorder.resume();
    expect(openMicrophones()).toBe(1);
    await recorder.stop();
    expect(openMicrophones()).toBe(0);
    await recorder.resume();
    await recorder.pause();
    await advance(10_000);
    expect(openMicrophones()).toBe(0);
    expect(mockPhone.devices.every((device) => device.released)).toBe(true);
    expect(recorder.state).toBe("stopped");
  });

  test("a recorder that fails says capture will be back, comes back, and later words keep their own time", async () => {
    const { recorder, start, errors, rows } = await open(os);
    await start();
    await advance(5_000);
    mockPhone.busy = true;
    mockPhone.devices.at(-1)!.fails();
    await advance(10_000);
    expect(openMicrophones()).toBe(0);
    expect(errors.map((error) => [error.recoverable, error.kind])).toEqual([[true, undefined]]);
    expect(errors[0]!.message).toMatch(/picks up when it is free/);
    mockPhone.busy = false;
    await advance(2_000);
    expect(openMicrophones()).toBe(1);
    await advance(5_000);
    await recorder.stop();
    await recorder.drain?.();
    const spoken = rows.reduce((total, row) => total + row.endMs - row.startMs, 0);
    expect(spoken).toBeGreaterThanOrEqual(9_900);
    expect(spoken).toBeLessThanOrEqual(10_100);
    expect(rows.at(-1)!.endMs).toBeGreaterThanOrEqual(21_900);
    expect(rows.at(-1)!.endMs).toBeLessThanOrEqual(22_100);
  });

  test("a recorder that will not close is still given back, and the meeting goes on to its end", async () => {
    const { recorder, start } = await open(os);
    await start();
    mockPhone.wontClose = true;
    await advance(9_000);
    await recorder.stop().catch(() => {});
    expect(openMicrophones()).toBe(0);
    expect(mockPhone.devices.every((device) => device.released)).toBe(true);
    expect(recorder.state).toBe("stopped");
  });

  test("the permission taken away is still noticed after a failure and a pause", async () => {
    const { recorder, start, errors } = await open(os);
    await start();
    await advance(5_000);
    mockPhone.devices.at(-1)!.fails();
    await recorder.pause();
    await recorder.resume();
    await advance(5_000);
    mockPhone.granted = false;
    mockPhone.devices.at(-1)!.fails();
    await advance(5_000);
    expect(errors.at(-1)).toMatchObject({ recoverable: false, message: expect.stringMatching(/rest of this meeting is typed/) });
    expect(openMicrophones()).toBe(0);
  });

  test("a recorder that fails with the permission gone says the rest is typed", async () => {
    const { recorder, start, errors } = await open(os);
    await start();
    await advance(5_000);
    mockPhone.granted = false;
    mockPhone.devices.at(-1)!.fails();
    await advance(5_000);
    expect(errors.at(-1)).toMatchObject({ recoverable: false, message: expect.stringMatching(/rest of this meeting is typed/) });
    expect(openMicrophones()).toBe(0);
    await recorder.stop();
  });
});

describe.each(phones)("no words are lost (%s)", (os) => {
  test("every second reaches the note once, in order, and the audio goes with its words", async () => {
    const { recorder, start, rows } = await open(os);
    await start();
    await advance(13_300);
    await recorder.pause();
    await advance(60_000);
    await recorder.resume();
    await advance(5_300);
    await recorder.stop();
    await recorder.drain?.();
    let at = 0;
    for (const row of rows) {
      expect(row.startMs).toBe(at);
      at = row.endMs;
    }
    expect(at).toBeGreaterThanOrEqual(18_500);
    expect(at).toBeLessThanOrEqual(18_700);
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
    expect(audioLeft()).toEqual([]);
  });

  test("offline, nothing is sent and every clip is kept", async () => {
    const { recorder, start, cloud, kept } = await open(os);
    setCaptureOffline(true);
    const markCloud = jest.fn(async () => {});
    await start({ markCloud });
    await advance(24_000);
    await recorder.stop();
    await recorder.drain?.();
    expect(cloud.chunks).toHaveLength(0);
    // Nor is the meeting recorded as one that went to the cloud.
    expect(markCloud).not.toHaveBeenCalled();
    const length = kept().reduce((total, clip) => total + clip.durationMs, 0);
    expect(length).toBeGreaterThanOrEqual(23_800);
    expect(length).toBeLessThanOrEqual(24_200);
  });

  test("a note that could not be saved keeps its clip", async () => {
    const { recorder, start, kept } = await open(os);
    await start({ persistTranscript: async () => { throw Error("disk full"); } });
    await advance(os === "ios" ? 12_000 : 5_000);
    await recorder.stop();
    await recorder.drain?.();
    expect(kept().map((clip) => clip.index)).toEqual([0, 1]);
  });

  test("signing out stops the recording and writes nothing more", async () => {
    const { start, cloud, rows, kept } = await open(os);
    await start();
    await advance(5_000);
    const before = { sent: cloud.chunks.length, rows: rows.length };
    endSession();
    setCurrentAccount("bob");
    const clips = kept().length;
    await advance(20_000);
    expect(openMicrophones()).toBe(0);
    expect(cloud.chunks).toHaveLength(before.sent);
    expect(rows).toHaveLength(before.rows);
    expect(kept()).toHaveLength(clips);
  });
});

/** Nothing in `expo-audio` says a call happened: the recorder is simply no longer recording. */
test("an iPhone keeps one microphone open for the whole meeting, in audio that can be read while it is written", async () => {
  const { recorder, start } = await open("ios");
  await start();
  await advance(60_000);
  // iOS refuses to start a recording behind a locked screen, so a second one would end the meeting there.
  expect(mockPhone.devices).toHaveLength(1);
  expect(mockPhone.devices[0]!.options).toEqual(expect.objectContaining({
    extension: ".wav", outputFormat: "lpcm", sampleRate: 16_000, numberOfChannels: 1, linearPCMBitDepth: 16,
  }));
  await recorder.stop();
});

test("Android refuses to record when it can't record behind a locked screen", async () => {
  const { recorder, start } = await open("android");
  mockPhone.foregroundOnly = true;
  await expect(start()).rejects.toThrow();
  expect(openMicrophones()).toBe(0);
  expect(recorder.state).toBe("idle");
});

describe("a call on Android, while a meeting is recording", () => {
  const said = (errors: RecorderError[]) => errors.map((error) => error.kind ?? "taken");

  test("the phone hands over silence and no error: it is said once, and once more when words can be heard", async () => {
    const { recorder, start, errors, rows } = await open("android");
    mockPhone.meter = -40;
    await start();
    await advance(6_000);
    mockPhone.meter = -160;
    await advance(7_000);
    expect(errors).toEqual([]);
    await advance(23_000);
    expect(said(errors)).toEqual(["taken"]);
    expect(errors[0]).toMatchObject({ recoverable: true, message: expect.stringMatching(/picks up when it is free/) });
    mockPhone.meter = -35;
    await advance(500);
    expect(said(errors)).toEqual(["taken", "capture-back"]);
    await advance(9_500);
    await recorder.stop();
    await recorder.drain?.();
    expect(said(errors)).toEqual(["taken", "capture-back"]);
    expect(Math.abs(rows.at(-1)!.endMs - 46_000)).toBeLessThanOrEqual(200);
  });

  test("a quiet room is not a call", async () => {
    const { recorder, start, errors } = await open("android");
    mockPhone.meter = -160;
    await start();
    for (let i = 0; i < 6; i++) {
      await advance(6_000);
      mockPhone.meter = -75;
      await advance(200);
      mockPhone.meter = -160;
    }
    expect(errors).toEqual([]);
    await recorder.stop();
  });

  test("a meeting paused during the call starts counting afresh when it resumes", async () => {
    const { recorder, start, errors } = await open("android");
    mockPhone.meter = -160;
    await start();
    await advance(6_000);
    await recorder.pause();
    await advance(60_000);
    await recorder.resume();
    await advance(6_000);
    expect(errors).toEqual([]);
    await advance(3_000);
    expect(said(errors)).toEqual(["taken"]);
    // Paused and resumed with the call still on: nothing is back until something is heard.
    await recorder.pause();
    await recorder.resume();
    await advance(3_000);
    expect(said(errors)).toEqual(["taken"]);
    mockPhone.meter = -40;
    await advance(200);
    expect(said(errors)).toEqual(["taken", "capture-back"]);
    await recorder.stop();
  });

  test("the time a failed recorder was away is not counted as silence", async () => {
    const { recorder, start, errors } = await open("android");
    mockPhone.meter = -160;
    await start();
    await advance(1_000);
    mockPhone.busy = true;
    mockPhone.devices.at(-1)!.fails();
    await advance(20_000);
    mockPhone.busy = false;
    await advance(4_000);
    expect(said(errors)).toEqual(["taken", "capture-back"]);
    await recorder.stop();
  });
});

describe("a call on an iPhone, while a meeting is recording", () => {
  const spoken = (rows: TranscriptSegment[]) => rows.reduce((total, row) => total + row.endMs - row.startMs, 0);
  const about = (value: number, wanted: number) => expect(Math.abs(value - wanted)).toBeLessThanOrEqual(1_000);

  async function call(options: { mayResume: boolean; onScreen: boolean; deaf?: boolean }) {
    const meeting = await open("ios");
    await meeting.start();
    await advance(5_200);
    mockPhone.onScreen = options.onScreen;
    startCall();
    if (options.deaf) mockPhone.deaf = true;
    await advance(3_000);
    expect(meeting.errors.map((error) => [error.recoverable, error.message])).toEqual([
      [true, expect.stringMatching(/picks up when it is free/)],
    ]);
    // What was said before the call is already safe.
    about(spoken(meeting.rows), 5_200);
    await advance(37_000);
    expect(openMicrophones()).toBe(0);
    endCall(options.mayResume);
    await advance(options.deaf ? 13_000 : 3_000);
    expect(openMicrophones()).toBe(1);
    expect(meeting.errors.at(-1)!.kind).toBe("capture-back");
    await advance(7_000);
    await meeting.recorder.stop();
    await meeting.recorder.drain?.();
    return meeting;
  }

  test.each([
    ["iOS starts it again", { mayResume: true, onScreen: false }],
    ["iOS does not, and the locked phone lets the app run on", { mayResume: false, onScreen: false }],
    ["iOS does not, and the app is on the screen", { mayResume: false, onScreen: true }],
  ])("%s: the rest is recorded, once, at the right times", async (_, options) => {
    const { rows } = await call(options);
    const after = rows.filter((row) => row.startMs > 6_500);
    // Nothing is placed during the call, and nothing after it is placed early.
    expect(after[0]!.startMs).toBeGreaterThanOrEqual(options.onScreen ? 45_000 : 44_000);
    about(rows.at(-1)!.endMs, 55_200);
    about(spoken(after), 55_200 - after[0]!.startMs);
    for (const [i, row] of rows.entries()) if (i) expect(row.startMs).toBeGreaterThanOrEqual(rows[i - 1]!.endMs);
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
    expect(audioLeft()).toEqual([]);
  });

  test("a paused recorder is never replaced while the phone is locked", async () => {
    await call({ mayResume: true, onScreen: false });
    expect(mockPhone.devices).toHaveLength(1);
  });

  test("trying again during the call does not spoil iOS's own restart", async () => {
    const { recorder, start } = await open("ios");
    await start();
    await advance(5_000);
    mockPhone.onScreen = false;
    startCall();
    await advance(20_000);
    endCall(true);
    expect(openMicrophones()).toBe(1);
    await recorder.stop();
  });

  test("a microphone that stops unnoticed by the audio library is started again", async () => {
    const { recorder, start } = await open("ios");
    await start();
    await advance(5_000);
    mockPhone.onScreen = false;
    mockPhone.devices[0]!.stopHearing();
    await advance(3_000);
    expect(openMicrophones()).toBe(1);
    await recorder.stop();
  });

  test("back in the app during the call and away again: the recorder iOS can start is still there", async () => {
    const { recorder, start, rows } = await open("ios");
    await start();
    await advance(5_200);
    startCall();
    await advance(25_000);
    mockPhone.onScreen = false;
    jest.setSystemTime(Date.now() + 10_000);
    endCall(true);
    expect(openMicrophones()).toBe(1);
    await advance(5_000);
    await recorder.stop();
    await recorder.drain?.();
    about(rows.at(-1)!.endMs, 45_200);
  });

  test("without background audio, a locked phone is left alone and says nothing false", async () => {
    const meeting = await open("ios");
    mockPhone.foregroundOnly = true;
    await meeting.start();
    await advance(5_000);
    mockPhone.onScreen = false;
    mockPhone.devices[0]!.pause();
    await advance(20_000);
    expect(openMicrophones()).toBe(0);
    expect(meeting.errors.map((error) => error.kind)).toEqual(["background-unavailable"]);
    mockPhone.onScreen = true;
    await advance(3_000);
    expect(openMicrophones()).toBe(1);
    await meeting.recorder.stop();
  });

  test("a recorder that fails, then Pause and Resume: the sentence goes", async () => {
    const { recorder, start, errors } = await open("ios");
    await start();
    await advance(5_000);
    mockPhone.devices[0]!.fails();
    await advance(500);
    await recorder.pause();
    await recorder.resume();
    expect(errors.at(-1)!.kind).toBe("capture-back");
    await recorder.stop();
  });

  test("a recorder that will not start again is replaced once the app is on the screen", async () => {
    const { rows } = await call({ mayResume: true, onScreen: true, deaf: true });
    expect(mockPhone.devices.length).toBeGreaterThan(1);
    expect(mockPhone.devices.slice(0, -1).every((device) => device.released)).toBe(true);
    about(rows.at(-1)!.endMs, 65_200);
  });

  test("a call that came and went while iOS had stopped the app does not pull later words forward", async () => {
    const { recorder, start, rows } = await open("ios");
    await start();
    await advance(5_200);
    startCall();
    jest.setSystemTime(Date.now() + 40_000);
    endCall(true);
    await advance(6_000);
    await recorder.stop();
    await recorder.drain?.();
    about(rows.at(-1)!.endMs, 51_200);
    about(spoken(rows), 11_200);
  });

  test("Pause during a call is a pause, and Resume after it records", async () => {
    const { recorder, start, errors } = await open("ios");
    await start();
    await advance(5_000);
    startCall();
    await advance(5_000);
    await recorder.pause();
    endCall(false);
    await advance(20_000);
    expect(openMicrophones()).toBe(0);
    await recorder.resume();
    await advance(3_000);
    expect(openMicrophones()).toBe(1);
    expect(errors.at(-1)!.kind).toBe("capture-back");
    await recorder.stop();
  });

  // Before the call, as it starts, while it is said, during it, as it ends, as the clock is caught up, and after.
  const moments = [4_900, 5_300, 5_600, 7_000, 15_600, 30_000, 45_100, 45_600, 46_100, 47_100, 49_000, 52_000];
  test.each(moments.flatMap((killed) => [[killed, "locked"], [killed, "on the screen"]] as [number, string][]))(
    "the app killed %i ms in, %s: every second heard is there afterwards, once", async (killed, where) => {
      const { start, rows } = await open("ios");
      mockPhone.onScreen = where !== "locked";
      await start();
      const steps = [[5_200, startCall], [45_000, () => endCall(true)]] as const;
      let now = 0;
      for (const [at, happens] of steps) if (at < killed) {
        await advance(at - now);
        now = at;
        happens();
      }
      await advance(killed - now);
      for (const device of mockPhone.devices) device.flush();
      const heard = mockPhone.devices.reduce((sum, device) => sum + device.heardMs, 0);
      const written = rows.map((row) => [row.startMs, row.endMs] as const);
      jest.clearAllTimers();

      const next = createDeviceSpool();
      await next.restore();
      await next.restore();
      const kept = next.list().map((clip) => [clip.offsetMs, clip.offsetMs + clip.durationMs] as const);
      const all = [...written, ...kept].sort((a, b) => a[0] - b[0]);
      const total = all.reduce((sum, [from, to]) => sum + to - from, 0);
      expect(Math.abs(total - heard)).toBeLessThanOrEqual(all.length);
      for (const [i, [from]] of all.entries()) if (i) expect(from).toBeGreaterThanOrEqual(all[i - 1]![1]);
      // Words after the call are not found at a time during it.
      if (where === "locked" && killed > 46_000) expect(all.at(-1)![1]).toBeGreaterThanOrEqual(killed - 700);
      expect(next.interruptedWavs()).toEqual([]);
    });
});
