import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { wavFile } from "@context/recordings/wav";
import { accountJoined, setCurrentAccount } from "../features/offline/account";
import { currentEpoch, endSession } from "../features/offline/epoch";
import { chunkIdFor } from "@context/recordings/chunks";

/**
 * The phone's spool, against a file system in a `Map`.
 *
 * `spoolDevice.ts` is reached by its explicit path, because `jest.config.js`
 * resolves `.web.ts` first and the web half is `null` by design. What is
 * checked is the part a device test cannot show quickly and a mistake in which
 * costs somebody their meeting: where the files go, that nothing is ever half
 * written, that a sign-out mid-write takes the write back, and that the wipe is
 * counted rather than trusted.
 *
 * ## Sabotage record
 *
 *  - `keep` without the after-write epoch check: **"a write that a sign-out
 *    overtook is taken back"** fails.
 *  - `forgetAll` returning `{ left: 0 }` without re-listing: **"a wipe that did
 *    not land says so"** fails.
 *  - `list` not filtering names: **"only whole chunks are listed"** fails, and
 *    so did **"a disk that refuses the write keeps nothing"** — which is how a
 *    refused write was found leaving its `.part` behind. It no longer does.
 */

const mockFiles = new Map<string, Uint8Array | "moved-in">();
const mockDirs = new Set<string>();
let mockWriteHook: (() => void) | null = null;
let mockRefuseWrite = false;
let mockRefuseDelete = false;

function mockJoin(parts: unknown[]): string {
  return parts
    .map((part) => (typeof part === "string" ? part : String((part as { uri: string }).uri)))
    .join("/")
    .replace(/([^:/])\/\/+/g, "$1/");
}

const mockFileClass = class MockFile {
  readonly uri: string;
  constructor(...parts: unknown[]) {
    this.uri = mockJoin(parts);
  }
  get name(): string {
    return this.uri.slice(this.uri.lastIndexOf("/") + 1);
  }
  get size(): number { return mockFiles.get(this.uri)?.length ?? 0; }
  open() {
    const data = mockFiles.get(this.uri);
    if (!data || typeof data === "string") throw Error("Missing bytes");
    return {
      offset: 0,
      readBytes(length: number) { return data.slice(this.offset, this.offset + length); },
      close() {},
    };
  }
  get exists(): boolean {
    return mockFiles.has(this.uri);
  }
  create(): void {
    mockFiles.set(this.uri, new Uint8Array());
  }
  textSync() { return Buffer.from(mockFiles.get(this.uri) as Uint8Array).toString(); }
  write(bytes: Uint8Array | string): void {
    if (mockRefuseWrite) throw new Error("No space left on device.");
    mockFiles.set(this.uri, typeof bytes === "string" ? Buffer.from(bytes) : bytes);
    mockWriteHook?.();
  }
  move(destination: { uri: string }): void {
    if (mockRefuseWrite) throw Error("No space");
    const body = mockFiles.get(this.uri);
    if (body === undefined) throw new Error("No such file.");
    mockFiles.delete(this.uri);
    mockFiles.set(destination.uri, body);
    (this as { uri: string }).uri = destination.uri;
  }
  delete(): void {
    if (mockRefuseDelete) throw new Error("Refused.");
    if (!mockFiles.delete(this.uri)) throw new Error("No such file.");
  }
  async base64(): Promise<string> {
    const body = mockFiles.get(this.uri);
    if (body === undefined) throw new Error("No such file.");
    return body === "moved-in" ? "bW92ZWQ=" : Buffer.from(body).toString("base64");
  }
};

