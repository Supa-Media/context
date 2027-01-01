import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { CLOUD_TRANSCRIPTION_CONSENT_VERSION } from "@context/shared";
import { mockAudioModule, mockDirectory, mockDisk, mockFile, mockFolders, mockLinkWav, mockPhone, resetPhone } from "./phoneFakes";

/**
 * THE COPY AN IPHONE LEAVES IN ITS CACHE. A meeting's file has two names, and a crash leaves both. These hold that the
 * cache one goes, that it goes only when the protected one is there to recover from, and that nothing in use is touched.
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
  linkWav: (from: string, to: string) => mockLinkWav(from, to), speechHost: () => null,
}));
jest.mock("../../features/recordings/appleSpeech", () => ({
  linkWav: (from: string, to: string) => mockLinkWav(from, to), speechHost: () => null,
}));
jest.mock("@context/sdk/recordingPlatform", () => jest.requireActual("@context/sdk/recordingPlatform.native"));
jest.mock("../../features/recordings/spoolDevice", () => jest.requireActual("../../features/recordings/spoolDevice.ts"));

/* eslint-disable @typescript-eslint/no-require-imports */
const { recordings } = require("../../features/meetings/recordings") as typeof import("../../features/meetings/recordings");
const { setTranscriptionConsent } = require("../../features/recordings/transcriber") as typeof import("../../features/recordings/transcriber");
const { setAudioSpool } = require("../../features/recordings/spool") as typeof import("../../features/recordings/spool");
const { forgetMeetingAudio, forgetSpooledAudio } = require("../../features/recordings/spoolDrain") as typeof import("../../features/recordings/spoolDrain");
const { createDeviceSpool } = require("../../features/recordings/spoolDevice.ts") as typeof import("../../features/recordings/spoolDevice");
const { setCaptureOffline } = require("../../features/recordings/connectivity") as typeof import("../../features/recordings/connectivity");
const { setCurrentAccount } = require("../../features/offline/account") as typeof import("../../features/offline/account");
const { endSession } = require("../../features/offline/epoch") as typeof import("../../features/offline/epoch");
const { phoneRecorder } = require("@context/recordings/phoneRecorder") as typeof import("@context/recordings/phoneRecorder");
const { openInputs } = require("@context/recordings/expo/recordingFiles") as typeof import("@context/recordings/expo/recordingFiles");
/* eslint-enable @typescript-eslint/no-require-imports */

const MEETING = `mtg_${"a".repeat(20)}`;
const CACHE = "file:///cache/ExpoAudio";
const HEARD = 22_500;
const inCache = () => [...mockDisk.keys()].filter((name) => name.startsWith(CACHE));
const kept = (spool: ReturnType<typeof createDeviceSpool>) => spool.list().map((clip) => [clip.offsetMs, clip.offsetMs + clip.durationMs]);
const WHOLE = [[0, 10_000], [10_000, 20_000], [20_000, HEARD]];

/** The process ends: its timers, its recorders and what it remembered go, and only the disk is left. */
function crash() {
  for (const device of mockPhone.devices) device.flush();
  jest.clearAllTimers();
  mockPhone.devices.length = 0;
  openInputs.clear();
}

async function record(ms = HEARD) {
  setAudioSpool(createDeviceSpool());
  const recorder = await recordings.recorder("work");
  await recorder.start({ sessionId: MEETING, systemAudio: false, persistTranscript: async () => {} });
  await jest.advanceTimersByTimeAsync(ms);
  return recorder;
}

/** A new process, reading the same disk. */
function launch() {
  const spool = createDeviceSpool();
  setAudioSpool(spool);
  return spool;
}

/** Every change to the disk, counted. At `at` the app stops: that change and every later one never happens. */
function stopAfter(at: number) {
  let done = 0;
  const step = () => { if (done >= at) throw Error("The app stopped"); done++; };
  const file = mockFile.prototype, folder = mockDirectory.prototype;
  const spies = ([[file, "write"], [file, "move"], [file, "delete"], [file, "create"], [folder, "delete"], [folder, "create"]] as unknown as [Record<string, (...a: unknown[]) => unknown>, string][])
    .map(([owner, name]) => {
      const real = owner[name]!;
      return jest.spyOn(owner, name).mockImplementation(function (this: unknown, ...a: unknown[]) { step(); return real.apply(this, a); });
    });
  return { count: () => done, end: () => spies.forEach((spy) => spy.mockRestore()) };
}

beforeEach(() => {
  jest.useFakeTimers();
  resetPhone("ios");
  // `expo-audio` makes its folder itself, when a recorder is prepared.
  mockFolders.add(CACHE);
  openInputs.clear();
  setCurrentAccount("alice");
  setCaptureOffline(true);
  setTranscriptionConsent(CLOUD_TRANSCRIPTION_CONSENT_VERSION);
});

