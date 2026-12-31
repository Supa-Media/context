/**
 * @jest-environment jsdom
 */

import { setCurrentAccount } from "../../features/offline/account";
import { CLOUD_TRANSCRIPTION_CONSENT_VERSION } from "@context/shared";
import { memorySpool, setAudioSpool } from "../../features/recordings/spool";
import { jest } from "@jest/globals";
import type { MeetingRecorder, RecorderError } from "../../features/meetings/capture";
import { recordings } from "../../features/meetings/recordings";
import { fakeTranscriber, setTranscriber, setTranscriptionConsent, type FakeTranscriber } from "../../features/recordings/transcriber";
import { setCallAudioStorage } from "../../features/recordings/callAudioMemory";

/**
 * The browser build records the microphone, and reports honestly when it
 * cannot.
 *
 * ## What changed, and what did not
 *
 * The web build used to be a notepad on purpose. It is now a recorder on the
 * same terms as the phone — same `SEGMENT_MS`, same chunk ids, same
 * `ChunkTranscriber` — because a browser *can* hear the microphone, which is
 * the room and your own side of a call, and that is what a web meeting recorder
 * has always been. What has not changed is the part `notesOnly.ts` is about: a
 * browser tab cannot hear **system** audio, so the far side of a call on
 * headphones is still not in the recording, and no assertion in this file or
 * copy anywhere in the app may imply otherwise.
 *
 * ## Why the fakes are the browser rather than the module
 *
 * There is nothing to `jest.mock` here: the browser recorder imports no module that
 * needs stubbing, it reads two globals. So the globals are what this file
 * installs, which also means the capability probe is exercised for real — a
 * missing `MediaRecorder` is a genuinely missing global, not a mock returning
 * `undefined`.
 *
 * One trap the next person will hit: asserting stream identity with `toBe`
 * **crashes jest** rather than failing it. A `FakeTrack` is an `EventTarget`,
 * the matcher deep-copies both sides to print a diff, and the copy overflows
 * the stack — so a real regression would have aborted the worker with a V8
 * trace instead of naming the test. `FakeStream.label` is why the assertions
 * compare a word.
 *
 * ## Why the shared state lives on one object
 *
 * Every file in this folder installs the same fake browser and reaches into
 * the same mutable globals (`denyMicrophone`, `instances`, `contexts`, …) that
 * the original single file declared as module-level `let`s. A module cannot
 * reassign a binding it only imports, so the split moves each of those into
 * `webState`, one object every file imports and mutates through — the values
 * and the assignments are otherwise identical to the original file's.
 */

/* -------------------------------------------------------------------------- */
/*                        the browser, as a fake                              */
/* -------------------------------------------------------------------------- */

/**
 * A `Blob` that can hand its bytes back.
 *
 * jsdom's is a partial implementation — `slice`, `size`, `type`, and nothing
 * that yields bytes — so `Blob.prototype.arrayBuffer` is missing in this
 * environment and present in every browser that can record. Faking it is the
 * same category as faking `MediaRecorder` below: it is the browser, not the
 * module under test. The capability probe is exercised for real either way,
 * because "a browser whose recordings cannot be read" is one of the cases
 * asserted below.
 */
export class FakeBlob {
  readonly bytes: Uint8Array;
  readonly type: string;

  constructor(parts: unknown[] = [], options: { type?: string } = {}) {
    // A `Blob` constructor really can fail — assembling a long chunk on a tab
    // under memory pressure is the ordinary way — and it is the one reachable
    // throw left inside `closeChunk`, which is what makes the `finally`s around
    // `releaseStream` guards rather than decoration.
    if (webState.blobConstructionFails) throw new Error("Out of memory.");
    const pieces: Uint8Array[] = [];
    for (const part of parts) {
      // `TextEncoder` is not in jest's jsdom environment, and the parts here
      // are ASCII, so char codes are the honest encoding rather than a shortcut.
      if (typeof part === "string") {
        pieces.push(Uint8Array.from(part, (character) => character.charCodeAt(0)));
      } else if (part instanceof FakeBlob) {
        pieces.push(part.bytes);
      }
    }
    const merged = new Uint8Array(pieces.reduce((total, piece) => total + piece.length, 0));
    let at = 0;
    for (const piece of pieces) {
      merged.set(piece, at);
      at += piece.length;
    }
    this.bytes = merged;
    this.type = options.type ?? "";
  }

  get size(): number {
    return this.bytes.length;
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    return this.bytes.slice().buffer;
  }
}

export const realBlob = globalThis.Blob;

