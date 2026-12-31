import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { IDBFactory } from "fake-indexeddb";
import { CLOUD_TRANSCRIPTION_CONSENT_VERSION } from "@context/shared";
import type { TranscriptSegment } from "../features/meetings/protocol";
import { mockDirectory, mockDisk, mockFile, mockFolders, resetPhone } from "./recordingsLive/phoneFakes";

/**
 * AUDIO AN OLDER VERSION OF THE APP LEFT UNSENT.
 *
 * The names below are written out, never built from the code: they are on people's phones and in their browsers now.
 * If a change makes one of these fail, change the code, not the name. After an update each clip is sent, its words
 * land in the meeting once, and its audio goes, wherever the app is stopped on the way. (The Mac app keeps its audio
 * itself, and a page update does not touch it.)
 */

jest.mock("react-native", () => ({ AppState: { currentState: "active" }, Platform: { OS: "android" } }));
jest.mock("expo-audio", () => ({}));
jest.mock("expo-file-system", () => ({
  File: mockFile, Directory: mockDirectory,
  Paths: { get cache() { return new mockDirectory("file:///cache"); }, get document() { return new mockDirectory("file:///documents"); } },
}));
jest.mock("../features/recordings/appleSpeech", () => ({ linkWav: () => false, speechHost: () => null }));

/* eslint-disable @typescript-eslint/no-require-imports */
const phone = require("../features/recordings/spoolDevice.ts") as typeof import("../features/recordings/spoolDevice");
const web = require("../features/recordings/spoolDevice.web.ts") as typeof import("../features/recordings/spoolDevice.web");
const { setAudioSpool } = require("../features/recordings/spool") as typeof import("../features/recordings/spool");
const { drainSpooledAudio, resetSpoolDrain, restoreSpooledAudio, spooledAudioCounts } =
  require("../features/recordings/spoolDrain") as typeof import("../features/recordings/spoolDrain");
const { setTranscriber, setTranscriptionConsent } = require("../features/recordings/transcriber") as typeof import("../features/recordings/transcriber");
const { setCurrentAccount } = require("../features/offline/account") as typeof import("../features/offline/account");
/* eslint-enable @typescript-eslint/no-require-imports */

const MEETING = `mtg_${"a".repeat(20)}`;
const FOLDER = `file:///documents/meeting-audio/${MEETING}`;
const DATABASE = "context.lc.meetings.pending";
const keyInBrowser = (index: number, offsetMs: number) =>
  `{"account":"alice","meetingId":"${MEETING}","index":${index},"offsetMs":${offsetMs},"durationMs":4000,"mimeType":"audio/webm"}`;

async function inBrowser<T>(factory: IDBFactory, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("chunks");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const result = await new Promise<T>((resolve) => {
    const transaction = db.transaction("chunks", "readwrite");
    const request = work(transaction.objectStore("chunks"));
    transaction.oncomplete = () => resolve(request.result);
  });
  db.close();
  return result;
}

const places = {
  async phone() {
    resetPhone("android");
    mockFolders.add("file:///documents/meeting-audio").add(FOLDER);
    mockDisk.set(`${FOLDER}/alice.account`, new Uint8Array());
    mockDisk.set(`${FOLDER}/0_0_4000.wav`, Uint8Array.of(1));
    mockDisk.set(`${FOLDER}/1_4000_4000.m4a`, Uint8Array.of(2));
    return {
      open: () => setAudioSpool(phone.createDeviceSpool()),
      left: async () => [...mockDisk.keys()],
    };
  },
  async web() {
    const factory = new IDBFactory();
    await inBrowser(factory, (store) => store.put(Uint8Array.of(1), keyInBrowser(0, 0)));
    await inBrowser(factory, (store) => store.put(Uint8Array.of(2), keyInBrowser(1, 4000)));
    return {
      open: () => setAudioSpool(web.createDeviceSpool(factory)),
      left: () => inBrowser(factory, (store) => store.getAllKeys()),
    };
  },
};