afterEach(() => {
  setTranscriptionConsent(null);
  setCaptureOffline(false);
  setAudioSpool(undefined);
  setCurrentAccount(null);
  jest.useRealTimers();
});

describe("the app stops in the middle of an iPhone meeting", () => {
  test("the next launch keeps the meeting once and leaves nothing in the cache", async () => {
    await record();
    crash();
    expect(inCache()).toHaveLength(1);
    const next = launch();
    await next.restore();
    expect(kept(next)).toEqual(WHOLE);
    expect(inCache()).toEqual([]);
    await next.restore();
    expect(kept(next)).toEqual(WHOLE);
  });

  test("and again at every step of recovery: the meeting is there once, whole, and the cache is empty", async () => {
    await record();
    crash();
    const before = new Map(mockDisk);
    const watched = stopAfter(Infinity);
    await launch().restore();
    const steps = watched.count();
    watched.end();
    expect(steps).toBeGreaterThan(4);
    for (let at = 0; at < steps; at++) {
      mockDisk.clear();
      for (const [name, body] of before) mockDisk.set(name, body);
      const stopped = stopAfter(at);
      try { await launch().restore(); } catch { /* It stopped. */ } finally { stopped.end(); }
      // The cache copy is only ever gone once the meeting is held somewhere recovery reads.
      const next = launch();
      await next.restore();
      expect([at, kept(next)]).toEqual([at, WHOLE]);
      expect([at, inCache()]).toEqual([at, []]);
      expect(next.interruptedWavs()).toEqual([]);
    }
  });

  test("a recovery that fails keeps the protected copy, and the next one finishes", async () => {
    await record();
    crash();
    const write = jest.spyOn(mockFile.prototype, "write").mockImplementation(() => { throw Error("Full"); });
    await launch().restore();
    write.mockRestore();
    expect(inCache()).toEqual([]);
    const next = launch();
    await next.restore();
    expect(kept(next)).toEqual(WHOLE);
  });

  test.each([
    ["signing out", () => forgetSpooledAudio()],
    ["turning transcription off", () => forgetSpooledAudio("cloud")],
  ] as [string, () => Promise<{ left: number }>][])("%s leaves none of it, with no launch in between", async (_, forget) => {
    await record();
    crash();
    launch();
    expect(await forget()).toEqual({ left: 0 });
    expect([...mockDisk.keys()].filter((name) => /\.(wav|active)$/.test(name))).toEqual([]);
  });

  test("discarding the meeting takes it too", async () => {
    await record();
    crash();
    launch();
    await forgetMeetingAudio(MEETING);
    expect([...mockDisk.keys()]).toEqual([]);
  });

  test("signing out says so when the file will not go", async () => {
    await record();
    crash();
    launch();
    const real = mockFile.prototype.delete;
    const stuck = jest.spyOn(mockFile.prototype, "delete").mockImplementation(function (this: { uri: string }) {
      if (this.uri.includes("/ExpoAudio/")) throw Error("Busy");
      real.call(this as never);
    });
    expect((await forgetSpooledAudio()).left).toBeGreaterThan(0);
    stuck.mockRestore();
  });
});

test("a meeting whose last words would not save is kept in one place, not two", async () => {
  const recorder = await record();
  const write = jest.spyOn(mockFile.prototype, "write").mockImplementation(() => { throw Error("Full"); });
  await recorder.stop().catch(() => {});
  write.mockRestore();
  expect(inCache()).toEqual([]);
  crash();
  const next = launch();
  await next.restore();
  expect(kept(next)).toEqual(WHOLE);
});

test("signing out during a meeting takes the file being written, and what is said after is not kept", async () => {
  const recorder = await record(4_000);
  expect(await forgetSpooledAudio()).toEqual({ left: 0 });
  expect(inCache()).toEqual([]);
  endSession();
  await recorder.stop().catch(() => {});
  expect([...mockDisk.keys()].filter((name) => /\.(wav|active)$/.test(name))).toEqual([]);
});

describe("what is in use is left alone", () => {
  test("a meeting being recorded loses nothing to a recovery, a discard of another, or both", async () => {
    const recorder = await record(4_000);
    const spool = createDeviceSpool();
    await forgetMeetingAudio(`mtg_${"b".repeat(20)}`);
    await spool.restore(new Set([MEETING]));
    expect(inCache()).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(HEARD - 4_000);
    await recorder.stop();
    expect(kept(spool)).toEqual(WHOLE);
    expect(inCache()).toEqual([]);
    expect(openInputs.size).toBe(0);
  });

  test("turning transcription off does not take a file being recorded", async () => {
    const recorder = await record(4_000);
    await forgetSpooledAudio("cloud");
    expect(inCache()).toHaveLength(1);
    await recorder.stop().catch(() => {});
    expect(inCache()).toEqual([]);
  });

  test("a spoken message is safe while it is said and while it is read", async () => {
    const spoken = phoneRecorder(() => false);
    const spool = launch();
    expect(await spoken.start(() => {})).toBeNull();
    await jest.advanceTimersByTimeAsync(1_000);
    await spool.restore();
    expect(inCache()).toHaveLength(1);
    const real = mockFile.prototype.base64;
    const reading = jest.spyOn(mockFile.prototype, "base64").mockImplementation(async function (this: never) {
      await spool.restore();
      return real.call(this);
    });
    const said = await spoken.finish();
    reading.mockRestore();
    expect(said!.base64.length).toBeGreaterThan(100);
    expect(inCache()).toEqual([]);
    expect(openInputs.size).toBe(0);
  });
});

