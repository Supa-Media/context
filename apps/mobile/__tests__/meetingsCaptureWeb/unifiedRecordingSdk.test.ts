/** @jest-environment jsdom */
import { replayLocalQueue } from "../../features/meetings/controller/localQueue";
import { currentTypingEpoch } from "../../features/offline/epoch";
import { afterEach, beforeEach, expect, test } from "@jest/globals";
import { fakeDesktopBridge } from "@context/desktop-bridge/fake";
import { createRecordings } from "@context/sdk/recordings";
import { appRecorder } from "../../features/recordings/appRecorder";
import { setTranscriptionConsent } from "../../features/recordings/transcriber";
import { setCurrentAccount } from "../../features/offline/account";
import { memorySpool, setAudioSpool } from "../../features/recordings/spool";
import { recordings } from "../../features/meetings/recordings";
import { MeetingsController } from "../../features/meetings/controller";
import { fakeGateway } from "../../features/meetings/fakeGateway";
import { memoryStore } from "../../features/offline/memory";
import { installSharing, FakeStream, FakeTrack, advance, harness, resetWebBrowser, teardownWebBrowser, webState } from "./fixtures";

const id = "mtg_aaaaaaaaaaaaaaaaaaaa";
const scope = { ownerId: "alice", workspaceId: "work", isCurrent: () => true };
const shell = () => {
  const host = fakeDesktopBridge({ capabilities: { mic: true, localSpeech: true, systemAudio: true },
    started: { transcribesAt: "device" } });
  Object.defineProperty(globalThis, "desktop", { configurable: true, value: host.bridge });
  return host;
};
beforeEach(() => {
  resetWebBrowser();
  setCurrentAccount("alice");
  setAudioSpool(memorySpool());
});
afterEach(() => {
  Reflect.deleteProperty(globalThis, "desktop");
  teardownWebBrowser();
  setCurrentAccount(null);
});

test("one factory selects the shell over an available browser without opening a browser mic", async () => {
  const host = shell();
  const recordings = await createRecordings(scope);
  const session = await recordings.start({ sources: ["microphone"], locale: "en", transcription: { mode: "local-only" } });
  expect(session.id).toMatch(/^rec_[0-9a-f]{32}$/);
  expect(host.lastStart).toEqual({ sessionId: session.id, mic: true, systemAudio: false, localSpeech: true });
  await session.pause();
  await session.resume();
  await session.stop();
  expect(webState.instances).toHaveLength(0);
});

test("the production Meetings adapter waits for the shell's last words and the note receipt", async () => {
  const host = shell();
  const recorder = await appRecorder("work");
  const heard: string[] = [];
  recorder.onSegment(row => heard.push(row.text));
  await recorder.start({ sessionId: id, systemAudio: true, persistTranscript: async () => { heard.push("saved"); } });
  expect(host.lastStart?.sessionId).toBe(id);
  host.emitSegment({ id: id + "-mic-0-s000", startMs: 0, endMs: 200, channel: "mic", text: "hello", speaker: null, confidence: null });
  await recorder.stop();
  expect(heard).toEqual(["hello", "saved"]);
  expect(webState.instances).toHaveLength(0);
});

test("the same production adapter in a tab keeps a failed note write for recovery", async () => {
  const { transcriber } = await harness();
  const spool = memorySpool();
  setAudioSpool(spool);
  transcriber.answerWith([{ id: id + "-0-2", startMs: 0, endMs: 100, text: "test", channel: "mic", speaker: null, confidence: null }]);
  const recorder = await appRecorder("work");
  const heard: string[] = [];
  recorder.onSegment(row => heard.push(row.id));
  await recorder.start({ sessionId: id, systemAudio: false, persistTranscript: async () => { throw Error("disk"); } });
  await advance(4100);
  // A replay delivers the original Convex id, including gaps for blank rows.
  expect(heard).toEqual([id + "-0-2"]);
  expect(spool.list()).toHaveLength(1);
  await recorder.stop();
  await recorder.drain?.();
  expect(spool.list()).toHaveLength(2);
});

