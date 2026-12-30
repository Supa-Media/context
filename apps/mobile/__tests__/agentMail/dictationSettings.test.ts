/**
 * @jest-environment jsdom
 */

/**
 * Settings › Meetings, AI typing from your voice (SUPA-388): the switch.
 *
 * ## Sabotage record
 *
 * Each was applied, run, seen to fail the named case, and reverted:
 *  1. `stopSpeaking()` dropped from `turnOff` → "turning it off stops a recording still waiting to be sent, before the account hears" and "turning it off closes a microphone that is still open";
 *  2. the switch allowing without asking → "turning it on asks first";
 *  3. `refuseDictation` dropped from `decline` → "Not now while the yes is still saving takes it back".
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockDone: string[] = [];
let mockAnswer: unknown;
let mockFails = false;
let mockHeld: null | Promise<void> = null;
const mockClient = {
  mutation: async (ref: never, args: { about: string }) => {
    mockDone.push(`${getFunctionName(ref).split(":")[1]} ${args.about}`);
    await mockHeld;
    if (mockFails) throw new Error("offline");
  },
};
jest.mock("convex/react", () => {
  return {
    ...(jest.requireActual("convex/react") as object),
    useConvex: () => mockClient,
    useQuery: () => mockAnswer,
  };
});

import { getFunctionName } from "convex/server";
import { DICTATION_CONSENT_COPY, DICTATION_CONSENT_VERSION } from "@context/shared";
import { DictationSettings } from "../../features/console/settings/panels/DictationSettings";
import { ThemeProvider } from "../../features/design/theme";
import { phoneEngine } from "../../features/voice/phone/engine";
import { liveSpeech } from "../../features/voice/phone/liveSpeech";
import type { SpeechPort } from "../../features/voice/phone/speech";

let root: Root;
let host: HTMLElement;
const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 5))));
const show = () => act(async () => root.render(createElement(ThemeProvider, null, createElement(DictationSettings))));
async function press(id: string) {
  await act(async () => void find(id)!.click());
  await settle();
}

function speak(toText: SpeechPort["toText"]) {
  const said: string[] = [];
  const engine = phoneEngine({ start: async () => null, finish: async () => ({ base64: "U0FJRA==", mimeType: "audio/mp4", durationMs: 900 }), drop: async () => void mockDone.push("microphone closed") }, toText);
  engine.open({ interim: () => {}, final: (words) => said.push(words), error: (why) => said.push(why), ended: () => said.push("ended") });
  return { engine, said };
}

beforeEach(() => {
  mockDone.length = 0;
  mockFails = false;
  mockHeld = null;
  mockAnswer = { account: "ana", allowed: false, dictation: { allowed: true, version: DICTATION_CONSENT_VERSION } };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

test("turning it off stops a recording still waiting to be sent, before the account hears", async () => {
  mockFails = true;
  const fetchImpl = ((_url: string, init: { signal: AbortSignal }) =>
    new Promise((_done, drop) => init.signal.addEventListener("abort", () => (mockDone.push("recording stopped"), drop(new Error("aborted")))))) as unknown as typeof fetch;
  const port = liveSpeech({} as never, { url: "https://example-deployment.convex.cloud", token: () => "mine", fetchImpl });
  const heard = speak(port.toText);
  heard.engine.finalize();
  await settle();
  await show();
  await press("dictation-consent-switch");
  expect(mockDone).toEqual(["recording stopped", "microphone closed", "withdrawTranscription dictation"]);
  expect(heard.said).toEqual(["ended"]);
  // The account was not told, and the row says so.
  expect(find("dictation-consent-unsaved")).not.toBeNull();
});

test("turning it off closes a microphone that is still open", async () => {
  const heard = speak(async () => (mockDone.push("sent"), "The winch is in."));
  await show();
  await press("dictation-consent-switch");
  heard.engine.finalize();
  await settle();
  expect([...mockDone].sort()).toEqual(["microphone closed", "withdrawTranscription dictation"]);
  expect(heard.said).toEqual(["ended"]);
});

test("Not now while the yes is still saving takes it back", async () => {
  await show();
  const phone = jest.requireActual<typeof import("react-native")>("react-native").Platform;
  const was = phone.OS;
  phone.OS = "ios";
  try {
    mockAnswer = { account: "ana", allowed: true, dictation: { allowed: false } };
    await show();
    // A plain Not now writes nothing.
    await press("dictation-consent-switch");
    await press("transcription-consent-decline");
    expect(mockDone).toEqual([]);
    let saved: () => void = () => {};
    mockHeld = new Promise<void>((done) => (saved = done));
    await press("dictation-consent-switch");
    await press("transcription-consent-allow");
    await press("transcription-consent-decline");
    saved();
    await settle();
    expect(mockDone).toEqual(["allowTranscription dictation", "withdrawTranscription dictation"]);
    expect(find("transcription-consent")).toBeNull();
  } finally {
    phone.OS = was;
  }
});

test("turning it on asks first", async () => {
  // A computer shows the row only while it is on, so it goes off with the row on screen.
  await show();
  const phone = jest.requireActual<typeof import("react-native")>("react-native").Platform;
  const was = phone.OS;
  phone.OS = "ios";
  mockAnswer = { account: "ana", allowed: true, dictation: { allowed: false } };
  await show();
  await press("dictation-consent-switch");
  expect(mockDone).toEqual([]);
  expect(document.body.textContent).toContain(DICTATION_CONSENT_COPY.title);
  await press("transcription-consent-allow");
  expect(mockDone).toEqual(["allowTranscription dictation"]);
  phone.OS = was;
});