const mockDirectoryClass = class MockDirectory {
  readonly uri: string;
  constructor(...parts: unknown[]) {
    this.uri = mockJoin(parts);
  }
  get name(): string {
    return this.uri.slice(this.uri.lastIndexOf("/") + 1);
  }
  get exists(): boolean {
    return mockDirs.has(this.uri);
  }
  create(): void {
    // `intermediates: true` — every ancestor under the documents root.
    let at = this.uri;
    while (at.startsWith("file:///documents/")) {
      mockDirs.add(at);
      at = at.slice(0, at.lastIndexOf("/"));
    }
  }
  list(): unknown[] {
    const prefix = `${this.uri}/`;
    const children: unknown[] = [];
    for (const dir of mockDirs) {
      if (dir.startsWith(prefix) && !dir.slice(prefix.length).includes("/")) {
        children.push(new mockDirectoryClass(dir));
      }
    }
    for (const file of mockFiles.keys()) {
      if (file.startsWith(prefix) && !file.slice(prefix.length).includes("/")) {
        children.push(new mockFileClass(file));
      }
    }
    return children;
  }
  delete(): void {
    if (mockRefuseDelete) throw new Error("Refused.");
    for (const dir of [...mockDirs]) if (dir === this.uri || dir.startsWith(`${this.uri}/`)) mockDirs.delete(dir);
    for (const file of [...mockFiles.keys()]) if (file.startsWith(`${this.uri}/`)) mockFiles.delete(file);
  }
};

jest.mock("../features/meetings/capture/appleSpeech", () => ({
  linkWav(source: string, destination: string) {
    const audio = mockFiles.get(source);
    if (!audio) return false;
    mockFiles.set(destination, audio);
    return true;
  },
}));

jest.mock("expo-file-system", () => ({
  File: mockFileClass,
  Directory: mockDirectoryClass,
  Paths: {
    get cache() { return new mockDirectoryClass("file:///cache"); },
    get document() {
      return new mockDirectoryClass("file:///documents");
    },
  },
}));

/* eslint-disable @typescript-eslint/no-require-imports */
const { createExpoSpool } = require("@context/recordings/expo/spool") as typeof import("@context/recordings/expo/spool");
const { createDeviceSpool } =
  require("../features/meetings/capture/spoolDevice.ts") as typeof import("../features/meetings/capture/spoolDevice");
/* eslint-enable @typescript-eslint/no-require-imports */

const ONE = `mtg_${"a".repeat(20)}`;
const TWO = `mtg_${"b".repeat(20)}`;
const WAV = "audio/wav";

function bytes(...values: number[]): Uint8Array {
  return Uint8Array.from(values);
}

beforeEach(() => {
  mockFiles.clear();
  mockDirs.clear();
  mockWriteHook = null;
  mockRefuseWrite = false;
  mockRefuseDelete = false;
});

afterEach(() => {
  mockWriteHook = null;
});

