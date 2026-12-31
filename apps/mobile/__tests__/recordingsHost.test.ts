/**
 * @jest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { CLOUD_TRANSCRIPTION_CONSENT_VERSION } from "@context/shared";

/**
 * Recording is Context's own service (`features/recordings`): it works with no Meetings on the screen, nothing it is
 * made of comes from Meetings, and nothing outside it can hold the audio.
 */

let mockAnswer: unknown;
let mockReachability = "online";
const mockClient = { action: async () => ({ segments: [] }), mutation: async () => null };
jest.mock("convex/react", () => ({ useConvex: () => mockClient, useQuery: (_: unknown, args: unknown) => (args === "skip" ? undefined : mockAnswer) }));
jest.mock("../features/offline/reachability", () => ({ useReachability: () => mockReachability }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { useRecordingsHost } = require("../features/recordings/useRecordingsHost") as typeof import("../features/recordings/useRecordingsHost");
const { cloudTranscriptionAllowed, resolveCloudTranscriber, setTranscriptionConsent } = require("../features/recordings/transcriber") as typeof import("../features/recordings/transcriber");
const { captureOffline } = require("../features/recordings/connectivity") as typeof import("../features/recordings/connectivity");
const { microphoneInUse, onMicrophoneInUse, setMicrophoneInUse } = require("../features/recordings/microphoneInUse") as typeof import("../features/recordings/microphoneInUse");
const { setWithdrawalStore } = require("../features/recordings/transcriptionWithdrawal") as typeof import("../features/recordings/transcriptionWithdrawal");
/* eslint-enable @typescript-eslint/no-require-imports */

const YES = { allowed: true, currentVersion: CLOUD_TRANSCRIPTION_CONSENT_VERSION, account: "user_one" };
let kept: Map<string, string>;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mockAnswer = YES;
  mockReachability = "online";
  kept = new Map();
  setWithdrawalStore({
    get: async (key) => kept.get(key) ?? null,
    set: async (key, value) => void kept.set(key, value),
    remove: async (key) => void kept.delete(key),
  });
});
afterEach(() => setWithdrawalStore(null));

async function mountHost(signedIn = true) {
  const root = createRoot(document.createElement("div"));
  const Host = ({ signedIn }: { signedIn: boolean }) => {
    useRecordingsHost(signedIn);
    return null;
  };
  const show = async (signedIn: boolean) => act(async () => root.render(createElement(Host, { signedIn })));
  await show(signedIn);
  return { show, leave: () => act(() => root.unmount()) };
}

describe("with no Meetings mounted", () => {
  test("a yes on the account lets audio go to the cloud, and leaving stops it", async () => {
    const host = await mountHost();
    expect(resolveCloudTranscriber()?.transcribesAt).toBe("cloud");
    host.leave();
    expect(cloudTranscriptionAllowed()).toBe(false);
    // Nor is the last account's client there for the next account's yes.
    setTranscriptionConsent(CLOUD_TRANSCRIPTION_CONSENT_VERSION);
    expect(resolveCloudTranscriber()).toBeNull();
    setTranscriptionConsent(null);
  });

  test.each([
    ["the answer is still loading", undefined],
    ["nobody is signed in on the server", null],
    ["the account said no", { ...YES, allowed: false }],
    ["the yes was to words this build does not show", { ...YES, currentVersion: CLOUD_TRANSCRIPTION_CONSENT_VERSION + 1 }],
  ])("nothing may go while %s", async (_, answer) => {
    mockAnswer = answer;
    const host = await mountHost();
    expect(resolveCloudTranscriber()).toBeNull();
    host.leave();
  });

  test("nothing may go before the app knows who is signed in", async () => {
    const host = await mountHost(false);
    expect(resolveCloudTranscriber()).toBeNull();
    host.leave();
  });

  test("a Turn off kept by an older version of the app still holds, under the same name", async () => {
    kept.set("context.transcription.withdrawnHere:user_one", "1798703940143");
    const host = await mountHost();
    expect(resolveCloudTranscriber()).toBeNull();
    host.leave();
  });

  test("a lost network is known here", async () => {
    const host = await mountHost();
    expect(captureOffline()).toBe(false);
    mockReachability = "offline";
    await host.show(true);
    expect(captureOffline()).toBe(true);
    mockReachability = "online";
    await host.show(true);
    expect(captureOffline()).toBe(false);
    host.leave();
  });
});

