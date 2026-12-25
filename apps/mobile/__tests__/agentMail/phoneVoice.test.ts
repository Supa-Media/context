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
 *  5. the `meetingOn` line dropped from `recorder.ts` → "a meeting keeps its microphone";
 *  6. Send held by `empty` alone in `Composer` → "Send while speaking into an empty box types it first";
 *  7. the `TYPING_MS` timer dropped from `engine.ts` → "words that never come are given up on";
 *  8. `unheard` dropped from `finish` → "nothing heard says so, until the person types";
 *  9. `limit` dropped from `finish` → "the limit types what was said and says it was the limit";
 * 10. `now` ignored in `MicKey` → "the key is filled only while the microphone is open";
 * 11. the announcement dropped from `Composer` → "a screen reader is told why nothing was typed, and not while it listens";
 * 12. `gone.abort()` dropped from `over` in `engine.ts` → "never goes once the app has given up" and "never goes once the message is put away";
 * 13. `stopSpeaking` emptied → "never goes once this is turned off";
 * 14. `putAway` dropped from the turn-off in `engine.ts`, leaving `mine.gone.abort()` → "turned off while the microphone opens", "… it listens" and "… the finished file is read";
 * 15. `off` ignored in `usePhoneSpeech` → "turned off while the account is asked";
 * 16. `mine.signal.aborted` ignored in `allow` in `usePhoneSpeech` → "Not now while the yes is saving opens no microphone" and "turned off while the yes is saving";
 * 17. `saving.current?.abort()` dropped from `close` → the same two;
 * 18. `refused()` dropped from the catch in `liveSpeech` → "is taken back once the person is told it didn't save";
 * 19. the abort listener dropped from `allow` in `liveSpeech` → "is taken back after Not now";
 * 20. `owed` not waited for in `allowed` → "the account isn't read until the no has landed";
 * 21. `here.current` ignored in `ask` → "leaving a message while the account is asked opens no microphone";
 * 22. `engine?.leave()` dropped → "leaving the app types what was said".
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { AccessibilityInfo, AppState } from "react-native";
import { createRoot, type Root } from "react-dom/client";
import { getFunctionName } from "convex/server";
import { DICTATION_CONSENT_COPY } from "@context/shared";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../../features/voice/phone/usePhoneSpeech", () => jest.requireActual("../../features/voice/phone/usePhoneSpeech.ts"));
const mockMic = { granted: true, canAskAgain: true, opened: 0, on: false, refuses: false, status: null as null | ((status: { hasError: boolean }) => void), modes: [] as unknown[], options: null as unknown, asking: null as null | Promise<void> };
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
  getRecordingPermissionsAsync: async () => (await mockMic.asking, { granted: mockMic.granted, canAskAgain: mockMic.canAskAgain }),
  requestRecordingPermissionsAsync: async () => ({ granted: mockMic.granted }),
  setAudioModeAsync: async (mode: unknown) => void mockMic.modes.push(mode),
}));
const mockDeleted: string[] = [];
const mockReading: { held: null | Promise<void> } = { held: null };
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
    base64 = async () => (await mockReading.held, "U0FJRA==");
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
import { MOST_MS, phoneEngine, TYPING_MS } from "../../features/voice/phone/engine";
import { liveSpeech } from "../../features/voice/phone/liveSpeech";
import type { SpeechPort, Spoken } from "../../features/voice/phone/speech";
import { stopSpeaking } from "../../features/voice/phone/turnedOff";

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
  mockReading.held = null;
  Object.assign(mockMic, { granted: true, canAskAgain: true, opened: 0, on: false, refuses: false, status: null, modes: [], options: null, asking: null });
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

  test("Not now while the yes is saving opens no microphone", async () => {
    yes = false;
    let saved: () => void = () => {};
    let gone: AbortSignal | null = null;
    await open({ ...speech, allow: (signal) => ((gone = signal), new Promise<void>((done) => (saved = done))) });
    await press(find("agent-mail-mic"));
    await press(find("transcription-consent-allow"));
    expect(gone!.aborted).toBe(false);
    await press(find("transcription-consent-decline"));
    expect(gone!.aborted).toBe(true);
    saved();
    await settle(20);
    expect(mockMic.opened).toBe(0);
    // The next press asks again, and a yes that saves is not taken back.
    await press(find("agent-mail-mic"));
    await press(find("transcription-consent-allow"));
    saved();
    await settle(20);
    expect(mockMic.on).toBe(true);
    expect(gone!.aborted).toBe(false);
  });

  test("leaving a message while the account is asked opens no microphone", async () => {
    let answer: (yes: boolean) => void = () => {};
    await open({ ...speech, allowed: () => new Promise((done) => (answer = done)) });
    await press(find("agent-mail-mic"));
    act(() => root.render(null));
    answer(true);
    await settle(20);
    expect(mockMic.opened).toBe(0);
  });

  test("leaving the app types what was said", async () => {
    const heard: ((state: string) => void)[] = [];
    const spy = jest.spyOn(AppState, "addEventListener").mockImplementation(((_name: string, tell: (state: string) => void) => (heard.push(tell), { remove: () => {} })) as never);
    try {
      await open();
      await press(find("agent-mail-mic"));
      expect(mockMic.on).toBe(true);
      await act(async () => heard.forEach((tell) => tell("background")));
      await settle();
      expect(mockMic.on).toBe(false);
      expect(words()).toBe("The winch is in.");
    } finally {
      spy.mockRestore();
    }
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

  test("Send while speaking into an empty box types it first", async () => {
    await open();
    const send = () => find("agent-mail-send")!.getAttribute("aria-disabled");
    expect(send()).toBe("true");
    await press(find("agent-mail-mic"));
    expect(send()).not.toBe("true");
    await press(find("agent-mail-send"));
    expect(mockMic.on).toBe(false);
    expect(words()).toBe("The winch is in.");
  });

  test("the key is filled only while the microphone is open", async () => {
    let answer: (said: string) => void = () => {};
    toText = () => new Promise((done) => (answer = done));
    let allow: () => void = () => {};
    mockMic.asking = new Promise<void>((done) => (allow = done));
    await open();
    const key = () => find("agent-mail-mic")!;
    const rest = key().className + key().getAttribute("style");
    await press(key());
    // The iPhone is still asking: nothing says it listens.
    expect(says()).toBeNull();
    expect(key().getAttribute("aria-label")).toBe("Dictate");
    allow();
    await settle();
    expect(says()).toBe("Listening. Press again to stop.");
    expect(key().getAttribute("aria-label")).toBe("Stop dictating");
    const filled = key().className + key().getAttribute("style");
    expect(filled).not.toBe(rest);
    await press(key());
    expect(says()).toBe("Typing what you said…");
    expect(key().getAttribute("aria-label")).toBe("Dictate");
    expect(key().className + key().getAttribute("style")).not.toBe(filled);
    expect(find("agent-mail-send")!.getAttribute("aria-disabled")).toBe("true");
    answer("The winch is in.");
    await settle();
    expect(key().className + key().getAttribute("style")).toBe(rest);
    expect(words()).toBe("The winch is in.");
  });

  test("nothing heard says so, until the person types", async () => {
    toText = async () => "";
    await open();
    await press(find("agent-mail-mic"));
    await press(find("agent-mail-mic"));
    expect(says()).toBe("No words were heard. Press the microphone and try again.");
    expect(words()).toBe("");
    const box = find("agent-mail-words") as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "Oak");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(says()).toBeNull();
  });

  test("a screen reader is told why nothing was typed, and not while it listens", async () => {
    const told: string[] = [];
    const spy = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation((line) => void told.push(line));
    try {
      toText = async () => Promise.reject(new Error("offline"));
      await open();
      await press(find("agent-mail-mic"));
      expect(told).toEqual([]);
      await press(find("agent-mail-mic"));
      expect(told).toEqual(["That wasn’t typed. Check your connection and say it again."]);
    } finally {
      spy.mockRestore();
    }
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

  /** Turned off in Settings with the message still on screen, as on an iPad: at each point of a press, nothing is sent. */
  describe("turned off while", () => {
    const off = () => act(async () => stopSpeaking());
    async function nothingWent(deleted: string[]) {
      await settle();
      expect(mockMic.on).toBe(false);
      expect(sent).toEqual([]);
      expect(mockDeleted).toEqual(deleted);
      expect(says()).toBeNull();
      expect(words()).toBe("");
      expect(find("agent-mail-mic")!.getAttribute("aria-label")).toBe("Dictate");
      // Nothing is left behind: the next press is heard.
      await press(find("agent-mail-mic"));
      expect(mockMic.on).toBe(true);
    }
    test("the account is asked", async () => {
      let answer: (yes: boolean) => void = () => {};
      let first = true;
      await open({ ...speech, allowed: () => (first ? ((first = false), new Promise((done) => (answer = done))) : Promise.resolve(true)) });
      await press(find("agent-mail-mic"));
      await off();
      answer(true);
      await settle();
      expect(mockMic.opened).toBe(0);
      await nothingWent([]);
    });
    test("the yes is saving", async () => {
      yes = false;
      let saved: () => void = () => {};
      await open({ ...speech, allow: () => new Promise<void>((done) => (saved = done)) });
      await press(find("agent-mail-mic"));
      await press(find("transcription-consent-allow"));
      await off();
      expect(find("transcription-consent")).toBeNull();
      saved();
      await settle(20);
      expect(mockMic.opened).toBe(0);
      yes = true;
      await nothingWent([]);
    });
    test("the microphone opens", async () => {
      let allow: () => void = () => {};
      mockMic.asking = new Promise<void>((done) => (allow = done));
      await open();
      await press(find("agent-mail-mic"));
      await off();
      allow();
      await nothingWent(["file:///cache/said.m4a"]);
    });
    test("it listens", async () => {
      await open();
      await press(find("agent-mail-mic"));
      expect(mockMic.on).toBe(true);
      await off();
      await nothingWent(["file:///cache/said.m4a"]);
    });
    test("the finished file is read", async () => {
      let read: () => void = () => {};
      mockReading.held = new Promise<void>((done) => (read = done));
      await open();
      await press(find("agent-mail-mic"));
      await press(find("agent-mail-mic"));
      expect(says()).toBe("Typing what you said…");
      await off();
      read();
      await nothingWent(["file:///cache/said.m4a"]);
    });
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

describe("the clocks", () => {
  const spoken = { base64: "U0FJRA==", mimeType: "audio/mp4", durationMs: 900 };
  const recorder = { start: async () => null, finish: async () => spoken, drop: async () => {} };
  function listen(toText: SpeechPort["toText"]) {
    const heard: string[] = [];
    const engine = phoneEngine(recorder, toText, (now, notice) => heard.push(`${now} ${notice ?? ""}`.trim()));
    engine.open({ interim: () => {}, final: (said) => heard.push(said), error: (why) => heard.push(why), ended: () => heard.push("ended") });
    return { engine, heard };
  }
  beforeEach(() => void jest.useFakeTimers());
  afterEach(() => void jest.useRealTimers());

  test("words that never come are given up on", async () => {
    const { engine, heard } = listen(() => new Promise(() => {}));
    await jest.advanceTimersByTimeAsync(0);
    engine.finalize();
    await jest.advanceTimersByTimeAsync(TYPING_MS - 1);
    expect(heard).toEqual(["opening", "listening", "typing"]);
    await jest.advanceTimersByTimeAsync(1);
    expect(heard).toEqual(["opening", "listening", "typing", "null", "unreachable"]);
  });
  test("the limit types what was said and says it was the limit", async () => {
    const { heard } = listen(async () => "The winch is in.");
    await jest.advanceTimersByTimeAsync(MOST_MS);
    expect(heard).toEqual(["opening", "listening", "typing", "null limit", "The winch is in.", "ended"]);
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
  let signed = "";
  const client = {
    query: async () => ({ allowed: true, dictation: { allowed: false } }),
    mutation: async (_name: unknown, args: unknown) => void asked.push(args),
  };
  const fetchImpl = (async (url: string, init: { headers: Record<string, string>; body: string }) => {
    signed = `${url} ${init.headers.Authorization}`;
    asked.push(JSON.parse(init.body).args[0]);
    const body = { status: "success", value: { segments: [{ text: " The winch" }, { text: "is in. " }] }, logLines: [] };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  }) as unknown as typeof fetch;
  const port = liveSpeech(client as never, { url: "https://example-deployment.convex.cloud", token: () => "mine", fetchImpl });
  // A yes to meetings is not one to this.
  expect(await port.allowed()).toBe(false);
  await port.allow(new AbortController().signal);
  expect(await port.toText({ base64: "U0FJRA==", mimeType: "audio/mp4", durationMs: 900 }, new AbortController().signal)).toBe("The winch is in.");
  expect(asked).toEqual([{ version: 1, about: "dictation" }, { audioBase64: "U0FJRA==", mimeType: "audio/mp4", chunkId: expect.stringMatching(/^spoken-[\d-]+$/), offsetMs: 0, durationMs: 900, about: "dictation" }]);
  expect(signed).toBe("https://example-deployment.convex.cloud/api/action Bearer mine");
});

/** The live connection keeps what it couldn't send and sends it later, in order, as Convex's does. */
describe("a yes that saves late", () => {
  function away() {
    let account = false;
    let online = false;
    const line: (() => void)[] = [];
    const flush = () => online && line.splice(0).forEach((go) => go());
    const client = {
      query: async () => ({ dictation: { allowed: account } }),
      mutation: (name: never) =>
        new Promise<null>((done) => {
          line.push(() => {
            account = getFunctionName(name).endsWith(":allowTranscription");
            done(null);
          });
          flush();
        }),
    };
    const port = liveSpeech(client as never, { url: "https://example-deployment.convex.cloud", token: () => "mine" });
    return { port, account: () => account, line, reconnect: () => ((online = true), flush()) };
  }
  beforeEach(() => void jest.useFakeTimers());
  afterEach(() => void jest.useRealTimers());

  test("is taken back once the person is told it didn't save", async () => {
    const { port, account, reconnect } = away();
    const told = port.allow(new AbortController().signal).catch(() => "not saved");
    await jest.advanceTimersByTimeAsync(6_000);
    expect(await told).toBe("not saved");
    reconnect();
    expect(account()).toBe(false);
    // Asked again, a yes is kept.
    await port.allow(new AbortController().signal);
    expect(await port.allowed()).toBe(true);
  });
  test("is taken back after Not now", async () => {
    const { port, account, reconnect } = away();
    const gone = new AbortController();
    void port.allow(gone.signal);
    gone.abort();
    reconnect();
    await jest.advanceTimersByTimeAsync(10);
    expect(account()).toBe(false);
    expect(await port.allowed()).toBe(false);
  });
  test("the account isn't read until the no has landed", async () => {
    const { port, line } = away();
    const gone = new AbortController();
    void port.allow(gone.signal);
    gone.abort();
    // Only the yes has arrived.
    line.shift()!();
    const read = port.allowed().catch(() => "unread");
    await jest.advanceTimersByTimeAsync(6_000);
    expect(await read).toBe("unread");
  });
});

/** Convex's own HTTP client over a network that is down: what is asked waits, and goes when it is back unless it was stopped. */
describe("a recording that couldn't be sent", () => {
  function offline() {
    const arrived: string[] = [];
    const held: (() => void)[] = [];
    const fetchImpl = ((_url: string, init: { body: string; signal: AbortSignal }) =>
      new Promise((_done, drop) => {
        init.signal.addEventListener("abort", () => drop(new Error("aborted")));
        held.push(() => void (init.signal.aborted || arrived.push(JSON.parse(init.body).args[0].audioBase64)));
      })) as unknown as typeof fetch;
    const port = liveSpeech({} as never, { url: "https://example-deployment.convex.cloud", token: () => "mine", fetchImpl });
    const said: string[] = [];
    const spoken = { base64: "U0FJRA==", mimeType: "audio/mp4", durationMs: 900 };
    const engine = phoneEngine({ start: async () => null, finish: async () => spoken, drop: async () => {} }, port.toText);
    engine.open({ interim: () => {}, final: (words) => said.push(words), error: (why) => said.push(why), ended: () => said.push("ended") });
    engine.finalize();
    return { engine, said, held, arrived, reconnect: () => held.forEach((go) => go()) };
  }
  beforeEach(() => void jest.useFakeTimers());
  afterEach(() => void jest.useRealTimers());

  test("goes when the network is back in time, so the two below mean something", async () => {
    const { held, arrived, reconnect } = offline();
    await jest.advanceTimersByTimeAsync(TYPING_MS - 1);
    expect(held).toHaveLength(1);
    reconnect();
    expect(arrived).toEqual(["U0FJRA=="]);
  });
  test("never goes once the app has given up", async () => {
    const { held, said, arrived, reconnect } = offline();
    await jest.advanceTimersByTimeAsync(TYPING_MS);
    expect(said).toEqual(["unreachable"]);
    expect(held).toHaveLength(1);
    reconnect();
    expect(arrived).toEqual([]);
  });
  test("never goes once the message is put away", async () => {
    const { engine, held, arrived, reconnect } = offline();
    await jest.advanceTimersByTimeAsync(10);
    engine.abandon();
    expect(held).toHaveLength(1);
    reconnect();
    expect(arrived).toEqual([]);
  });
  test("never goes once this is turned off", async () => {
    const { held, said, arrived, reconnect } = offline();
    await jest.advanceTimersByTimeAsync(10);
    stopSpeaking();
    expect(held).toHaveLength(1);
    reconnect();
    await jest.advanceTimersByTimeAsync(10);
    expect(arrived).toEqual([]);
    expect(said).toEqual(["ended"]);
  });
});