describe("where a chunk goes", () => {
  test("into the documents directory, one folder per meeting, the name its whole index", () => {
    const spool = createDeviceSpool();
    const chunk = spool.keep(
      { meetingId: ONE, index: 2, offsetMs: 40_000, durationMs: 20_000 },
      { kind: "bytes", bytes: bytes(1, 2, 3), mimeType: WAV },
      currentEpoch(),
    );

    expect(chunk).not.toBeNull();
    expect(chunk!.key).toBe(`file:///documents/meeting-audio/${ONE}/2_40000_20000.wav`);
    expect(chunk!.chunkId).toBe(chunkIdFor(ONE, 2));
    expect(chunk!.mimeType).toBe(WAV);
    // Never the cache, which the OS may empty and `audio.ts` sweeps.
    expect([...mockFiles.keys()].every((uri) => uri.startsWith("file:///documents/"))).toBe(true);
  });

  test("a finished recording is moved in, not copied", () => {
    mockFiles.set("file:///cache/ExpoAudio/recording-1.m4a", "moved-in");
    const spool = createDeviceSpool();
    const chunk = spool.keep(
      { meetingId: ONE, index: 0, offsetMs: 0, durationMs: 20_000 },
      { kind: "file", uri: "file:///cache/ExpoAudio/recording-1.m4a", mimeType: "audio/mp4" },
      currentEpoch(),
    );

    expect(chunk!.key).toMatch(/\/0_0_20000\.m4a$/);
    expect(chunk!.mimeType).toBe("audio/mp4");
    expect(mockFiles.has("file:///cache/ExpoAudio/recording-1.m4a")).toBe(false);
  });

  test("the listing is by meeting and then by index, whatever order they were kept in", () => {
    const spool = createDeviceSpool();
    const epoch = currentEpoch();
    for (const [meetingId, index] of [
      [TWO, 0],
      [ONE, 10],
      [ONE, 2],
      [ONE, 0],
    ] as const) {
      spool.keep(
        { meetingId, index, offsetMs: index * 20_000, durationMs: 20_000 },
        { kind: "bytes", bytes: bytes(index), mimeType: WAV },
        epoch,
      );
    }
    expect(spool.list().map((chunk) => chunk.chunkId)).toEqual([
      chunkIdFor(ONE, 0),
      chunkIdFor(ONE, 2),
      chunkIdFor(ONE, 10),
      chunkIdFor(TWO, 0),
    ]);
  });

  test("only whole chunks are listed", () => {
    const spool = createDeviceSpool();
    spool.keep(
      { meetingId: ONE, index: 0, offsetMs: 0, durationMs: 20_000 },
      { kind: "bytes", bytes: bytes(1), mimeType: WAV },
      currentEpoch(),
    );
    // A write a crash interrupted, a file somebody else put there, and a
    // folder that is not a meeting.
    mockFiles.set(`file:///documents/meeting-audio/${ONE}/1_20000_20000.wav.part`, bytes(9));
    mockFiles.set(`file:///documents/meeting-audio/${ONE}/notes.txt`, bytes(9));
    mockDirs.add("file:///documents/meeting-audio/not-a-meeting");
    mockFiles.set("file:///documents/meeting-audio/not-a-meeting/0_0_1.wav", bytes(9));

    expect(spool.list().map((chunk) => chunk.index)).toEqual([0]);
  });

  test("the bytes read back are the bytes kept", async () => {
    const spool = createDeviceSpool();
    const chunk = spool.keep(
      { meetingId: ONE, index: 0, offsetMs: 0, durationMs: 20_000 },
      { kind: "bytes", bytes: bytes(97, 98, 99), mimeType: WAV },
      currentEpoch(),
    );
    await expect(spool.read(chunk!)).resolves.toBe("YWJj");
  });
});

describe("nothing is half kept", () => {
  test("a disk that refuses the write keeps nothing, and says so with null", () => {
    mockRefuseWrite = true;
    const spool = createDeviceSpool();
    const chunk = spool.keep(
      { meetingId: ONE, index: 0, offsetMs: 0, durationMs: 20_000 },
      { kind: "bytes", bytes: bytes(1), mimeType: WAV },
      currentEpoch(),
    );
    expect(chunk).toBeNull();
    expect(spool.list()).toEqual([]);
    // Not the chunk, and not the half-written file beside it either.
    expect([...mockFiles.keys()].filter((uri) => uri.includes("meeting-audio"))).toEqual([]);
  });

  test("an id that is not a meeting's is refused rather than made into a path", () => {
    const spool = createDeviceSpool();
    const chunk = spool.keep(
      { meetingId: "../../escape", index: 0, offsetMs: 0, durationMs: 1 },
      { kind: "bytes", bytes: bytes(1), mimeType: WAV },
      currentEpoch(),
    );
    expect(chunk).toBeNull();
    expect(mockFiles.size).toBe(0);
  });
});

