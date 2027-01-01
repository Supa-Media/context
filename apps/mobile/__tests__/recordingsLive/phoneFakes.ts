/**
 * A phone, as a fake: a disk in a `Map` and a microphone that writes to it as the clock moves.
 *
 * The recorder people use on a phone is `appRecorder` over `@context/recordings/expo`. Nothing of ours is replaced
 * here, only `expo-audio` and `expo-file-system`, so the tests read what the shipped code did to the device.
 * It imports nothing from the app: a test file's `jest.mock` factories run while this module is loading.
 */

export const mockDisk = new Map<string, Uint8Array>();
export const mockFolders = new Set<string>();
export const mockPhone = {
  os: "android" as "android" | "ios",
  granted: true,
  /** Which permission calls were made, in order. */
  asked: [] as string[],
  /** `prepareToRecordAsync` refuses. */
  busy: false,
  /** An iPhone call or Siri: the module pauses every recorder and tells nobody. See `startCall`. */
  inCall: false,
  /** What an Android recorder's meter reads. Silence handed out by the phone is exactly -160. */
  meter: null as number | null,
  /** The paused recorder never starts again, whatever it is told; a new one does. It is the first one made. */
  deaf: false,
  onScreen: true,
  /** How loud the room is at a moment of the recording, out of 32767. `null` is silence. */
  room: null as ((ms: number) => number) | null,
  /** This build is refused background audio, so a meeting records only while on the screen. */
  foregroundOnly: false,
  /** The phone refuses every audio session, so nothing may be opened. */
  noSession: false,
  /** A recorder told to stop answers with an error instead. */
  wontClose: false,
  /** Every audio session asked for, in order. */
  sessions: [] as Record<string, unknown>[],
  /** `null` is a phone with no speech recognition of its own; a function answers for one clip. */
  speech: null as (() => Promise<string>) | null,
  devices: [] as MockMicrophone[],
};

/** 16 kHz, one channel, 16 bits: what the driver asks an iPhone for. */
const BYTES_PER_MS = 32;
const HEADER = 44;

function join(parts: unknown[]): string {
  return parts.map((part) => (typeof part === "string" ? part : (part as { uri: string }).uri)).join("/");
}

/** iOS answers a listing of the cache with the folder's other address, `/private/…`. Both open the same file. */
const PRIVATE = "file:///private/cache/";
const onDisk = (uri: string) => uri.replace(PRIVATE, "file:///cache/");
const asListed = (uri: string) => (mockPhone.os === "ios" ? uri.replace("file:///cache/", PRIVATE) : uri);

function header(): Uint8Array {
  const bytes = new Uint8Array(HEADER);
  const view = new DataView(bytes.buffer);
  const text = (at: number, value: string) => [...value].forEach((c, i) => { bytes[at + i] = c.charCodeAt(0); });
  text(0, "RIFF"); text(8, "WAVE"); text(12, "fmt "); text(36, "data");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16_000, true);
  view.setUint32(28, 32_000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  return bytes;
}

export class MockMicrophone {
  static made = 0;
  readonly uri: string;
  open = false;
  released = false;
  heardMs = 0;
  private since = 0;
  private before = HEADER;
  private believes: "prepared" | "recording" | "paused" = "prepared";
  private readonly listeners = new Set<(status: { hasError: boolean }) => void>();

  constructor(readonly options: Record<string, unknown> = {}) {
    const id = String(++MockMicrophone.made).padStart(36, "0");
    this.uri = mockPhone.os === "android"
      ? `file:///cache/Audio/recording-${id}.m4a` : `file:///cache/ExpoAudio/recording-${id}.wav`;
    mockPhone.devices.push(this);
  }
  get isRecording() { return this.open; }
  addListener(_: string, listener: (status: { hasError: boolean }) => void) {
    this.listeners.add(listener);
    return { remove: () => this.listeners.delete(listener) };
  }
  async prepareToRecordAsync() {
    if (mockPhone.busy || mockPhone.inCall) throw Error("AVAudioSession error 561017449");
    mockDisk.set(this.uri, header());
  }
  /** As `AudioRecorder.swift`: it starts only from prepared or paused, and believes it started even when it did not. */
  record() {
    if (this.believes === "recording") return;
    this.believes = "recording";
    if (mockPhone.inCall || (mockPhone.deaf && this === mockPhone.devices[0])) return;
    this.open = true;
    this.since = Date.now();
  }
  pause() {
    if (this.believes !== "recording") return;
    this.stopHearing();
    this.believes = "paused";
  }
  /** The microphone stops without the module noticing, so it goes on believing it records. */
  stopHearing() {
    this.flush();
    this.before = mockDisk.get(this.uri)!.length;
    this.open = false;
  }
  getStatus() { return mockPhone.meter === null ? {} : { metering: mockPhone.meter }; }
  /** What has been said reaches the file: the disk is behind the clock until somebody looks. */
  flush() {
    if (!this.open) return;
    const size = this.before + (Date.now() - this.since) * BYTES_PER_MS;
    const before = mockDisk.get(this.uri)!;
    if (size === before.length) return;
    this.heardMs = (size - HEADER) / BYTES_PER_MS;
    const grown = new Uint8Array(size);
    grown.set(before);
    if (mockPhone.room) {
      const view = new DataView(grown.buffer);
      for (let at = before.length; at + 1 < size; at += 2) {
        const sample = (at - HEADER) / 2;
        view.setInt16(at, Math.round(mockPhone.room(sample / 16) * Math.sin(sample / 7)), true);
      }
    }
    // A hard link is another name for the same file, so it grows too.
    for (const [name, body] of [...mockDisk]) if (body === before) mockDisk.set(name, grown);
  }
  async stop() {
    this.flush();
    this.open = false;
    if (mockPhone.wontClose) throw Error("The recorder would not stop.");
  }
  release() { this.released = true; }
  /**
   * The recorder fails while it is running, which is the only loss `expo-audio` reports.
   */
  fails() {
    this.flush();
    this.open = false;
    for (const listener of [...this.listeners]) listener({ hasError: true });
  }
}

