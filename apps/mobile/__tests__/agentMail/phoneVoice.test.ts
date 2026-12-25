/**
 * @jest-environment jsdom
 */

/**
 * Speaking a message in the phone app (SUPA-388), over the native halves by their own paths: `usePhoneSpeech.ts`, not its web twin.
 *
 * ## Sabotage record
 *
 * Each was applied, run, seen to fail the named case, and reverted:
 *  1. `phone.ask` skipped in `Composer` → "the question comes first, and Not now opens no microphone";
 *  2. the `finally` that deletes dropped from `finish` → "what was said is typed, and the phone's copy is gone";
 *  3. the `press === mine` checks dropped from `finish` in `engine.ts` → "words that come after the message was put away are dropped";
 *  4. the early return dropped from `send` in `Composer` → "Send while speaking types it first, to be read";
 *  5. the `meetingOn` line dropped from `recorder.ts` → "a meeting keeps its microphone".
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { DICTATION_CONSENT_COPY } from "@context/shared";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../../features/voice/phone/usePhoneSpeech", () => jest.requireActual("../../features/voice/phone/usePhoneSpeech.ts"));
const mockMic = { granted: true, canAskAgain: true, opened: 0, on: false, refuses: false, status: null as null | ((status: { hasError: boolean }) => void), modes: [] as unknown[], options: null as unknown };
jest.mock("expo-audio", () => ({
  AudioModule: {
    AudioRecorder: class {
      uri: string | null = null;
      constructor(options: unknown) {
        mockMic.options = options;
      }
      addListener(_name: string, heard: (status: { hasError: boolean }) => void) {
        mockMic.status = heard;
        return { remove: () => void (mockMic.status = null) };
      }
      async prepareToRecordAsync() {
        if (mockMic.refuses) throw new Error("taken");
        this.uri = "file:///cache/said.m4a";
      }
      record() {
        mockMic.opened += 1;
        mockMic.on = true;
      }
      async stop() {
        mockMic.on = false;
      }
      release() {}
    },
  },
  getRecordingPermissionsAsync: async () => ({ granted: mockMic.granted, canAskAgain: mockMic.canAskAgain }),
  requestRecordingPermissionsAsync: async () => ({ granted: mockMic.granted }),
  setAudioModeAsync: async (mode: unknown) => void mockMic.modes.push(mode),
}));
const mockDeleted: string[] = [];
jest.mock("expo-file-system", () => ({
  Paths: { cache: "file:///cache" },
  Directory: class {
    exists = false;
  },
  File: class {
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    base64 = async () => "U0FJRA==";
    delete() {
      mockDeleted.push(this.uri);
    }
  },
}));
const mockMeeting: { live: unknown } = { live: null };
jest.mock("../../features/meetings/controller", () => ({ meetings: { getSnapshot: () => mockMeeting, subscribe: () => () => {} } }));
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { MailApp } from "../../features/console/agentMail/MailApp";
import { fakeMail, type FakeMail } from "../../features/console/agentMail/fake/api";
import { FAKE_THREADS } from "../../features/console/agentMail/fake/mail";
import { fakePorts } from "../../features/console/agentMail/fake/ports";
import { ThemeProvider } from "../../features/design/theme";
import { phoneEngine } from "../../features/voice/phone/engine";
import { liveSpeech } from "../../features/voice/phone/liveSpeech";
import type { SpeechPort, Spoken } from "../../features/voice/phone/speech";

let root: Root;
let host: HTMLElement;
const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const settle = (ms = 5) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
async function press(target: HTMLElement | null) {
  if (target === null) throw new Error("nothing to press");
  await act(async () => void target.click());
  await settle();
}
const words = () => (find("agent-mail-words") as HTMLTextAreaElement).value;
const says = () => find("agent-mail-heard")?.textContent ?? null;

let yes: boolean;
let sent: Spoken[];
let toText: (spoken: Spoken) => Promise<string>;
const speech: SpeechPort = { allowed: async () => yes, allow: async () => void (yes = true), toText: (spoken) => (sent.push(spoken), toText(spoken)) };

async function open(port: SpeechPort | null = speech): Promise<FakeMail> {
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: 390 });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 844 });
  act(() => void window.dispatchEvent(new Event("resize")));
  const mail = fakeMail({ threads: FAKE_THREADS });
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports: { ...fakePorts(mail), speech: port }, onBack: () => {} }))));
  await settle();
  await press(document.querySelector<HTMLElement>('[data-testid^="agent-mail-chat-"]'));
  const topic = document.querySelector<HTMLElement>('[data-testid^="agent-mail-topic-"]');
  if (topic !== null) await press(topic);
  return mail;
}

beforeEach(() => {
  yes = true;
  sent = [];
  toText = async () => "The winch is in.";
  mockDeleted.length = 0;
  mockMeeting.live = null;
  Object.assign(mockMic, { granted: true, canAskAgain: true, opened: 0, on: false, refuses: false, status: null, modes: [], options: null });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("the microphone in the phone app", () => {
  test("what was said is typed, and the phone's copy is gone", async () => {
    await open();
    await press(find("agent-mail-mic"));
    expect(mockMic.on).toBe(true);
    expect(says()).toBe("Listening. Press again to stop.");
    await press(find("agent-mail-mic"));
    expect(mockMic.on).toBe(false);
    expect(words()).toBe("The winch is in.");
    expect(says()).toBeNull();
    expect(sent).toEqual([{ base64: "U0FJRA==", mimeType: "audio/mp4", durationMs: expect.any(Number) }]);
    expect(mockDeleted).toEqual(["file:///cache/said.m4a"]);
    expect(mockMic.modes.at(-1)).toEqual({ allowsRecording: false });
    // A second one lands after the first.
    toText = async () => "Oak next.";
    await press(find("agent-mail-mic"));
    await press(find("agent-mail-mic"));
    expect(words()).toBe("The winch is in. Oak next.");
  });

  test("the question comes first, and Not now opens no microphone", async () => {
    yes = false;
    await open();
    await press(find("agent-mail-mic"));
    expect(document.body.textContent).toContain(DICTATION_CONSENT_COPY.title);
    expect(document.body.textContent).toContain(DICTATION_CONSENT_COPY.body);
    await press(find("transcription-consent-decline"));
    expect(document.body.textContent).not.toContain(DICTATION_CONSENT_COPY.title);
    expect(mockMic.opened).toBe(0);
    expect(yes).toBe(false);
    await press(find("agent-mail-mic"));
    await press(find("transcription-consent-allow"));
    expect(yes).toBe(true);
    expect(mockMic.on).toBe(true);
  });

  test("Send while speaking types it first, to be read", async () => {
    const mail = await open();
    await press(find("agent-mail-mic"));
    await press(find("agent-mail-mic"));
    const before = mail.threads.flatMap((each) => each.messages).length;
    await press(find("agent-mail-mic"));
    toText = async () => "Oak next.";
    await press(find("agent-mail-send"));
    expect(words()).toBe("The winch is in. Oak next.");
    expect(mail.threads.flatMap((each) => each.messages)).toHaveLength(before);
    await press(find("agent-mail-send"));
    expect(mail.threads.flatMap((each) => each.messages.map((message) => message.text))).toContain("The winch is in. Oak next.");
  });

  test("words that don't come say so, and the recording is not kept", async () => {
    toText = async () => Promise.reject(new Error("offline"));
    await open();
    await press(find("agent-mail-mic"));
    await press(find("agent-mail-mic"));
    expect(says()).toBe("That wasn’t typed. Check your connection and say it again.");
    expect(words()).toBe("");
    expect(mockDeleted).toEqual(["file:///cache/said.m4a"]);
  });

  test("leaving a message mid-recording stops the microphone and deletes it unsent", async () => {
    await open();
    await press(find("agent-mail-mic"));
    act(() => root.render(null));
    await settle();
    expect(mockMic.on).toBe(false);
    expect(mockDeleted).toEqual(["file:///cache/said.m4a"]);
    expect(sent).toEqual([]);
  });

  test("a meeting keeps its microphone", async () => {
    mockMeeting.live = {};
    await open();
    await press(find("agent-mail-mic"));
    expect(mockMic.opened).toBe(0);
    expect(mockMic.modes).toEqual([]);
    expect(says()).toBe("Something else is using the microphone. Try again when it’s free.");
  });

  test("a refused, taken or lost microphone each say what to do", async () => {
    await open();
    Object.assign(mockMic, { granted: false, canAskAgain: false });
    await press(find("agent-mail-mic"));
    expect(says()).toBe("Context can’t use the microphone. Turn it on in your phone’s Settings.");
    Object.assign(mockMic, { granted: true, refuses: true });
    await press(find("agent-mail-mic"));
    expect(says()).toBe("Something else is using the microphone. Try again when it’s free.");
    mockMic.refuses = false;
    await press(find("agent-mail-mic"));
    await act(async () => mockMic.status!({ hasError: true }));
    await settle();
    expect(mockMic.on).toBe(false);
    expect(says()).toBe("Something else is using the microphone. Try again when it’s free.");
    expect(sent).toEqual([]);
  });

  test("a yes that can't be read opens nothing", async () => {
    await open({ ...speech, allowed: () => Promise.reject(new Error("offline")) });
    await press(find("agent-mail-mic"));
    expect(mockMic.opened).toBe(0);
    expect(says()).toBe("The microphone didn’t open. Check your connection and try again.");
  });

  test("with nobody to ask there is no microphone", async () => {
    await open(null);
    expect(find("agent-mail-mic")).toBeNull();
  });
});

test("words that come after the message was put away are dropped", async () => {
  let answer: (said: string) => void = () => {};
  const heard: string[] = [];
  const handlers = { interim: () => {}, final: (said: string) => heard.push(said), error: (why: string) => heard.push(why), ended: () => heard.push("ended") };
  const verbs: string[] = [];
  const spoken = { base64: "U0FJRA==", mimeType: "audio/mp4", durationMs: 900 };
  const engine = phoneEngine({ start: async () => null, finish: async () => (verbs.push("finish"), spoken), drop: async () => void verbs.push("drop") }, () => new Promise((done) => (answer = done)));
  engine.open(handlers);
  engine.finalize();
  await settle();
  engine.abandon();
  answer("Too late.");
  await settle();
  expect(heard).toEqual([]);
  // The next press is heard on its own.
  engine.open(handlers);
  engine.finalize();
  await settle();
  answer("On time.");
  await settle();
  expect(heard).toEqual(["On time.", "ended"]);
  expect(verbs).toEqual(["finish", "finish"]);
});

test("the account's own answer about speaking is the one read, saved and sent with", async () => {
  const asked: unknown[] = [];
  const client = {
    query: async () => ({ allowed: true, dictation: { allowed: false } }),
    mutation: async (_name: unknown, args: unknown) => void asked.push(args),
    action: async (_name: unknown, args: unknown) => (asked.push(args), { segments: [{ text: " The winch" }, { text: "is in. " }] }),
  };
  const port = liveSpeech(client as never);
  // A yes to meetings is not one to this.
  expect(await port.allowed()).toBe(false);
  await port.allow();
  expect(await port.toText({ base64: "U0FJRA==", mimeType: "audio/mp4", durationMs: 900 })).toBe("The winch is in.");
  expect(asked).toEqual([{ version: 1, about: "dictation" }, { audioBase64: "U0FJRA==", mimeType: "audio/mp4", chunkId: expect.stringMatching(/^spoken-[\d-]+$/), offsetMs: 0, durationMs: 900, about: "dictation" }]);
});