describe("a chunk belongs to the session it was recorded in", () => {
  test("a recorder still running after a sign-out writes nothing", () => {
    const spool = createDeviceSpool();
    const epoch = currentEpoch();
    endSession();
    const chunk = spool.keep(
      { meetingId: ONE, index: 0, offsetMs: 0, durationMs: 20_000 },
      { kind: "bytes", bytes: bytes(1), mimeType: WAV },
      epoch,
    );
    expect(chunk).toBeNull();
    expect(mockFiles.size).toBe(0);
  });

  test("a write that a sign-out overtook is taken back", () => {
    const spool = createDeviceSpool();
    const epoch = currentEpoch();
    // The sign-out lands while the bytes are going down.
    mockWriteHook = () => {
      endSession();
    };
    const chunk = spool.keep(
      { meetingId: ONE, index: 0, offsetMs: 0, durationMs: 20_000 },
      { kind: "bytes", bytes: bytes(1), mimeType: WAV },
      epoch,
    );
    expect(chunk).toBeNull();
    expect([...mockFiles.keys()].filter((uri) => uri.includes("meeting-audio"))).toEqual([]);
  });
});

describe("how a chunk leaves", () => {
  test("confirmed, it is deleted, and an emptied meeting folder with it", () => {
    const spool = createDeviceSpool();
    const chunk = spool.keep(
      { meetingId: ONE, index: 0, offsetMs: 0, durationMs: 20_000 },
      { kind: "bytes", bytes: bytes(1), mimeType: WAV },
      currentEpoch(),
    );
    spool.confirm(chunk!);
    expect(spool.list()).toEqual([]);
    expect(mockDirs.has(`file:///documents/meeting-audio/${ONE}`)).toBe(false);
  });

  test("a failed targeted delete cannot be mistaken for an empty directory", () => {
    const spool = createDeviceSpool();
    spool.keep({ meetingId: ONE, index: 0, offsetMs: 0, durationMs: 1 },
      { kind: "bytes", bytes: bytes(1), mimeType: WAV }, currentEpoch());
    mockRefuseDelete = true;
    expect(() => spool.forgetMeeting(ONE)).toThrow();
    expect(spool.list()).toHaveLength(1);
  });

  test("a discarded meeting takes its audio and nobody else's", () => {
    const spool = createDeviceSpool();
    const epoch = currentEpoch();
    for (const meetingId of [ONE, TWO]) {
      spool.keep(
        { meetingId, index: 0, offsetMs: 0, durationMs: 20_000 },
        { kind: "bytes", bytes: bytes(1), mimeType: WAV },
        epoch,
      );
    }
    spool.forgetMeeting(ONE);
    expect(spool.list().map((chunk) => chunk.meetingId)).toEqual([TWO]);
  });

  test("sign-out takes everything, and counts what is left rather than trusting it", () => {
    const spool = createDeviceSpool();
    const epoch = currentEpoch();
    for (let index = 0; index < 5; index += 1) {
      spool.keep(
        { meetingId: ONE, index, offsetMs: index * 20_000, durationMs: 20_000 },
        { kind: "bytes", bytes: bytes(index), mimeType: WAV },
        epoch,
      );
    }
    expect(spool.forgetAll("test-account")).toEqual({ left: 0 });
    expect(spool.list()).toEqual([]);
    expect([...mockFiles.keys()].filter((uri) => uri.includes("meeting-audio"))).toEqual([]);
  });

  test("file waiting edits by account", () => {
    const spool = createDeviceSpool();
    const keep = (meetingId: string, index: number, account: string) =>
      spool.keep({ meetingId, index, offsetMs: 0, durationMs: 20_000, account }, { kind: "bytes", bytes: bytes(1), mimeType: WAV }, currentEpoch());
    keep(ONE, 0, "ana");
    keep(TWO, 0, "bo");
    spool.moveAccount("ana", "older");
    const owners = () => spool.list().map((chunk) => [chunk.meetingId, chunk.index, chunk.account]);
    expect(owners()).toEqual([[ONE, 0, "older"], [TWO, 0, "bo"]]);
    // A recording still running when the accounts joined.
    accountJoined("ana", "older");
    keep(ONE, 1, "ana");
    const three = `mtg_${"c".repeat(20)}`;
    keep(three, 0, "ana");
    expect(owners()).toEqual([[ONE, 0, "older"], [ONE, 1, "older"], [TWO, 0, "bo"], [three, 0, "older"]]);
    expect([...mockFiles.keys()].filter((uri) => uri.endsWith("/ana.account"))).toEqual([]);
  });

  test("a wipe that did not land says so", () => {
    const spool = createDeviceSpool();
    spool.keep(
      { meetingId: ONE, index: 0, offsetMs: 0, durationMs: 20_000 },
      { kind: "bytes", bytes: bytes(1), mimeType: WAV },
      currentEpoch(),
    );
    mockRefuseDelete = true;
    expect(spool.forgetAll("test-account").left).toBeGreaterThan(0);
  });
});

