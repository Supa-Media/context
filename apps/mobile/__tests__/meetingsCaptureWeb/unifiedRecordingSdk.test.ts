/** @jest-environment jsdom */
import { afterEach, beforeEach, expect, test } from "@jest/globals";
import { fakeDesktopBridge } from "@context/desktop-bridge/fake";
import { createRecordings } from "@context/sdk/recordings";
import { createRecorderFor } from "../../features/meetings/capture";
import { setCurrentAccount } from "../../features/offline/account";
import { memorySpool, setAudioSpool } from "../../features/meetings/capture/spool";
import { FakeStream, FakeTrack, advance, harness, resetWebBrowser, teardownWebBrowser, webState } from "./fixtures";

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
  const recorder = await createRecorderFor("work");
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
  const { transcriber } = harness();
  const spool = memorySpool();
  setAudioSpool(spool);
  transcriber.answerWith([{ id: "test", startMs: 0, endMs: 100, text: "test", channel: "mic", speaker: null, confidence: null }]);
  const recorder = await createRecorderFor("work");
  const heard: string[] = [];
  recorder.onSegment(row => heard.push(row.id));
  await recorder.start({ sessionId: id, systemAudio: false, persistTranscript: async () => { throw Error("disk"); } });
  await advance(4100);
  expect(heard).toEqual([id + "-0-s000"]);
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
  const recorder = await createRecorderFor("work");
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
  harness();
  const recorder = await createRecorderFor("work");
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
