import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { CLOUD_TRANSCRIPTION_CONSENT_VERSION } from "@context/shared";
import { PHONE_ONLY } from "../../features/recordings/messages";
import { mockAudioModule, mockDirectory, mockDisk, mockFile, mockFolders, mockPhone, resetPhone } from "./phoneFakes";

/**
 * AN IPHONE APP FROM BEFORE `linkMeetingWav`, which is the one in the App Store. It gets this code over the air and
 * cannot protect the recorder's own file, so a copy of the newest seconds is kept instead. These hold that a crash
 * costs at most three seconds, that the copy never outlives its use, and that the phone never speaks of a browser.
 */

jest.mock("convex/react", () => ({}));
jest.mock("../../features/recordings/useTranscriptionConsent", () => ({}));
jest.mock("react-native", () => ({ AppState: { currentState: "active" }, Platform: { get OS() { return mockPhone.os; } } }));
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
  linkWav: () => false, speechHost: () => null,
}));
jest.mock("../../features/recordings/appleSpeech", () => ({
  linkWav: () => false, speechHost: () => null,
}));
jest.mock("@context/sdk/recordingPlatform", () => jest.requireActual("@context/sdk/recordingPlatform.native"));
jest.mock("../../features/recordings/spoolDevice", () => jest.requireActual("../../features/recordings/spoolDevice.ts"));

/* eslint-disable @typescript-eslint/no-require-imports */
const { recordings } = require("../../features/meetings/recordings") as typeof import("../../features/meetings/recordings");
const { fakeTranscriber, setTranscriber, setTranscriptionConsent } = require("../../features/recordings/transcriber") as typeof import("../../features/recordings/transcriber");
const { setAudioSpool } = require("../../features/recordings/spool") as typeof import("../../features/recordings/spool");
const { forgetSpooledAudio } = require("../../features/recordings/spoolDrain") as typeof import("../../features/recordings/spoolDrain");
const { createDeviceSpool } = require("../../features/recordings/spoolDevice.ts") as typeof import("../../features/recordings/spoolDevice");
const { setCaptureOffline } = require("../../features/recordings/connectivity") as typeof import("../../features/recordings/connectivity");
const { setCurrentAccount } = require("../../features/offline/account") as typeof import("../../features/offline/account");
const { endSession } = require("../../features/offline/epoch") as typeof import("../../features/offline/epoch");
const { openInputs } = require("@context/recordings/expo/recordingFiles") as typeof import("@context/recordings/expo/recordingFiles");
/* eslint-enable @typescript-eslint/no-require-imports */

const MEETING = `mtg_${"a".repeat(20)}`;
const CACHE = "file:///cache/ExpoAudio";
const MOST_LOST_MS = 3_000;
const audio = () => [...mockDisk.keys()].filter((name) => /\.(wav|active|part|localwav)$/.test(name));
const copies = () => [...mockDisk.keys()].filter((name) => name.includes(".active"));

function crash() {
  for (const device of mockPhone.devices) device.flush();
  jest.clearAllTimers();
  mockPhone.devices.length = 0;
  openInputs.clear();
}

async function record() {
  setAudioSpool(createDeviceSpool());
  const recorder = await recordings.recorder("work");
  const errors: string[] = [];
  recorder.onError((error) => errors.push(error.message));
  recorder.onSegment(() => {});
  await recorder.start({ sessionId: MEETING, systemAudio: false, persistTranscript: async () => {} });
  return { recorder, errors };
}

/** What the next launch has of the meeting, as one span, and that no second is there twice or missing in the middle. */
async function recovered() {
  const spool = createDeviceSpool();
  setAudioSpool(spool);
  await spool.restore();
  await spool.restore();
  const clips = spool.list();
  for (const [at, clip] of clips.entries()) {
    const before = clips[at - 1];
    if (before) expect(clip.offsetMs).toBe(before.offsetMs + before.durationMs);
  }
  expect(copies()).toEqual([]);
  const last = clips.at(-1);
  return { from: clips[0]?.offsetMs ?? 0, to: last ? last.offsetMs + last.durationMs : 0 };
}

beforeEach(() => {
  jest.useFakeTimers();
  resetPhone("ios");
  mockFolders.add(CACHE);
  openInputs.clear();
  setCurrentAccount("alice");
  setCaptureOffline(true);
  setTranscriptionConsent(CLOUD_TRANSCRIPTION_CONSENT_VERSION);
});

afterEach(() => {
  setTranscriber(null);
  setTranscriptionConsent(null);
  setCaptureOffline(false);
  setAudioSpool(undefined);
  setCurrentAccount(null);
  jest.useRealTimers();
});

