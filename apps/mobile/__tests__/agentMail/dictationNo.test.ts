/**
 * @jest-environment jsdom
 */

/**
 * A no to speaking a message holds on this phone until the account has it (SUPA-388): the message box's own port, the
 * Settings switch and the signed-in layout over one made-up account, whose connection keeps what it couldn't send and
 * sends it later, in order, as Convex's does. A press the port answers with no is asked the question
 * (`phoneVoice.test.ts`).
 *
 * ## Sabotage record
 *
 * Each was applied, run, seen to fail the named case, and reverted:
 *  1. the kept no ignored in `dictationAllowed` → the three "the next press asks" cases;
 *  2. `kept.remember` moved after `tell` in `refuseDictation` → "… and restarted" cases;
 *  3. an unreadable store read as nothing kept → "a phone that can't read its own answer opens nothing";
 *  4. `kept.clear` dropped from `allowDictation` → "a yes that saved is kept";
 *  5. the count ignored in `tell` → "an older no that lands doesn't clear a newer one";
 *  6. `refuse()` dropped from the catch in `liveSpeech` → "a yes that lands after the person was told it didn't save is taken back";
 *  7. the abort listener dropped from `allow` in `liveSpeech` → "Not now while the yes is saving, then restarted";
 *  8. `useKeptDictationNo` emptied → "turned off with no connection, then restarted";
 *  9. one key for every account → "another account's yes is its own".
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { getFunctionName } from "convex/server";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The accounts' own answers, and what each app start's connection still holds. */
const mockYes: Record<string, boolean> = {};
let mockWho = "ana";
let mockLine: (() => void)[] = [];
let mockOnline = true;
const flush = () => void (mockOnline && mockLine.splice(0).forEach((go) => go()));
let mockClient: { query: () => Promise<unknown>; mutation: (name: never) => Promise<null> };
const mockAnswer = () => ({ account: mockWho, allowed: false, dictation: { allowed: mockYes[mockWho] === true } });
jest.mock("convex/react", () => ({ ...(jest.requireActual("convex/react") as object), useConvex: () => mockClient, useQuery: () => mockAnswer() }));

import { DictationSettings } from "../../features/console/settings/panels/DictationSettings";
import { ThemeProvider } from "../../features/design/theme";
import { setWithdrawalStore } from "../../features/recordings/transcriptionWithdrawal";
import { useKeptDictationNo } from "../../features/voice/dictationAnswer";
import { liveSpeech } from "../../features/voice/phone/liveSpeech";
import type { SpeechPort } from "../../features/voice/phone/speech";

let kept: Map<string, string>;
let unreadable: boolean;
const store = {
  get: async (key: string) => {
    if (unreadable) throw new Error("no store");
    return kept.get(key) ?? null;
  },
  set: async (key: string, value: string) => void kept.set(key, value),
  remove: async (key: string) => void kept.delete(key),
};

let root: Root;
let host: HTMLElement;
let port: SpeechPort;
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 5))));
const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
async function press(id: string) {
  await act(async () => void find(id)!.click());
  await settle();
}
function Layout() {
  useKeptDictationNo(true);
  return null;
}
/** The app opens: a new connection with nothing waiting on it, and nothing remembered but what the phone kept. */
async function start() {
  act(() => root?.unmount());
  setWithdrawalStore(store);
  mockLine = [];
  mockClient = {
    query: async () => mockAnswer(),
    mutation: (name) =>
      new Promise((done) => {
        const who = mockWho;
        mockLine.push(() => {
          mockYes[who] = getFunctionName(name).endsWith(":allowTranscription");
          done(null);
        });
        flush();
      }),
  };
  port = liveSpeech(mockClient as never, { url: "https://example-deployment.convex.cloud", token: () => "mine" });
  root = createRoot(host);
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(Fragment, null, createElement(Layout), createElement(DictationSettings)))));
  await settle();
}