type Moment = "before it is sent" | "sent, no answer yet" | "answered, not written down" | "written down, audio still there" | null;
let stopAt: { moment: Moment; index: number };
let sent: string[];
/** The meeting on this device, which outlives the app being stopped. A row with the same id takes its own place. */
let note: Map<string, TranscriptSegment>;
let landed: Set<string>;

const at = (moment: Moment, chunkId: string) => {
  if (stopAt.moment === moment && chunkId.endsWith(`${stopAt.index}`)) throw Error("The app was stopped here");
};

beforeEach(() => {
  sent = [];
  note = new Map();
  landed = new Set();
  setCurrentAccount("alice");
  setTranscriptionConsent(CLOUD_TRANSCRIPTION_CONSENT_VERSION);
  setTranscriber({
    transcribesAt: "cloud",
    async transcribe(clip) {
      at("before it is sent", clip.chunkId);
      sent.push(clip.audioBase64);
      at("sent, no answer yet", clip.chunkId);
      return { refusedSegments: 0, segments: [{
        id: `${clip.chunkId}-0`, startMs: clip.offsetMs, endMs: clip.offsetMs + clip.durationMs,
        channel: "mic", text: clip.audioBase64, speaker: null, confidence: null,
      }] };
    },
  });
});

afterEach(() => {
  setTranscriber(null);
  setTranscriptionConsent(null);
  setAudioSpool(undefined);
  setCurrentAccount(null);
  resetSpoolDrain();
});

/** One run of the app: it opens what is on the device and sends what waits. */
async function run(place: { open(): void }) {
  resetSpoolDrain();
  place.open();
  await restoreSpooledAudio(new Set());
  return drainSpooledAudio({
    owns: () => true,
    mine: () => true,
    saved: (_, chunkId) => landed.has(chunkId),
    async deliver(_, segments, chunkId) {
      at("answered, not written down", chunkId);
      for (const row of segments) note.set(row.id, row);
      landed.add(chunkId);
      at("written down, audio still there", chunkId);
    },
  });
}

describe.each(["phone", "web"] as const)("unsent audio from an older version (%s)", (where) => {
  test.each([0, 1].flatMap((index) => ([
    null, "before it is sent", "sent, no answer yet", "answered, not written down", "written down, audio still there",
  ] as Moment[]).map((moment) => [index, moment] as const)))("clip %i, stopped %s: its words land once and the audio goes", async (index, moment) => {
    const place = await places[where]();
    stopAt = { index, moment };
    await run(place);
    stopAt = { index, moment: null };
    await run(place);
    expect([...note.values()].map(({ startMs, endMs, text }) => [startMs, endMs, text])).toEqual([[0, 4000, "AQ=="], [4000, 8000, "Ag=="]]);
    expect(await place.left()).toEqual([]);
    // Sent twice only when the answer to the first was never written down.
    const again = moment === "sent, no answer yet" || moment === "answered, not written down";
    expect(sent).toHaveLength(again ? 3 : 2);
  });

  test("without a yes it stays on the device, and goes after one", async () => {
    const place = await places[where]();
    stopAt = { index: 0, moment: null };
    setTranscriptionConsent(null);
    await run(place);
    expect(sent).toEqual([]);
    expect(spooledAudioCounts()).toEqual({ [MEETING]: { kept: 2, waiting: 2 } });
    setTranscriptionConsent(CLOUD_TRANSCRIPTION_CONSENT_VERSION);
    await run(place);
    expect(sent).toHaveLength(2);
    expect(await place.left()).toEqual([]);
  });

  test("another account on the same device neither sends it nor sees it", async () => {
    const place = await places[where]();
    stopAt = { index: 0, moment: null };
    setCurrentAccount("bob");
    await run(place);
    expect(sent).toEqual([]);
    expect(spooledAudioCounts()).toEqual({});
    setCurrentAccount("alice");
    await run(place);
    expect(sent).toHaveLength(2);
  });
});