describe("a crash costs at most three seconds", () => {
  test.each([4_000, 7_500, 9_900, 10_600, 22_500])("after %s ms", async (heard) => {
    await record();
    await jest.advanceTimersByTimeAsync(heard);
    crash();
    const { from, to } = await recovered();
    expect(from).toBe(0);
    expect(to).toBeGreaterThanOrEqual(heard - MOST_LOST_MS);
    expect(to).toBeLessThanOrEqual(heard);
  });

  test.each([9_750, 10_000, 10_750, 11_000, 15_900])("after %s ms of a loud room, where a piece ends long before what was heard", async (heard) => {
    mockPhone.room = (ms) => (ms > 5_000 && ms < 5_400 ? 5_000 : 8_000);
    await record();
    await jest.advanceTimersByTimeAsync(heard);
    crash();
    const { from, to } = await recovered();
    expect(from).toBe(0);
    expect(to).toBeGreaterThanOrEqual(heard - MOST_LOST_MS);
  });

  test("at every change it makes to the disk", async () => {
    let done = 0, at = Infinity;
    let stopped: number | null = null;
    const began = () => Date.now() - start;
    let start = 0;
    const file = mockFile.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
    const spies = ["write", "move", "delete", "create"].map((name) => {
      const real = file[name]!;
      return jest.spyOn(file, name).mockImplementation(function (this: unknown, ...a: unknown[]) {
        if (done >= at) { stopped ??= began(); throw Error("The app stopped"); }
        done++;
        return real.apply(this, a);
      });
    });
    const HEARD = 13_000;
    const run = async (limit: number) => {
      resetPhone("ios");
      mockFolders.add(CACHE);
      done = 0; at = limit; stopped = null; start = Date.now();
      try { await record(); await jest.advanceTimersByTimeAsync(HEARD); } catch { /* It stopped. */ }
      crash();
      at = Infinity;
    };
    await run(Infinity);
    const steps = done;
    expect(steps).toBeGreaterThan(20);
    for (let limit = 0; limit < steps; limit++) {
      await run(limit);
      const { from, to } = await recovered();
      expect([limit, from]).toEqual([limit, 0]);
      expect([limit, to >= stopped! - MOST_LOST_MS]).toEqual([limit, true]);
    }
    spies.forEach((spy) => spy.mockRestore());
  });

  test("also once every earlier piece has been sent and its folder is gone", async () => {
    setTranscriber({ ...fakeTranscriber(), transcribe: async (clip) => ({ refusedSegments: 0, segments: [{
      id: `${clip.chunkId}-0`, startMs: clip.offsetMs, endMs: clip.offsetMs + clip.durationMs,
      channel: "mic", text: "words", speaker: null, confidence: null,
    }] }) });
    setCaptureOffline(false);
    await record();
    await jest.advanceTimersByTimeAsync(17_000);
    setCaptureOffline(true);
    crash();
    const { from, to } = await recovered();
    expect(from).toBe(10_000);
    expect(to).toBeGreaterThanOrEqual(17_000 - MOST_LOST_MS);
  });
});

test("a meeting that ends leaves every second once, no copy, and never speaks of trouble saving", async () => {
  const { recorder, errors } = await record();
  await jest.advanceTimersByTimeAsync(13_000);
  expect(copies()).toHaveLength(1);
  await recorder.stop();
  expect(copies()).toEqual([]);
  expect(await recovered()).toEqual({ from: 0, to: 13_000 });
  expect(errors).not.toContain(PHONE_ONLY);
});

test("signing out takes the copy, and it does not come back", async () => {
  const { recorder } = await record();
  await jest.advanceTimersByTimeAsync(8_000);
  expect(copies()).toHaveLength(1);
  expect(await forgetSpooledAudio()).toEqual({ left: 0 });
  endSession();
  await jest.advanceTimersByTimeAsync(5_000);
  await recorder.stop().catch(() => {});
  expect(audio()).toEqual([]);
});

test("turning cloud transcription off takes a copy the app stopped in the middle of writing", async () => {
  await record();
  await jest.advanceTimersByTimeAsync(4_000);
  crash();
  const name = copies()[0]!;
  mockDisk.set(`${name}.part`, Uint8Array.of(1));
  setAudioSpool(createDeviceSpool());
  expect(await forgetSpooledAudio("cloud")).toEqual({ left: 0 });
  expect(audio()).toEqual([]);
});

test("a full phone is told about the phone, not a browser", async () => {
  const { recorder, errors } = await record();
  const write = jest.spyOn(mockFile.prototype, "write").mockImplementation(() => { throw Error("Full"); });
  await jest.advanceTimersByTimeAsync(11_000);
  write.mockRestore();
  expect(errors).toContain(PHONE_ONLY);
  expect(errors.join(" ")).not.toMatch(/browser|tab/i);
  await recorder.stop();
});