export class FakeTrack extends EventTarget {
  onended?: () => void;
  stopped = false;
  /*
    A share is a video track with an audio track beside it — never audio alone,
    which is what `DISPLAY_CONSTRAINTS` is about — so the fake browser has to be
    able to tell them apart. The microphone's tracks default to audio, which is
    every `new FakeTrack()` that predates sharing.
  */
  constructor(readonly kind: "audio" | "video" = "audio") {
    super();
  }
  stop(): void {
    this.stopped = true;
  }
  /** `ended` once stopped or ended, or from birth for a dead tap (see "dead"). */
  bornEnded = false;
  get readyState(): "live" | "ended" {
    return this.stopped || this.bornEnded ? "ended" : "live";
  }
  /** What the browser does when the person presses "Stop sharing". */
  end(): void {
    this.stopped = true;
    this.dispatchEvent(new Event("ended"));
    this.onended?.();
  }
}

export class FakeStream {
  /**
   * Which of the three streams this is: `microphone`, `share` or `mix`.
   *
   * Identity is what the assertions are really about — was `MediaRecorder`
   * handed the mixed destination or one of its inputs — and asserting it with
   * `toBe` cost a crash rather than a failure: a `FakeTrack` is an
   * `EventTarget`, jest deep-copies both sides to print a diff, and the copy
   * overflows the stack. So identity is asserted through a printable name.
   */
  constructor(
    readonly tracks: FakeTrack[],
    readonly label: "microphone" | "share" | "mix" = "microphone",
  ) {}
  getAudioTracks(): FakeTrack[] {
    return this.tracks.filter((track) => track.kind === "audio");
  }
  getTracks(): FakeTrack[] {
    return this.tracks;
  }
}

export interface FakeRecorderInstance {
  /** What it was told to record, which is the whole of the mixing assertion. */
  source: unknown;
  mimeType: string;
  state: "inactive" | "recording";
  started: number;
  ondataavailable: ((event: { data: Blob }) => void) | null;
  onstop: (() => void) | null;
  start(): void;
  stop(): void;
}

/** The share picker's four possible answers. See `installGetUserMedia`. */
export type PickerAnswer =
  /** Cancelled, dismissed, refused, or a browser that shares no audio at all. */
  | "cancelled"
  /** Resolved, video only — the "share audio" box left unticked. */
  | "silent"
  /** Resolved with audio: what the feature is for. */
  | "audio"
  /**
   * Resolved with an audio track that was born `ended` and never delivers a
   * sample — Chromium's answer on a Mac where the browser has no "Screen &
   * System Audio Recording" permission. No error, no event.
   */
  | "dead";

/**
 * Every mutable global the fake browser reads and writes, gathered on one
 * object so every file in this folder can share and reassign it — see "Why
 * the shared state lives on one object" above.
 */
export const webState = {
  supportedTypes: [] as string[],
  /** Make `MediaRecorder.stop()` throw, the way a torn-down stream does. */
  refuseStop: false,
  /** Make assembling a chunk's `Blob` throw, the way a tab out of memory does. */
  blobConstructionFails: false,
  instances: [] as FakeRecorderInstance[],
  tracks: [] as FakeTrack[],
  denyMicrophone: false,
  pickerAnswer: "audio" as PickerAnswer,
  displayTracks: [] as FakeTrack[],
  /** What the picker was last asked for, so a test can read the hints. */
  displayOptions: null as Record<string, unknown> | null,
  /** Which prompts were opened, in order. See "the picker goes first". */
  prompts: [] as string[],
  contexts: [] as FakeAudioContext[],
  /** What one sample of the fake room reads, as a linear amplitude. */
  analyserAmplitude: 0,
  /** The shared call's own amplitude; `null` reads the room's. */
  callAmplitude: null as number | null,
  /** An `AudioContext` that starts suspended, the way autoplay policy hands one back. */
  contextStartsSuspended: false,
  /** ...and one that will not come out of it, which is a silent recording. */
  contextRefusesToResume: false,
};

export function installMediaRecorder(): void {
  class FakeMediaRecorder implements FakeRecorderInstance {
    source: unknown;
    mimeType: string;
    state: "inactive" | "recording" = "inactive";
    started = 0;
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;

    constructor(stream: unknown, options?: { mimeType?: string }) {
      this.source = stream;
      this.mimeType = options?.mimeType ?? "audio/webm";
      webState.instances.push(this);
    }

    static isTypeSupported(type: string): boolean {
      return webState.supportedTypes.includes(type);
    }

    start(): void {
      this.state = "recording";
      this.started += 1;
    }

    stop(): void {
      if (webState.refuseStop) throw new Error("The recorder would not stop.");
      this.state = "inactive";
      this.ondataavailable?.({ data: new Blob(["audio-bytes"], { type: this.mimeType }) });
      this.onstop?.();
    }
  }
  (globalThis as Record<string, unknown>).MediaRecorder = FakeMediaRecorder;
}