test.each([true, false])("recover only the unwritten iPhone tail, cursor advanced = %s", async advanced => {
  setCurrentAccount("phone");
  try {
    const spool = createDeviceSpool();
    const format = { sampleRate: 16000, channels: 1, bitDepth: 16, dataOffset: 44 };
    const source = "file:///cache/ExpoAudio/recording-test.wav";
    const audio = new Uint8Array(112000);
    audio.fill(9, 96000);
    mockFiles.set(source, wavFile(audio, format));
    const place = { meetingId: ONE, index: 0, offsetMs: 0, durationMs: 3000, localOnly: true, account: "phone" };
    const link = spool.protectWav(source, place, currentEpoch())!;
    await spool.restore(undefined);
    expect(spool.list()).toHaveLength(0);
    const first = spool.keep(place, { kind: "bytes", bytes: wavFile(audio.slice(0, 96000), format), mimeType: WAV }, currentEpoch())!;
    if (advanced) {
      link.advance(1, 3000, 96044);
      spool.confirm(first);
    }
    mockFiles.delete(source);
    const restored = createDeviceSpool();
    setCurrentAccount("other");
    await restored.restore(undefined);
    expect(restored.list().some(row => row.index === 1)).toBe(false);
    setCurrentAccount("phone");
    await restored.restore(undefined);
    await restored.restore(undefined);
    expect(restored.list()).toHaveLength(advanced ? 1 : 2);
    const tail = restored.list().find(row => row.index === 1)!;
    expect(tail).toMatchObject({ offsetMs: 3000, durationMs: 500, localOnly: true, account: "phone" });
    expect(mockFiles.get(tail.key)).toEqual(wavFile(audio.slice(96000), format));
    expect([...mockFiles.keys()].some(key => key.endsWith(".active"))).toBe(false);
  } finally { setCurrentAccount(null); }
});

jest.mock("react-native", () => ({ Platform: { OS: "ios" } }));
jest.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "sha256" },
  digestStringAsync: async () => "a".repeat(64),
  randomUUID: () => "00000000-0000-4000-8000-000000000001",
}));
jest.mock("@context/recordings/expo/apple", () => ({
  linkWav: jest.requireMock<typeof import("../features/meetings/capture/appleSpeech")>(
    "../features/meetings/capture/appleSpeech").linkWav,
  speechHost: () => ({ authorizeSpeech: async () => true, recognizeMeeting: async () => "spoken" }),
}));
jest.mock("expo-audio", () => ({
  RecordingPresets: { HIGH_QUALITY: {} },
  getRecordingPermissionsAsync: async () => ({ granted: true }),
  setAudioModeAsync: async () => {},
  AudioModule: { AudioRecorder: class AudioRecorder {
    static sequence = 0;
    uri = jest.requireMock<{ Platform: { OS: string } }>("react-native").Platform.OS === "android"
      ? "file:///cache/Audio/recording-" + String(++AudioRecorder.sequence).padStart(36, "0") + ".m4a"
      : "file:///cache/ExpoAudio/recording-test-" + (++AudioRecorder.sequence) + ".wav";
    addListener() { return { remove() {} }; }
    async prepareToRecordAsync() {
      mockFiles.set(this.uri, jest.requireActual<typeof import("@context/recordings/wav")>("@context/recordings/wav").wavFile(new Uint8Array(112000),
        { sampleRate: 16000, channels: 1, bitDepth: 16, dataOffset: 44 }));
    }
    record() {}
    async stop() {}
    release() {}
  } },
}));