test("Mac confirms an attached local segment only after the editor write succeeds", async () => {
  const host = shell();
  const order: string[] = [];
  Object.defineProperty(globalThis, "desktop", { configurable: true, value: Object.freeze({
    ...host.bridge,
    async recordingQueue(_id: string, action: string, chunk: string) { order.push(action + "-" + chunk); },
  }) });
  const recorder = await appRecorder("work");
  recorder.onSegment(row => order.push(row.text));
  await recorder.start({ sessionId: id, systemAudio: false, persistTranscript: async () => {
    order.push("write");
    if (order.includes("second")) throw Error("Writer offline");
  } });
  expect(host.lastStart?.receipts).toBe(true);
  for (const [index, text] of ["first", "second"].entries()) {
    host.emitSegment({ id: id + "-mic-" + index + "-s000", startMs: 0, endMs: 200, channel: "mic", text, speaker: null, confidence: null });
  }
  await recorder.stop();
  expect(order).toEqual(["first", "write", "confirm-" + id + "-mic-0", "second", "write"]);
});

test("ending before a delayed microphone grant immediately releases the late stream", async () => {
  await harness();
  const recorder = await appRecorder("work");
  let grant!: (stream: FakeStream) => void;
  const waiting = new Promise<FakeStream>(resolve => { grant = resolve; });
  Object.defineProperty(navigator.mediaDevices, "getUserMedia", { configurable: true, value: () => waiting });
  const start = recorder.start({ sessionId: id, systemAudio: false });
  await recorder.stop();
  const mic = new FakeTrack();
  grant(new FakeStream([mic]));
  await start;
  expect(mic.stopped).toBe(true);
  expect(recorder.state).toBe("stopped");
});

test("a cloud clip has no per-row confirmation when the page fails on its last row", async () => {
  await harness();
  const host = fakeDesktopBridge({ capabilities: { mic: true, localSpeech: false },
    started: { transcribesAt: "cloud" } });
  const actions: string[] = [];
  Object.defineProperty(globalThis, "desktop", { configurable: true, value: Object.freeze({
    ...host.bridge,
    async recordingQueue(_id: string, action: string) { actions.push(action); },
  }) });
  const recorder = await appRecorder("work");
  const heard: string[] = [];
  recorder.onSegment(row => heard.push(row.text));
  await recorder.start({ sessionId: id, systemAudio: false, persistTranscript: async () => {
    if (heard.length === 2) throw Error("disk full");
  } });
  for (const [index, text] of ["first", "last"].entries()) {
    host.emitSegment({ id: id + "-mic-0-s00" + index, startMs: 0, endMs: 200, channel: "mic", text, speaker: null, confidence: null });
  }
  await recorder.stop();
  expect(heard).toEqual(["first", "last"]);
  expect(actions).toEqual([]);
});

test("withdrawal stops an active SDK mic before a later allowance can upload more", async () => {
  const { transcriber } = await harness();
  const recorder = await appRecorder("work");
  await recorder.start({ sessionId: id, systemAudio: false, persistTranscript: async () => {} });
  await advance(500);
  setTranscriptionConsent(null, true);
  await advance(5000);
  expect(webState.tracks[0]?.readyState).toBe("ended");
  expect(transcriber.chunks).toHaveLength(0);
  await recorder.stop();
});

test("a visitor's final words arrive before stop returns to the empty check", async () => {
  const { transcriber } = await harness();
  transcriber.answerWith([{ id: id + "-0-0", startMs: 0, endMs: 100, text: "hello", channel: "mic", speaker: null, confidence: null }]);
  const recorder = await appRecorder("work", "visitor");
  const rows: string[] = [];
  recorder.onSegment(row => rows.push(row.text));
  await recorder.start({ sessionId: id, systemAudio: false });
  await advance(1800);
  const done = recorder.stop();
  await advance(100);
  await done;
  expect(rows).toEqual(["hello"]);
});

