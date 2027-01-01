import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { CLOUD_TRANSCRIPTION_CONSENT_VERSION } from "@context/shared";
import type { TranscriptSegment } from "../../features/meetings/protocol";
import { mockAudioModule, mockDirectory, mockFile, mockLinkWav, mockPhone, endCall, resetPhone, startCall } from "./phoneFakes";

/** What the page says about the recorder, over the real recorder and the real binding to the meeting. */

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
  linkWav: (from: string, to: string) => mockLinkWav(from, to), speechHost: () => null,
}));
jest.mock("../../features/recordings/appleSpeech", () => ({
  linkWav: (from: string, to: string) => mockLinkWav(from, to), speechHost: () => null,
}));
jest.mock("@context/sdk/recordingPlatform", () => jest.requireActual("@context/sdk/recordingPlatform.native"));
jest.mock("../../features/recordings/spoolDevice", () => jest.requireActual("../../features/recordings/spoolDevice.ts"));

/* eslint-disable @typescript-eslint/no-require-imports */
const { recordings } = require("../../features/meetings/recordings") as typeof import("../../features/meetings/recordings");
const { bindRecorder } = require("../../features/meetings/controller/bindRecorder") as typeof import("../../features/meetings/controller/bindRecorder");
const { fakeTranscriber, setTranscriber, setTranscriptionConsent } =
  require("../../features/recordings/transcriber") as typeof import("../../features/recordings/transcriber");
const { setAudioSpool } = require("../../features/recordings/spool") as typeof import("../../features/recordings/spool");
const { createDeviceSpool } = require("../../features/recordings/spoolDevice.ts") as typeof import("../../features/recordings/spoolDevice");
const { setCurrentAccount } = require("../../features/offline/account") as typeof import("../../features/offline/account");
/* eslint-enable @typescript-eslint/no-require-imports */

const MEETING = `mtg_${"a".repeat(20)}`;
const advance = (ms: number) => jest.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  jest.useFakeTimers();
  resetPhone("ios");
  setCurrentAccount("alice");
  setAudioSpool(createDeviceSpool());
  setTranscriptionConsent(CLOUD_TRANSCRIPTION_CONSENT_VERSION);
});

afterEach(() => {
  setTranscriber(null);
  setTranscriptionConsent(null);
  setAudioSpool(undefined);
  setCurrentAccount(null);
  jest.useRealTimers();
});

/** A real meeting on Dec 31, 2026: one clip failed as a call came in, and "not being transcribed" stayed up over its words. */
describe("the line on the page after a clip fails", () => {
  async function onPage() {
    let failing = false;
    /** The answer that it failed takes a while, as it did that day. */
    let wait = 0;
    let failed = 0;
    const slowly = () => new Promise<never>((_, reject) => {
      setTimeout(() => { failed += 1; reject(Error("The engine failed")); }, wait);
    });
    setTranscriber({
      ...fakeTranscriber(),
      transcribe: (clip) => failing ? slowly() : Promise.resolve({ refusedSegments: 0, segments: [{
        id: clip.chunkId + "-0", startMs: clip.offsetMs, endMs: clip.offsetMs + clip.durationMs,
        channel: "mic", text: "words", speaker: null, confidence: null,
      }] }),
    });
    const recorder = await recordings.recorder("work");
    const rows: TranscriptSegment[] = [];
    const page = {
      snapshot: { captureError: null as string | null }, recorderOff: [], listeningFor: null,
      require: () => ({ recorder }), detachRecorder() {}, apply() {},
      set(next: { captureError: string | null }) { page.snapshot = next; },
    };
    bindRecorder(page as never, MEETING);
    recorder.onSegment((row) => rows.push(row));
    await recorder.start({ sessionId: MEETING, systemAudio: false, persistTranscript: async () => {} });
    return {
      recorder, rows, line: () => page.snapshot.captureError, failures: () => failed,
      fail: (now: boolean, after = 0) => { failing = now; wait = after; },
    };
  }

  test("it goes once clips are saved again", async () => {
    const { recorder, line, fail } = await onPage();
    await advance(11_000);
    fail(true);
    await advance(10_100);
    expect(line()).toMatch(/will be sent later/);
    fail(false);
    await advance(10_500);
    expect(line()).toBeNull();
    await recorder.stop();
    expect(line()).toBeNull();
  });

  test("and when a call comes in at the same moment", async () => {
    const { recorder, line, fail, failures, rows } = await onPage();
    await advance(16_800);
    fail(true, 4_000);
    startCall();
    await advance(3_000);
    expect(line()).toMatch(/Something else took the microphone/);
    expect(failures()).toBe(0);
    await advance(47_000);
    expect(failures()).toBeGreaterThan(0);
    fail(false);
    expect(line()).toMatch(/Something else took the microphone/);
    endCall(true);
    await advance(12_000);
    expect(line()).toBeNull();
    expect(rows.at(-1)!.startMs).toBeGreaterThan(66_000);
    await recorder.stop();
  });
});