// Node does not apply Metro's .native.ts resolution.
jest.mock("@context/sdk/recordingPlatform", () => jest.requireActual("@context/sdk/recordingPlatform.native"));
jest.mock("../features/meetings/capture/spoolDevice", () => jest.requireActual("../features/meetings/capture/spoolDevice.ts"));

test("the Expo SDK persists text from the final half second with no app journal", async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createRecordings } = require("@context/sdk/recordings") as typeof import("@context/sdk/recordings");
  const scope = { ownerId: "owner", workspaceId: "space", isCurrent: () => true };
  const first = await createRecordings(scope);
  const session = await first.start({ sources: ["microphone"], locale: "en", transcription: { mode: "local-only" } });
  const complete = new Promise<void>(resolve => session.subscribe(event => {
    if (event.type === "state" && event.recording.transcription === "complete") resolve();
  }));
  expect((await session.stop()).durationMs).toEqual(3500);
  await complete;
  const reopened = await createRecordings(scope);
  expect((await reopened.transcript(session.id)).map(s => [s.text, s.endMs])).toEqual([["spoken", 3000], ["spoken", 3500]]);
  expect(await reopened.recover()).toEqual([]);
  expect([...mockFiles.keys()].some(key => key.endsWith(".localwav") || key.endsWith(".active"))).toBe(false);
});

test("the production iPhone adapter saves each device slice to the note before retiring its audio", async () => {
  setCurrentAccount("phone");
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { sdkRecorder } = require("../features/meetings/capture/sdkRecorder") as typeof import("../features/meetings/capture/sdkRecorder");
    const recorder = await sdkRecorder("work");
    const writes: string[] = [];
    recorder.onSegment(row => writes.push(row.id));
    await recorder.start({ sessionId: ONE, systemAudio: false, persistTranscript: async () => {
      expect([...mockFiles.keys()].some(key => key.endsWith(".localwav"))).toBe(true);
      writes.push("saved");
    } });
    await recorder.stop();
    await recorder.drain?.();
    expect(writes).toEqual([ONE + "-0-s000", "saved", ONE + "-1-s000", "saved"]);
    expect([...mockFiles.keys()].some(key => key.endsWith(".localwav"))).toBe(false);
  } finally { setCurrentAccount(null); }
});

test("a failed final seal keeps its protected WAV visible until it can be restored", async () => {
  setCurrentAccount("phone");
  try {
    const spool = createDeviceSpool();
    const source = "file:///cache/ExpoAudio/last.wav";
    const format = { sampleRate: 16000, channels: 1, bitDepth: 16, dataOffset: 44 };
    mockFiles.set(source, wavFile(new Uint8Array(64000), format));
    const link = spool.protectWav(source,
      { meetingId: ONE, account: "phone", index: 0, offsetMs: 0, durationMs: 0, localOnly: true }, currentEpoch())!;
    expect(spool.interruptedWavs()).toEqual([]);
    link.interrupted?.();
    expect(spool.interruptedWavs()).toEqual([ONE]);
    setCurrentAccount("other");
    expect(spool.interruptedWavs()).toEqual([]);
    setCurrentAccount("phone");
    await spool.restore(undefined);
    expect(spool.interruptedWavs()).toEqual([]);
    expect(spool.list()).toMatchObject([{ meetingId: ONE, durationMs: 2000, localOnly: true }]);
  } finally { setCurrentAccount(null); }
});