export const openMicrophones = () => mockPhone.devices.filter((device) => device.open).length;

export const mockFile = class MockFile {
  uri: string;
  constructor(...parts: unknown[]) { this.uri = join(parts); }
  private seen() {
    mockPhone.devices.find((device) => device.uri === onDisk(this.uri))?.flush();
    return mockDisk.get(onDisk(this.uri));
  }
  private must() {
    const body = this.seen();
    if (!body) throw Error("No such file.");
    return body;
  }
  get name() { return this.uri.slice(this.uri.lastIndexOf("/") + 1); }
  get exists() { return mockDisk.has(onDisk(this.uri)); }
  get size() { return this.seen()?.length ?? 0; }
  create() { mockDisk.set(this.uri, new Uint8Array()); }
  textSync() { return Buffer.from(this.must()).toString(); }
  write(body: Uint8Array | string) { mockDisk.set(this.uri, typeof body === "string" ? Buffer.from(body) : body); }
  move(to: { uri: string }) {
    const body = this.must();
    mockDisk.delete(this.uri);
    mockDisk.set(to.uri, body);
    this.uri = to.uri;
  }
  delete() { if (!mockDisk.delete(onDisk(this.uri))) throw Error("No such file."); }
  async base64() { return Buffer.from(this.must()).toString("base64"); }
  open() {
    const body = this.must();
    return {
      offset: 0,
      readBytes(length: number) { return body.slice(this.offset, this.offset + length); },
      close() {},
    };
  }
};

export const mockDirectory = class MockDirectory {
  readonly uri: string;
  constructor(...parts: unknown[]) { this.uri = join(parts); }
  get name() { return this.uri.slice(this.uri.lastIndexOf("/") + 1); }
  get exists() { return mockFolders.has(this.uri); }
  create() {
    for (let at = this.uri; at.startsWith("file:///documents/"); at = at.slice(0, at.lastIndexOf("/"))) mockFolders.add(at);
  }
  list() {
    const inside = (uri: string) => uri.startsWith(`${this.uri}/`) && !uri.slice(this.uri.length + 1).includes("/");
    return [...[...mockFolders].filter(inside).map((uri) => new mockDirectory(uri)),
      ...[...mockDisk.keys()].filter(inside).map((uri) => new mockFile(asListed(uri)))];
  }
  delete() {
    for (const folder of [...mockFolders]) if (`${folder}/`.startsWith(`${this.uri}/`)) mockFolders.delete(folder);
    for (const file of [...mockDisk.keys()]) if (file.startsWith(`${this.uri}/`)) mockDisk.delete(file);
  }
};

export const mockAudioModule = {
  RecordingPresets: { HIGH_QUALITY: {} },
  AudioModule: { AudioRecorder: MockMicrophone },
  setAudioModeAsync: async (mode: Record<string, unknown>) => {
    mockPhone.sessions.push(mode);
    if (mockPhone.noSession) throw Error("No audio session");
    if (mockPhone.foregroundOnly && mode.allowsBackgroundRecording) throw Error("No background audio");
  },
  getRecordingPermissionsAsync: async () => {
    mockPhone.asked.push("read");
    return { granted: mockPhone.granted };
  },
  requestRecordingPermissionsAsync: async () => {
    mockPhone.asked.push("request");
    return { granted: mockPhone.granted };
  },
};

export const mockSpeechHost = () => mockPhone.speech && {
  authorizeSpeech: async () => true,
  recognizeMeeting: () => mockPhone.speech!(),
};

export const mockLinkWav = (source: string, destination: string) => {
  // A hard link: both names are one growing file.
  mockPhone.devices.find((device) => device.uri === source)?.flush();
  const body = mockDisk.get(source);
  if (!body) return false;
  mockDisk.set(destination, body);
  return true;
};

export function resetPhone(os: "android" | "ios") {
  mockDisk.clear();
  mockFolders.clear();
  Object.assign(mockPhone, { os, granted: true, asked: [], busy: false, inCall: false, meter: null, deaf: false, onScreen: true, room: null, foregroundOnly: false, noSession: false, wontClose: false, sessions: [], speech: null, devices: [] });
}

/** `AudioModule.swift`, `handleInterruptionBegan`. */
export function startCall() {
  mockPhone.inCall = true;
  for (const device of mockPhone.devices) if (device.open) device.pause();
}

/** `handleInterruptionEnded`: iOS says whether audio may resume, and only then does the module try. */
export function endCall(mayResume: boolean) {
  mockPhone.inCall = false;
  if (mayResume) for (const device of mockPhone.devices) if (!device.open && !device.released) device.record();
}