test("the Mac binds a private queue before capture and readdresses live words to its own note", async () => {
  const host = shell();
  await harness(); // consent starts enabled
  const confirmed: string[] = [];
  Object.defineProperty(globalThis, "desktop", { configurable: true, value: Object.freeze({
    ...host.bridge,
    async recordingQueue(key: string, action: string, chunk: string) {
      confirmed.push(key + ":" + action + ":" + chunk);
    },
  }) });
  const recorder = await appRecorder("work");
  const spoken: string[] = [];
  recorder.onSegment(row => spoken.push(row.id));
  let queue = "";
  await recorder.start({ sessionId: id, systemAudio: false,
    bindLocalQueue: async key => {
      expect(host.lastStart).toBeFalsy();
      queue = key;
    }, persistTranscript: async () => {},
  });
  expect(queue).toMatch(/^rec_[a-f0-9]{32}$/);
  expect(host.lastStart?.sessionId).toBe(queue);
  setTranscriptionConsent(null, true); // Must not discard local Apple speech.
  host.emitSegment({ id: queue + "-mic-0-s000", startMs: 0, endMs: 200, channel: "mic", text: "hello", speaker: null, confidence: null });
  await recorder.stop();
  expect(spoken).toEqual([id + "-mic-0-s000"]);
  expect(confirmed).toEqual([queue + ":confirm:" + queue + "-mic-0"]);
});

test("a recovered local clip waits for a durable save in the original workspace", async () => {
  const key = "rec_" + "9".repeat(32);
  const host = shell();
  const calls: string[] = [];
  let done = false;
  Object.defineProperty(globalThis, "desktop", { configurable: true, value: Object.freeze({
    ...host.bridge,
    async recordingQueue(handle: string, action: string) {
      expect(handle).toBe(key);
      calls.push(action);
      if (action === "confirm") done = true;
      return done ? null : { id: key + "-mic-1-s000", startMs: 50, endMs: 150, channel: "mic", text: "tail", speaker: null, confidence: null };
    },
  }) });
  const target = { workspaceId: "work", localQueue: key, session: { id, state: "finalizing", transcript: [] } };
  let ready = false;
  const controller = {
    config: { workspaceId: "elsewhere", store: { durable: true } }, epoch: currentTypingEpoch(),
    find: () => target, put: () => calls.push("put"),
    apply: (_: string, event: {segments: never[]}) => { target.session.transcript = event.segments; },
    async persistNow() { calls.push("save"); if (!ready) throw Error("disk"); },
  };
  const replay = () => replayLocalQueue(controller as never, target as never);
  await expect(replay()).rejects.toThrow("Meeting changed");
  expect(calls).toEqual([]);
  controller.config.workspaceId = "work";
  await expect(replay()).rejects.toThrow("disk");
  expect(calls).toEqual(["next", "save"]);
  ready = true;
  await replay();
  expect(calls).toEqual(["next", "save", "next", "save", "confirm", "next", "put"]);
  expect(target.session.transcript).toMatchObject([{ id: id + "-mic-1-s000", text: "tail" }]);
});

test("a consent query becoming unavailable keeps uncommitted audio", async () => {
  await harness();
  const spool = memorySpool();
  setAudioSpool(spool);
  const recorder = await appRecorder("work");
  await recorder.start({ sessionId: id, systemAudio: false });
  await advance(4200);
  expect(spool.list().length).toBeGreaterThan(0);
  setTranscriptionConsent(null);
  await advance(500);
  await recorder.stop();
  expect(spool.list().length).toBeGreaterThan(0);
  expect(webState.tracks[0]?.readyState).toBe("ended");
});

test("losing a mic releases shared audio before displaying the typed-only warning", async () => {
  await harness();
  installSharing();
  const recorder = await appRecorder("work");
  const stopped: boolean[] = [];
  recorder.onError(error => {
    if (!error.recoverable) stopped.push(webState.displayTracks.every(track => track.stopped));
  });
  await recorder.start({ sessionId: id, systemAudio: true, persistTranscript: async () => {} });
  expect(webState.displayTracks.some(track => !track.stopped)).toBe(true);
  webState.tracks[0]!.end();
  await advance(500);
  expect(stopped).toEqual([true]);
  await recorder.stop();
});