/* ------------------------ the share picker, as a fake ---------------------- */

export function installGetUserMedia(withPicker = false, pickerSharesAudio = true): void {
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: async () => {
        webState.prompts.push("microphone");
        if (webState.denyMicrophone) throw new Error("Permission denied");
        webState.tracks = [new FakeTrack()];
        return new FakeStream(webState.tracks);
      },
      /*
        Absent by default, because it is absent in jsdom and in every browser
        that cannot share — and its absence is one half of the capability probe,
        so the probe has to be exercised against a genuinely missing global
        rather than a stub answering `undefined`.
      */
      ...(withPicker
        ? {
            /*
              How the probe tells a Chromium picker, which can share audio, from
              Firefox's and Safari's, which cannot. See `capabilities.ts`.
            */
            getSupportedConstraints: () => ({
              suppressLocalAudioPlayback: pickerSharesAudio,
            }),
            getDisplayMedia: async (options: Record<string, unknown>) => {
              webState.prompts.push("picker");
              webState.displayOptions = options;
              if (webState.pickerAnswer === "cancelled") throw new Error("Permission denied");
              webState.displayTracks =
                webState.pickerAnswer === "silent"
                  ? [new FakeTrack("video")]
                  : [new FakeTrack("video"), new FakeTrack("audio")];
              if (webState.pickerAnswer === "dead") {
                for (const track of webState.displayTracks) {
                  if (track.kind === "audio") track.bornEnded = true;
                }
              }
              return new FakeStream(webState.displayTracks, "share");
            },
          }
        : {}),
    },
  });
}

/* -------------------------- Web Audio, as a fake -------------------------- */

export class FakeAudioNode {
  readonly connected: unknown[] = [];
  /** The stream a source node reads, so an analyser knows what it measures. */
  source: unknown = null;
  connect(target: unknown): unknown {
    this.connected.push(target);
    if (target instanceof FakeAnalyser) target.measures = this.source;
    return target;
  }
}

export class FakeAnalyser extends FakeAudioNode {
  fftSize = 32;
  measures: unknown = null;
  getFloatTimeDomainData(samples: Float32Array): void {
    // The shared call can be louder or quieter than the room, apart.
    const call = this.measures instanceof FakeStream && this.measures.label === "share";
    samples.fill(call && webState.callAmplitude !== null ? webState.callAmplitude : webState.analyserAmplitude);
  }
}

export class FakeStreamDestination extends FakeAudioNode {
  /*
    Audio and nothing else, which is what a real
    `MediaStreamAudioDestinationNode` produces — and the whole of why the
    picture a share hands over cannot reach a recording.
  */
  readonly stream = new FakeStream([new FakeTrack()], "mix");
}

/** What `MediaRecorder` was handed, as a word a failure can print. */
export function recordedStream(): string {
  const source = webState.instances[0]?.source;
  return source instanceof FakeStream ? source.label : String(source);
}

export class FakeAudioContext {
  state: "suspended" | "running" | "closed" = webState.contextStartsSuspended
    ? "suspended"
    : "running";
  readonly sourced: unknown[] = [];
  analyser: FakeAnalyser | null = null;
  destination: FakeStreamDestination | null = null;

  constructor() {
    webState.contexts.push(this);
  }

  async resume(): Promise<void> {
    if (webState.contextRefusesToResume) return;
    this.state = "running";
  }

  async close(): Promise<void> {
    this.state = "closed";
  }

  createMediaStreamSource(stream: unknown): FakeAudioNode {
    this.sourced.push(stream);
    const node = new FakeAudioNode();
    node.source = stream;
    return node;
  }

  readonly analysers: FakeAnalyser[] = [];

  createAnalyser(): FakeAnalyser {
    const made = new FakeAnalyser();
    this.analysers.push(made);
    this.analyser ??= made;
    return made;
  }

  createMediaStreamDestination(): FakeStreamDestination {
    this.destination = new FakeStreamDestination();
    return this.destination;
  }
}

export function installAudioContext(): void {
  (globalThis as Record<string, unknown>).AudioContext = FakeAudioContext;
}

export function removeAudioContext(): void {
  delete (globalThis as Record<string, unknown>).AudioContext;
}

/** A browser that can be asked for the whole call: both halves of the probe. */
export function installSharing(answer: PickerAnswer = "audio"): void {
  webState.pickerAnswer = answer;
  installGetUserMedia(true);
  installAudioContext();
}

export function removeMediaRecorder(): void {
  delete (globalThis as Record<string, unknown>).MediaRecorder;
}