test("Android reopens the input after a failed rotation and still seals the following clip", async () => {
  const { Platform } = jest.requireMock<{ Platform: { OS: string } }>("react-native");
  const { createRecordings } = jest.requireActual<typeof import("@context/sdk/recordings")>("@context/sdk/recordings");
  const spool = createDeviceSpool();
  const keep = jest.spyOn(spool, "keep").mockReturnValueOnce(null);
  setCurrentAccount("phone");
  Platform.OS = "android";
  jest.useFakeTimers();
  try {
    const service = await createRecordings({
      ownerId: "phone", workspaceId: "work", isCurrent: () => true,
      attachment: {
        spool, epoch: currentEpoch(), id: () => ONE, claim: () => true, release() {},
        commit: async ({ chunkId }) => ({ chunkId, revision: chunkId }),
      },
    });
    const session = await service.start({ sources: ["microphone"], locale: "en", transcription: { mode: "local-only" } });
    await jest.advanceTimersByTimeAsync(8100);
    expect(keep.mock.calls.map(([place]) => place.index)).toEqual([0, 0, 1]);
    expect(keep.mock.calls[2]?.[0].offsetMs).toBe(4000);
    await session.pause();
    await session.resume();
    await jest.advanceTimersByTimeAsync(1000);
    await session.stop();
    expect(keep.mock.calls[3]?.[0].index).toBe(2);
    expect(keep.mock.calls[4]?.[0].index).toBe(3);
  } finally {
    jest.useRealTimers();
    Platform.OS = "ios";
    setCurrentAccount(null);
  }
});

describe("Android capture before the final move", () => {
  const uri = "file:///cache/Audio/recording-" + "a".repeat(36) + ".m4a";
  const position = { account: "ana", meetingId: ONE, index: 2, offsetMs: 8000, durationMs: 4000 };
  const open = (account = "ana") => createExpoSpool({
    currentAccount: () => account, currentTypingEpoch: () => 1, homeOf: id => id,
    root: "meeting-audio", isMeetingId: id => id === ONE, linkWav: () => false,
  });

  test("two refused moves survive End and restart, only for the owning account", async () => {
    const spool = open();
    const marker = spool.protectAndroid(uri, position, 1);
    mockFiles.set(uri, bytes(1, 2, 3));
    await spool.restore();
    expect(spool.list()).toEqual([]);
    mockRefuseWrite = true;
    for (let n = 0; n < 2; ++n) {
      expect(spool.keep(position, { kind: "file", uri, mimeType: "audio/mp4" }, 1)).toBeNull();
    }
    // A crash during the copy on Android 24/25 leaves a truncated target.
    mockFiles.set("file:///documents/meeting-audio/" + ONE + "/2_8000_4000.m4a", bytes(1));
    marker.interrupted();
    expect(spool.list()).toEqual([]);
    expect(spool.interruptedWavs()).toEqual([ONE]);
    mockRefuseWrite = false;
    await open("other").restore();
    expect(mockFiles.has(uri)).toBe(true);
    const next = open();
    await next.restore();
    await next.restore();
    expect(next.interruptedWavs()).toEqual([]);
    expect(next.list()).toEqual([expect.objectContaining({ index: 2, offsetMs: 8000, account: "ana" })]);
    expect(await next.read(next.list()[0]!)).toBe("AQID");
  });

  test("refuses unexpected paths and removes the original on consent withdrawal", () => {
    const spool = open();
    expect(() => spool.protectAndroid(uri.replace("Audio", "Elsewhere"), position, 1)).toThrow();
    expect(() => spool.protectAndroid(uri, position, 0)).toThrow();
    spool.protectAndroid(uri, position, 1).interrupted();
    mockFiles.set(uri, bytes(1, 2));
    expect(spool.forgetAll("ana", true)).toEqual({ left: 0 });
    expect(mockFiles.has(uri)).toBe(false);
    expect(spool.interruptedWavs()).toEqual([]);
  });
});