describe("an Android phone, whose cache holds the only copy", () => {
  const AUDIO = "file:///cache/Audio";
  const left = () => [...mockDisk.keys()].filter((name) => name.startsWith(AUDIO));
  beforeEach(() => {
    resetPhone("android");
    mockFolders.add(AUDIO);
  });

  test("a spoken message cut off by a crash goes at the next launch", async () => {
    await phoneRecorder(() => false).start(() => {});
    await jest.advanceTimersByTimeAsync(1_000);
    crash();
    expect(left()).toHaveLength(1);
    await launch().restore();
    expect(left()).toEqual([]);
  });

  test.each([
    ["signing out", () => forgetSpooledAudio()],
    ["turning transcription off", () => forgetSpooledAudio("cloud")],
    ["discarding a meeting", () => forgetMeetingAudio(MEETING)],
  ] as [string, () => Promise<unknown>][])("%s takes it too", async (_, forget) => {
    await phoneRecorder(() => false).start(() => {});
    await jest.advanceTimersByTimeAsync(1_000);
    crash();
    launch();
    await forget();
    expect(left()).toEqual([]);
  });

  test("a meeting cut off by a crash is there once, whatever stops its recovery", async () => {
    await record(5_000);
    crash();
    expect(left()).toHaveLength(1);
    const before = new Map(mockDisk), folders = [...mockFolders];
    const watched = stopAfter(Infinity);
    await launch().restore();
    const steps = watched.count();
    watched.end();
    expect(steps).toBeGreaterThan(0);
    for (let at = 0; at < steps; at++) {
      mockDisk.clear();
      for (const [name, body] of before) mockDisk.set(name, body);
      for (const folder of folders) mockFolders.add(folder);
      const stopped = stopAfter(at);
      try { await launch().restore(); } catch { /* It stopped. */ } finally { stopped.end(); }
      const next = launch();
      await next.restore();
      expect([at, next.list().map((clip) => clip.offsetMs)]).toEqual([at, [0, 4000]]);
      expect([at, left()]).toEqual([at, []]);
    }
  });

  test("another account's cut off meeting outlives a launch and a sign-out by this one", async () => {
    await record(5_000);
    crash();
    setCurrentAccount("bob");
    await launch().restore();
    await forgetSpooledAudio();
    expect(left()).toHaveLength(1);
    setCurrentAccount("alice");
    const next = launch();
    await next.restore();
    expect(next.list().map((clip) => clip.offsetMs)).toEqual([0, 4000]);
  });

  test("a clip another app's recording still needs is not cleared by Meetings'", async () => {
    const id = "0123abcd-0123-0123-0123-0123456789ab", folder = "file:///documents/recordings-abc";
    mockFolders.add(folder).add(`${folder}/rec_1`);
    mockDisk.set(`${folder}/rec_1/0_0_1_${id}.pending`, new Uint8Array());
    mockDisk.set(`${AUDIO}/recording-${id}.m4a`, Uint8Array.of(1));
    await launch().restore();
    await forgetSpooledAudio();
    expect(left()).toHaveLength(1);
  });

  test("a meeting being recorded, or a message being said, is left alone", async () => {
    const recorder = await record(2_000);
    const spool = createDeviceSpool();
    await spool.restore(new Set([MEETING]));
    expect(left()).toHaveLength(1);
    await recorder.stop();
    expect(spool.list()).toHaveLength(1);

    const spoken = phoneRecorder(() => false);
    await spoken.start(() => {});
    await jest.advanceTimersByTimeAsync(500);
    await spool.restore();
    expect(left()).toHaveLength(1);
    expect((await spoken.finish())!.base64.length).toBeGreaterThan(100);
    expect(left()).toEqual([]);
  });

  test("markers that cannot be read stop the clearing", async () => {
    await record(5_000);
    crash();
    const spool = launch();
    const list = mockDirectory.prototype.list;
    const broken = jest.spyOn(mockDirectory.prototype, "list").mockImplementation(function (this: { uri: string }) {
      if (this.uri.includes("/meeting-audio")) throw Error("Unavailable");
      return list.call(this as never);
    });
    await spool.restore().catch(() => {});
    broken.mockRestore();
    expect(left()).toHaveLength(1);
  });
});