export function removeGetUserMedia(): void {
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: undefined });
}

export const SESSION_START = Date.parse("2026-09-05T18:00:00.000Z");

/** Shaped like a real meeting id: the recorder refuses any other. */
export const TEST_MEETING_ID = `mtg_${"a".repeat(20)}`;
export const OTHER_MEETING_ID = `mtg_${"b".repeat(20)}`;

export interface Harness {
  recorder: MeetingRecorder;
  transcriber: FakeTranscriber;
  errors: RecorderError[];
}

export interface HarnessOptions {
  /** Never answer a `transcribe` — a link that is up but going nowhere. */
  hang?: boolean;
  /** Install nothing at all, so `resolveTranscriber()` answers `null`. */
  noTranscriber?: boolean;
  /**
   * The meeting id `recorder.start()` is given when a test calls it with no
   * arguments. `""` means none is given.
   */
  sessionId?: string;
  /** What the sheet's switch said. The default is the sheet's own default. */
  systemAudio?: boolean;
}

export async function harness(options: HarnessOptions = {}): Promise<Harness> {
  const base = fakeTranscriber();
  const transcriber: FakeTranscriber = {
    ...base,
    async transcribe(input) {
      if (options.hang === true) {
        base.chunks.push(input);
        return new Promise<never>(() => {});
      }
      return base.transcribe(input);
    },
  };
  setTranscriber(options.noTranscriber === true ? null : transcriber);
  setTranscriptionConsent(CLOUD_TRANSCRIPTION_CONSENT_VERSION);
  const recorder = await recordings.recorder("work") as MeetingRecorder;
  const errors: RecorderError[] = [];
  recorder.onError((error) => errors.push(error));
  recorder.onSegment(() => {}); // As the meeting screen does: no listener, no words.
  const sessionId = options.sessionId ?? TEST_MEETING_ID;
  const realStart = recorder.start.bind(recorder);
  const systemAudio = options.systemAudio ?? false;
  recorder.start = (given) =>
    realStart(sessionId === "" ? given : { sessionId, systemAudio, persistTranscript: async () => {}, ...given });
  return { recorder, transcriber, errors };
}

export async function advance(ms: number): Promise<void> {
  await jest.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

/** The crash checkpoints' tap. Silent here. */
class FakeWorkletNode {
  port = { onmessage: null, close() {} };
  disconnect() {}
}

/** The `beforeEach` every file in this folder runs. */
export function resetWebBrowser(): void {
  setAudioSpool(null); // No site storage unless a test supplies it.
  jest.useFakeTimers();
  jest.setSystemTime(SESSION_START);
  webState.supportedTypes = ["audio/webm;codecs=opus", "audio/webm"];
  webState.instances = [];
  webState.tracks = [];
  webState.denyMicrophone = false;
  webState.refuseStop = false;
  webState.blobConstructionFails = false;
  webState.pickerAnswer = "audio";
  webState.displayTracks = [];
  webState.displayOptions = null;
  webState.prompts = [];
  webState.contexts = [];
  webState.analyserAmplitude = 0;
  webState.callAmplitude = null;
  setCallAudioStorage(memoryStore());
  webState.contextStartsSuspended = false;
  webState.contextRefusesToResume = false;
  (globalThis as Record<string, unknown>).Blob = FakeBlob;
  installMediaRecorder();
  installGetUserMedia();
}

/** A signed-in browser that can keep audio and make crash checkpoints. */
export function resetSignedInBrowser(): void {
  resetWebBrowser();
  setAudioSpool(memorySpool());
  setCurrentAccount("alice");
  Object.assign(FakeAudioNode.prototype, { disconnect() {} });
  Object.assign(FakeAudioContext.prototype, { audioWorklet: { addModule: async () => {} } });
  Object.assign(globalThis, { AudioWorkletNode: FakeWorkletNode });
}

export function teardownSignedInBrowser(): void {
  teardownWebBrowser();
  Reflect.deleteProperty(FakeAudioNode.prototype, "disconnect");
  Reflect.deleteProperty(FakeAudioContext.prototype, "audioWorklet");
  Reflect.deleteProperty(globalThis, "AudioWorkletNode");
  setCurrentAccount(null);
}

/** The `afterEach` every file in this folder runs. */
export function teardownWebBrowser(): void {
  setTranscriber(null);
  setTranscriptionConsent(null);
  setAudioSpool(undefined);
  jest.useRealTimers();
  removeMediaRecorder();
  removeGetUserMedia();
  removeAudioContext();
  (globalThis as Record<string, unknown>).Blob = realBlob;
}

/** A fresh browser storage per test, so one test's failed shares are not the next's. */
export function memoryStore(): {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
} {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}