test("a visitor can retry the held final slice without touching signed-in storage", async () => {
  const { transcriber } = await harness();
  const recorder = await recordings.recorder("work", "visitor");
  recorder.onSegment(() => {});
  await recorder.start({ sessionId: id, systemAudio: false });
  await advance(1800);
  const done = recorder.stop();
  await advance(100);
  await done;
  expect(recordings.unsent.counts(recorder)[id]?.waiting).toBe(1);
  expect(recordings.unsent.counts()[id]).toBeUndefined();
  transcriber.answerWith([{ id: id + "-0-0", startMs: 0, endMs: 100, text: "retry", channel: "mic", speaker: null, confidence: null }]);
  const heard: string[] = [];
  await recordings.unsent.send({ recorder, mine: () => true, owns: key => key === id,
    markCloud: async () => {}, deliver: async (_, rows) => { heard.push(...rows.map(r => r.text)); } });
  expect(heard).toEqual(["retry"]);
  expect(recordings.unsent.counts(recorder)[id]).toBeUndefined();
});

test("in the signed-out demo, words the cloud was late with still reach the meeting", async () => {
  const { transcriber } = await harness();
  setCurrentAccount(null);
  const controller = new MeetingsController();
  await controller.configure({
    workspaceId: "home", store: memoryStore(), visitor: true, gateway: fakeGateway(),
    recorder: await recordings.recorder("home", "visitor"), device: { platform: "web", appVersion: undefined },
  });
  const meeting = await controller.start({ title: "Demo", source: { kind: "unknown" }, attendees: [] });
  await advance(1800);
  const ending = controller.end();
  await advance(500);
  await ending;
  const now = () => controller.getSnapshot();
  expect(now().audio[meeting]?.waiting).toBe(1);
  transcriber.answerWith([{ id: `${meeting}-0-0`, startMs: 0, endMs: 100, text: "late words", channel: "mic", speaker: null, confidence: null }]);
  await controller.drainAudio();
  expect(now().records[0]!.session.transcript.map((row) => row.text)).toEqual(["late words"]);
  expect(now().audio[meeting]).toBeUndefined();
  controller.reset();
});

test("desktop streams intensity and replaceable speech only for the active take", async () => {
  const host = shell();
  Object.defineProperty(globalThis, "desktop", { configurable: true, value: Object.freeze({
    ...host.bridge, recordingPreview: async () => ({ mic: "hello", system: "" }),
  }) });
  const levels: number[] = [], words: string[] = [];
  const service = await createRecordings({ ...scope, onIntensity: sample => levels.push(sample.mic ?? 0) });
  const take = await service.start({ sources: ["microphone"], locale: "en", transcription: { mode: "local-only" } });
  take.subscribe(event => { if (event.type === "partial") words.push(event.text); });
  host.emitLevel({ mic: 0.75, systemAudio: 0 });
  await advance(500);
  expect(levels).toEqual([0.75]);
  expect(words).toEqual(["hello"]);
  await take.pause();
  host.emitLevel({ mic: 1, systemAudio: 0 });
  await advance(500);
  expect(words.at(-1)).toBe("");
  expect(levels.at(-1)).toBe(0);
  await take.stop();
  host.emitLevel({ mic: 1, systemAudio: 0 });
  expect(levels.at(-1)).toBe(0);
});

test("a broken level consumer cannot prevent closing the mic", async () => {
  const host = shell();
  const sdk = await createRecordings({ ...scope, onLevel() { throw Error("bad meter"); } });
  const take = await sdk.start({ sources: ["microphone"], locale: "en", transcription: { mode: "local-only" } });
  host.emitLevel({ mic: 1, systemAudio: 0 });
  expect((await take.stop()).capture).toBe("stopped");
});

test("a loud remote participant never relabels a native mic transcript", async () => {
  const host = shell();
  const recorder = await appRecorder("work");
  const sources: string[] = [];
  recorder.onSegment(row => sources.push(row.channel));
  await recorder.start({ sessionId: id, systemAudio: true, persistTranscript: async () => {} });
  for (let i = 0; i < 5; i++) {
    host.emitLevel({ mic: 0.1, systemAudio: 1 });
    await advance(100);
  }
  host.emitSegment({ id: id + "-mic-0-s000", startMs: 0, endMs: 500, channel: "mic", text: "hello", speaker: null, confidence: null });
  await recorder.stop();
  expect(sources).toEqual(["mic"]);
});