beforeEach(async () => {
  for (const who of Object.keys(mockYes)) delete mockYes[who];
  mockWho = "ana";
  mockOnline = true;
  unreadable = false;
  kept = new Map();
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => {
  jest.useRealTimers();
  act(() => root.unmount());
  host.remove();
  setWithdrawalStore(null);
});

test("turned off in Settings on a slow connection: the next press asks", async () => {
  mockYes.ana = true;
  await start();
  expect(await port.allowed()).toBe(true);
  mockOnline = false;
  await press("dictation-consent-switch");
  // The account still says yes.
  expect(mockYes.ana).toBe(true);
  expect(await port.allowed()).toBe(false);
  mockOnline = true;
  flush();
  await settle();
  expect(mockYes.ana).toBe(false);
  expect(kept.size).toBe(0);
  expect(await port.allowed()).toBe(false);
});

test("turned off with no connection, then restarted: the next press asks, and the no is sent again", async () => {
  mockYes.ana = true;
  await start();
  mockOnline = false;
  await press("dictation-consent-switch");
  await start();
  expect(mockYes.ana).toBe(true);
  // Sent by the layout, before any press.
  expect(mockLine).toHaveLength(1);
  expect(await port.allowed()).toBe(false);
  mockOnline = true;
  flush();
  await settle();
  expect(mockYes.ana).toBe(false);
  expect(kept.size).toBe(0);
});

test("Not now while the yes is saving, then restarted before the no went: the next press asks", async () => {
  await start();
  expect(await port.allowed()).toBe(false);
  mockOnline = false;
  const gone = new AbortController();
  void port.allow(gone.signal);
  await settle();
  // Only the yes arrives.
  mockLine.shift()!();
  gone.abort();
  await settle();
  await start();
  expect(mockYes.ana).toBe(true);
  expect(await port.allowed()).toBe(false);
});

test("a yes that lands after the person was told it didn't save is taken back", async () => {
  await start();
  await port.allowed();
  mockOnline = false;
  jest.useFakeTimers();
  const told = port.allow(new AbortController().signal).catch(() => "not saved");
  await jest.advanceTimersByTimeAsync(6_000);
  expect(await told).toBe("not saved");
  expect(kept.size).toBe(1);
  mockOnline = true;
  flush();
  await jest.advanceTimersByTimeAsync(10);
  expect(mockYes.ana).toBe(false);
  expect(await port.allowed()).toBe(false);
});

test("a yes that saved is kept, over a no from before it", async () => {
  mockYes.ana = true;
  await start();
  mockOnline = false;
  await press("dictation-consent-switch");
  expect(await port.allowed()).toBe(false);
  // Neither no ever arrives, so only the yes can clear what the phone kept.
  mockLine = [];
  mockOnline = true;
  expect(kept.size).toBe(1);
  await port.allow(new AbortController().signal);
  expect(kept.size).toBe(0);
  expect(await port.allowed()).toBe(true);
  await start();
  expect(await port.allowed()).toBe(true);
});

test("an older no that lands doesn't clear a newer one", async () => {
  mockYes.ana = true;
  await start();
  mockOnline = false;
  await press("dictation-consent-switch");
  await port.allowed();
  const gone = new AbortController();
  void port.allow(gone.signal);
  await settle();
  gone.abort();
  await settle();
  // The first no and the yes arrive; the last no doesn't.
  const last = mockLine.pop()!;
  mockLine.splice(0).forEach((go) => go());
  await settle();
  expect(mockYes.ana).toBe(true);
  expect(await port.allowed()).toBe(false);
  last();
  await settle();
  expect(mockYes.ana).toBe(false);
});

test("a phone that can't read its own answer opens nothing", async () => {
  mockYes.ana = true;
  unreadable = true;
  await start();
  await expect(port.allowed()).rejects.toThrow();
  unreadable = false;
  expect(await port.allowed()).toBe(true);
});

test("another account's yes is its own", async () => {
  mockYes.ana = true;
  mockYes.bo = true;
  await start();
  mockOnline = false;
  await press("dictation-consent-switch");
  mockWho = "bo";
  await start();
  expect(await port.allowed()).toBe(true);
  mockWho = "ana";
  await start();
  expect(await port.allowed()).toBe(false);
});