const APP = join(__dirname, "..");
const RECORDINGS = join(APP, "features", "recordings");
const CAPTURE = join(APP, "features", "meetings", "capture");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return ["node_modules", "__tests__", "dist", "web-build"].includes(entry.name) ? [] : sources(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

/** Everything a file imports from this app, as a path from the app's folder. */
function imports(file: string): string[] {
  const found = [...readFileSync(file, "utf8").matchAll(/(?:from\s+|import\(|import\s+|require\()["']([^"']+)["']/g)];
  return found.map(([, path]) => (path!.startsWith(".") ? relative(APP, resolve(dirname(file), path!)) : path!.replace(/^@\//, "")));
}

describe("what may import what", () => {
  test("recording takes nothing from Meetings", () => {
    const reaches = sources(RECORDINGS).flatMap((file) => imports(file).filter((path) => /^(features\/meetings|@context\/meetings)/.test(path)));
    expect(reaches).toEqual([]);
  });

  /** `destination` is a type, for where a note goes. The rest is sign-out clearing Meetings' own store. Shorter, never longer. */
  test("dictation, sign-out and the transcription settings take no recording from Meetings", () => {
    const files = [
      ...sources(join(APP, "features", "voice")),
      ...sources(join(APP, "features", "offline")),
      join(APP, "features/console/settings/panels/CloudTranscriptionSettings.tsx"),
      join(APP, "features/console/settings/panels/DictationSettings.tsx"),
    ];
    const reaches = new Set(files.flatMap((file) => imports(file).filter((path) => path.startsWith("features/meetings"))));
    expect([...reaches].sort()).toEqual([
      "features/meetings/controller",
      "features/meetings/destination",
      "features/meetings/gateway",
      "features/meetings/keys",
      "features/meetings/local",
      "features/meetings/unsaved",
    ]);
  });
});

describe("one microphone", () => {
  test("it is free again only when everyone has given it back, and saying it twice is one say", () => {
    const heard: boolean[] = [];
    const off = onMicrophoneInUse(() => heard.push(microphoneInUse()));
    setMicrophoneInUse("meetings", true);
    setMicrophoneInUse("meetings", true);
    setMicrophoneInUse("another app", true);
    setMicrophoneInUse("meetings", false);
    setMicrophoneInUse("another app", false);
    off();
    expect(heard).toEqual([true, true, true, false]);
    expect(microphoneInUse()).toBe(false);
  });
});

const HOLDS_AUDIO = ["setTranscriber", "fakeTranscriber", "audioSpool", "setAudioSpool", "memorySpool", "deviceSpool", "claimChunk", "appRecorder"];

describe("nothing outside recording can hold the audio", () => {
  /** The spool reads kept audio back, and a transcriber is handed every chunk's bytes. A test reaches them by path. */
  /* eslint-disable @typescript-eslint/no-require-imports */
  test("recording's front door offers counts, words and a way to forget, never the bytes", () => {
    const door = Object.keys(require("../features/recordings") as object);
    expect(door).toEqual(expect.arrayContaining([
      "setTranscriptionClient", "spooledAudioCounts", "drainSpooledAudio", "forgetSpooledAudio", "forgetMeetingAudio",
    ]));
    for (const name of [...HOLDS_AUDIO, "recordingsFor"]) expect(door).not.toContain(name);
  });

  test("Meetings' own door hands on nothing that records, sends or deletes", () => {
    const door = Object.keys(require("../features/meetings/capture") as object);
    for (const name of [...HOLDS_AUDIO, "createRecorderFor", "drainSpooledAudio", "forgetSpooledAudio", "forgetMeetingAudio",
      "setTranscriptionClient", "setTranscriptionConsent"]) expect(door).not.toContain(name);
  });

  /* eslint-enable @typescript-eslint/no-require-imports */

  /** Meetings' older recorders, which nothing reaches, go round the door until they are deleted. */
  test("no other file goes round the front door", () => {
    const open = ["features/recordings", "features/recordings/useRecordingsHost", "features/recordings/useTranscriptionConsent",
      "features/recordings/TranscriptionConsent", "features/recordings/transcriptionWithdrawal"];
    const offenders = sources(APP)
      .filter((file) => !file.startsWith(RECORDINGS) && !file.startsWith(CAPTURE))
      .flatMap((file) => imports(file)
        .filter((path) => (path.startsWith("features/recordings") && !open.includes(path)) || path.startsWith("features/meetings/capture/"))
        .map((path) => `${relative(APP, file)} -> ${path}`));
    // The one line that asks for Meetings' own.
    expect(offenders).toEqual(["features/meetings/recordings.ts -> features/recordings/recordingsFor"]);
  });

  /**
   * Meetings records through `@context/sdk/recordings` and nothing else. What is left asks a browser's name, for screens
   * that are being replaced. Shorter, never longer.
   */
  test("Meetings reaches recording only through what it is offered", () => {
    const meetings = join(APP, "features", "meetings");
    const reaches = [...sources(meetings), ...sources(join(APP, "../../packages/meetings/screens"))]
      .filter((file) => !file.startsWith(CAPTURE) && file !== join(meetings, "recordings.ts"))
      .flatMap((file) => imports(file)
        .filter((path) => /^(features\/recordings|features\/meetings\/capture|@context\/recordings)(\/|$)/.test(path))
        .map((path) => `${relative(APP, file)} -> ${path}`));
    expect(reaches.sort()).toEqual([
      "features/meetings/components/CallAudioPrimer.tsx -> features/meetings/capture",
      "features/meetings/components/CallAudioWarning.tsx -> features/meetings/capture",
      "features/meetings/index.ts -> features/meetings/capture",
      "features/meetings/screensHost.ts -> features/meetings/capture",
    ]);
  });
});
