/**
 * @jest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { AppRecorder } from "@context/sdk/recordings";
import { CLOUD_TRANSCRIPTION_CONSENT_VERSION } from "@context/shared";

/**
 * WHAT CONTEXT OFFERS AN APP THAT RECORDS (`recordingsFor`).
 *
 * An app reaches its own recordings and nothing else: another's id answers as if there were no such recording. It is
 * never handed audio. `recordingsUpgrade.test.ts` sends audio an older version left through this same offer.
 */

jest.mock("convex/react", () => ({ useConvex: () => undefined, useQuery: () => undefined }));

let mockMade: { readonly state: string; visitorAudio?: unknown; start: jest.Mock };
jest.mock("../features/recordings/appRecorder", () => ({ appRecorder: async () => mockMade }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { recordingsFor } = require("../features/recordings/recordingsFor") as typeof import("../features/recordings/recordingsFor");
const { memorySpool, setAudioSpool } = require("../features/recordings/spool") as typeof import("../features/recordings/spool");
const { setTranscriber, setTranscriptionConsent } = require("../features/recordings/transcriber") as typeof import("../features/recordings/transcriber");
const { publishPreview } = require("../features/recordings/preview") as typeof import("../features/recordings/preview");
const { publishRecorderLevel, publishRecorderSplit } = require("../features/recordings/level") as typeof import("../features/recordings/level");
const { microphoneInUse } = require("../features/recordings/microphoneInUse") as typeof import("../features/recordings/microphoneInUse");
const { setCurrentAccount } = require("../features/offline/account") as typeof import("../features/offline/account");
/* eslint-enable @typescript-eslint/no-require-imports */

const MINE = `mtg_${"a".repeat(20)}`;
const THEIRS = `rec_${"b".repeat(32)}`;
const CONFIRMED = "the person confirmed the discard";
const CLOUD = { audio: true, systemAudio: false, systemAudioNeedsPicker: false, transcribesAt: "cloud", unavailableReason: null } as const;

const meetings = recordingsFor("meetings");
let spool: ReturnType<typeof memorySpool>;
let sent: string[];

const clip = (into: ReturnType<typeof memorySpool>, meetingId: string, index = 0) =>
  into.keep({ meetingId, index, offsetMs: index * 1000, durationMs: 1000 }, { kind: "bytes", bytes: Uint8Array.of(1), mimeType: "audio/webm" }, 0);
const kept = (from: ReturnType<typeof memorySpool>) => from.list().map((row) => row.meetingId);

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setCurrentAccount("alice");
  setAudioSpool((spool = memorySpool()));
  setTranscriptionConsent(CLOUD_TRANSCRIPTION_CONSENT_VERSION);
  sent = [];
  setTranscriber({
    transcribesAt: "cloud",
    async transcribe(row) {
      sent.push(row.chunkId);
      return { refusedSegments: 0, segments: [{ id: `${row.chunkId}-0`, startMs: 0, endMs: 1, channel: "mic", text: "hi", speaker: null, confidence: null }] };
    },
  });
  let state = "idle";
  // As the real one: read live, never a copy.
  mockMade = { get state() { return state; }, start: jest.fn(async () => { state = "recording"; }) };
});
afterEach(() => {
  setTranscriber(null);
  setTranscriptionConsent(null);
  setAudioSpool(undefined);
  setCurrentAccount(null);
  Reflect.deleteProperty(navigator, "locks");
});

test.each(["projects", "", "constructor", "__proto__"])("an app Context has not named (%p) is offered nothing", (app) => {
  expect(() => recordingsFor(app)).toThrow("can't record");
});

describe("another's recording is as if it were not there", () => {
  beforeEach(() => {
    clip(spool, MINE);
    clip(spool, THEIRS);
  });

  test("it is not counted", () => {
    expect(meetings.unsent.counts()).toEqual({ [MINE]: { kept: 1, waiting: 1 } });
  });

  test("it is not sent, though the app says it is its own", async () => {
    const heard: string[] = [];
    await meetings.unsent.send({ owns: () => true, mine: () => true, deliver: async (id) => void heard.push(id) });
    expect(sent).toEqual([`${MINE}-0`]);
    expect(heard).toEqual([MINE]);
    expect(kept(spool)).toEqual([THEIRS]);
  });

  test("it is not forgotten, and the answer is the one for no such recording", async () => {
    await expect(meetings.unsent.forget(THEIRS, CONFIRMED)).resolves.toBeUndefined();
    await expect(meetings.unsent.forget(`mtg_${"z".repeat(20)}`, CONFIRMED)).resolves.toBeUndefined();
    expect(kept(spool)).toEqual([MINE, THEIRS]);
    await meetings.unsent.forget(MINE, CONFIRMED);
    expect(kept(spool)).toEqual([THEIRS]);
  });

  test("a recorder won't record under it, and the microphone is never asked for", async () => {
    const recorder = await meetings.recorder("work");
    await expect(recorder.start({ sessionId: THEIRS, systemAudio: false })).rejects.toThrow("can't be reached");
    expect(mockMade.start).not.toHaveBeenCalled();
    await recorder.start({ sessionId: MINE, systemAudio: false });
    expect(mockMade.start).toHaveBeenCalledTimes(1);
    expect(recorder.state).toBe("recording");
  });

  test("its words being heard, and its tab, are not told", async () => {
    const root = createRoot(document.createElement("div"));
    const seen: string[] = [];
    const Watch = ({ id }: { id: string }) => {
      seen.push(meetings.live.usePreview(id));
      return null;
    };
    act(() => publishPreview(THEIRS, "private"));
    act(() => root.render(createElement(Watch, { id: THEIRS })));
    act(() => publishPreview(MINE, "hello"));
    act(() => root.render(createElement(Watch, { id: MINE })));
    expect(new Set(seen)).toEqual(new Set(["", "hello"]));
    act(() => root.unmount());
    act(() => publishPreview(MINE, ""));

    const asked: string[] = [];
    Object.defineProperty(navigator, "locks", { configurable: true, value: {
      request: async (name: string) => void asked.push(name),
      query: async () => ({ held: [MINE, THEIRS].map((id) => ({ name: `context.lc.meetings.recording:${id}` })) }),
    } });
    expect([...(await meetings.tabs.elsewhere())]).toEqual([MINE]);
    meetings.tabs.hold(THEIRS);
    meetings.tabs.hold(MINE);
    expect(asked).toEqual([`context.lc.meetings.recording:${MINE}`]);
    meetings.tabs.release(MINE);
  });
});

test("audio is not deleted for good unless the person confirmed the discard", async () => {
  clip(spool, MINE);
  await expect(meetings.unsent.forget(MINE, "cleaning up" as typeof CONFIRMED)).rejects.toThrow("Ask the person");
  expect(kept(spool)).toEqual([MINE]);
});

describe("the signed-out demo", () => {
  test("its audio stays with Context: the app is told how much, and is brought the words", async () => {
    const demo = memorySpool();
    clip(demo, MINE);
    let current = true;
    mockMade.visitorAudio = { spool: demo, current: () => current };
    const recorder = await meetings.recorder("home", "visitor");
    expect(Object.keys(recorder)).not.toContain("visitorAudio");
    expect(meetings.unsent.counts(recorder)).toEqual({ [MINE]: { kept: 1, waiting: 1 } });
    expect(meetings.unsent.counts()).toEqual({});
    // A recorder made to look like it is not one of ours.
    expect(meetings.unsent.counts({ visitorAudio: { spool: demo } } as unknown as AppRecorder)).toEqual({});

    const heard: string[] = [];
    const send = () => meetings.unsent.send({ recorder, owns: () => true, mine: () => true, deliver: async (id) => void heard.push(id) });
    current = false;
    await send();
    expect(sent).toEqual([]);
    current = true;
    await send();
    expect(heard).toEqual([MINE]);
    expect(kept(demo)).toEqual([]);
  });
});

test("consent is a yes or no, and the question is Context's own", () => {
  expect(meetings.consent.allowed()).toBe(true);
  expect(meetings.consent.needed(CLOUD)).toBe(false);
  const heard = jest.fn();
  const off = meetings.consent.onChange(heard);
  setTranscriptionConsent(null);
  expect(heard).toHaveBeenCalled();
  expect(meetings.consent.allowed()).toBe(false);
  expect(meetings.consent.needed(CLOUD)).toBe(true);
  expect(meetings.consent.needed({ ...CLOUD, transcribesAt: "device" })).toBe(false);
  off();

  const root = createRoot(document.createElement("div"));
  let consent!: ReturnType<typeof meetings.consent.useConsent>;
  const App = () => {
    consent = meetings.consent.useConsent({ capability: CLOUD });
    return null;
  };
  act(() => root.render(createElement(App)));
  const then = jest.fn();
  act(() => consent.ask(then));
  expect(then).not.toHaveBeenCalled();
  expect(consent.question).not.toBeNull();
  act(() => root.unmount());
});

test("loudness tells the person from the call, and a phone's one number is the person's", () => {
  const heard: unknown[] = [];
  const off = meetings.live.onLoudness((now) => heard.push(now));
  publishRecorderLevel(0.4);
  publishRecorderSplit({ you: 0.5, call: 0.2 });
  publishRecorderLevel(0.5);
  publishRecorderSplit(null);
  off();
  publishRecorderLevel(0.9);
  expect(heard).toEqual([{ you: 0.4, call: null }, { you: 0.5, call: 0.2 }, null]);
});

test("dictation waits while the app has the microphone", () => {
  meetings.microphone.busy(true);
  expect(microphoneInUse()).toBe(true);
  meetings.microphone.busy(false);
  expect(microphoneInUse()).toBe(false);
});
