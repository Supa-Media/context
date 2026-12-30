import { deviceStorage, trackId } from "@context/recordings/storage";
import { createRecordingSDK } from "@context/recordings";
import { fakeDesktopBridge } from "@context/desktop-bridge/fake";
import { createRecordings } from "@context/sdk/recordings";
import { IDBFactory } from "fake-indexeddb";
import { createBrowserStorage } from "@context/recordings/browser";
import type { Recording } from "@context/recordings";
import { beforeEach, expect, test } from "@jest/globals";

const scope = { ownerId: "a", workspaceId: "w", isCurrent: () => true };
const recording: Recording = { ownerId: "a", workspaceId: "w",
  id: "00000000-0000-4000-8000-000000000001", durationMs: 0, capture: "recording",
  sources: ["microphone"], locale: "en", startedAt: new Date().toISOString(),
  policy: { mode: "local-only" }, retention: "until-transcribed", transcription: "running" };
const position = { source: "microphone" as const, sequence: 0, startMs: 0 };

beforeEach(() => { Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: new IDBFactory() }); });

test("unsealed speech recovers in the original workspace and a durable receipt prevents replay", async () => {
  const first = createBrowserStorage(scope);
  await first.begin(recording);
  await first.checkpoint(recording, position, 0, new Uint8Array(3200));
  await first.checkpoint(recording, position, 1, new Uint8Array(3200));
  expect(await first.pending()).toEqual([]);
  expect(await createBrowserStorage({ ...scope, workspaceId: "other" }).pending()).toEqual([]);
  const next = createBrowserStorage(scope);
  // A second tab may not claim a still-growing checkpoint.
  expect(await next.pending()).toEqual([]);
  // Simulate renderer death. Release resources without a stop receipt.
  first.interrupted!(recording.id);
  const pending = await next.pending();
  expect(pending[0]?.chunks[0]?.endMs).toEqual(200);
  const recordingId = recording.id;
  const chunkId = recordingId + "-microphone-0";
  expect(Buffer.from(await next.readBase64({ recordingId, ...position }), "base64")).toHaveLength(6444);
  await next.commit({ recordingId, chunkId, segments: [{ recordingId, chunkId, id: chunkId + "-s000",
    ...position, endMs: 200, engine: "device", text: "hello" }] });
  const reopened = createBrowserStorage(scope);
  expect(await reopened.pending()).toEqual([]);
  expect((await reopened.transcript(recordingId))[0]?.text).toEqual("hello");
  await expect(reopened.readBase64({ recordingId, ...position })).rejects.toThrow();
});

test("a sealed slice supersedes its checkpoints, then discard clears the recording", async () => {
  const first = createBrowserStorage(scope);
  await first.begin(recording);
  await first.checkpoint(recording, position, 0, new Uint8Array(3200));
  expect(await createBrowserStorage(scope).pending()).toEqual([]);
  await first.save(recording, { ...position, endMs: 900, mimeType: "audio/webm" }, new Blob(["speech"]));
  await first.finish({ ...recording, capture: "stopped" });
  const next = createBrowserStorage(scope);
  const pending = await next.pending();
  expect(pending[0]?.chunks).toHaveLength(1);
  expect(pending[0]?.chunks[0]?.endMs).toBe(900);
  await next.discard(recording);
  expect(await createBrowserStorage(scope).pending()).toEqual([]);
});

test("the desktop SDK recovers only this workspace and confirms after a durable receipt", async () => {
  const host = fakeDesktopBridge({ capabilities: { mic: true, localSpeech: true },
    started: { transcribesAt: "device" }, summary: { audioWaiting: 1, durationMs: 500 } });
  let pending = true, attempts = 0;
  const actions: string[] = [];
  const bridge = Object.freeze({
    ...host.bridge,
    async recordingQueue(id: string, action: string, chunk?: string) {
      actions.push(action);
      if (action === "confirm") {
        expect(chunk).toBe(id + "-mic-0");
        const reader = await createRecordings(scope);
        expect((await reader.transcript(id))[0]?.text).toBe("recovered");
        if (++attempts === 1) throw Error("Renderer interrupted before confirmation");
        pending = false;
      }
      return pending ? { id: id + "-mic-0-s000", text: attempts ? "" : "recovered", channel: "mic", startMs: 0, endMs: 500 } : null;
    },
  });
  Object.defineProperty(globalThis, "desktop", { configurable: true, value: bridge });
  try {
    const first = await createRecordings(scope);
    const take = await first.start({ sources: ["microphone"], locale: "en", transcription: { mode: "local-only" } });
    expect((await take.stop()).transcription).toBe("blocked");
    expect(await (await createRecordings({ ...scope, workspaceId: "other" })).recover()).toEqual([]);
    const next = await createRecordings(scope);
    const [replayed] = await next.recover();
    expect(replayed).toMatchObject({ id: take.id, durationMs: 500, transcription: "complete" });
    expect(await next.recover()).toEqual([]);
    expect(actions).toEqual(["next", "confirm", "next", "confirm", "next"]);
    expect((await next.transcript(take.id))[0]?.text).toBe("recovered");
  } finally { Reflect.deleteProperty(globalThis, "desktop"); }
});

test.each(["wrong", "blank"])("desktop refuses a %s attachment receipt", async kind => {
  const host = fakeDesktopBridge({ capabilities: { mic: true, localSpeech: true },
    started: { transcribesAt: "device" } });
  let confirmed = false;
  const bridge = Object.freeze({ ...host.bridge, async recordingQueue() { confirmed = true; return null; } });
  Object.defineProperty(globalThis, "desktop", { configurable: true, value: bridge });
  try {
    const sdk = await createRecordings({ ...scope, attachment: {
      id: () => "mtg_" + "a".repeat(20), epoch: 1, claim: () => true, release() {},
      spool: { list: () => [], keep: () => null, async read() { return ""; }, confirm() {},
        forgetMeeting() {}, moveAccount() {}, forgetAll: () => ({ left: 0 }) },
      async commit({ chunkId }) {
        return kind === "wrong" ? { chunkId: "stale", revision: "a" } : { chunkId, revision: " " };
      },
    } });
    const take = await sdk.start({ sources: ["microphone"], locale: "en", transcription: { mode: "local-only" } });
    host.emitSegment({ id: take.id + "-mic-0-s000", startMs: 0, endMs: 10, text: "hello",
      channel: "mic", speaker: null, confidence: null });
    expect((await take.stop()).transcription).toBe("blocked");
    expect(confirmed).toBe(false);
  } finally { Reflect.deleteProperty(globalThis, "desktop"); }
});

test.each(["stop", "discard"] as const)("queued words at %s belong only to the active subscriber", async action => {
  const host = fakeDesktopBridge({ capabilities: { mic: true, localSpeech: true },
    started: { transcribesAt: "device" }, summary: { sessionId: "previous", audioWaiting: 0 } });
  const actions: string[] = [];
  const bridge = Object.freeze({ ...host.bridge, async recordingQueue(id: string, op: string) {
    actions.push(op);
    if (op === "next" && actions.length === 1) {
      return { id: id + "-mic-0-s000", text: "tail", channel: "mic", startMs: 0, endMs: 50 };
    }
    return null;
  } });
  Object.defineProperty(globalThis, "desktop", { configurable: true, value: bridge });
  try {
    const sdk = await createRecordings(scope);
    const take = await sdk.start({ sources: ["microphone"], locale: "en", transcription: { mode: "local-only" } });
    const heard: string[] = [];
    take.subscribe(event => { if (event.type === "saved") heard.push(...event.segments.map(row => row.text)); });
    await take[action]();
    expect(heard).toEqual(action === "stop" ? ["tail"] : []);
    expect(actions).toEqual(action === "stop" ? ["next", "confirm", "next"] : ["discard"]);
  } finally { Reflect.deleteProperty(globalThis, "desktop"); }
});

test("a live segment arriving during the last queue read is published once", async () => {
  const host = fakeDesktopBridge({ capabilities: { mic: true, localSpeech: true },
    started: { transcribesAt: "device" }, summary: { audioWaiting: 1 } });
  let pending = true, confirms = 0, events = 0;
  let drain = async () => {};
  const bridge = Object.freeze({ ...host.bridge, async recordingQueue(id: string, op: string) {
    if (op === "confirm") confirms++;
    if (op !== "next" || !pending) return null;
    pending = false;
    const row = { id: id + "-mic-0-s000", text: "once", channel: "mic" as const, startMs: 0,
      endMs: 50, speaker: null, confidence: null };
    host.emitSegment(row);
    await drain();
    return { ...row, text: "" };
  } });
  Object.defineProperty(globalThis, "desktop", { configurable: true, value: bridge });
  try {
    const sdk = await createRecordings(scope);
    const take = await sdk.start({ sources: ["microphone"], locale: "en", transcription: { mode: "local-only" } });
    drain = () => take.drain();
    const heard: string[] = [];
    take.subscribe(event => { if (event.type === "saved") heard.push(...event.segments.map(row => row.text)); });
    take.subscribe(event => { if (event.type === "saved") events++; });
    await take.stop();
    expect(heard).toEqual(["once"]);
    expect([events, confirms]).toEqual([1, 1]);
  } finally { Reflect.deleteProperty(globalThis, "desktop"); }
});

test.each([false, true])("recovery remains independent when a duration write fails: %s", async refuse => {
  const second = { ...recording, id: recording.id.slice(0, -1) + "2" };
  const records = [recording, second];
  const docs = new Map(records.map(r => [r.id, JSON.stringify(r)]));
  const files = records.map(r => ({ meetingId: trackId(r.id, "microphone"), index: 0, chunkId: r.id + "-0",
    durationMs: 3000, offsetMs: 0, key: r.id, account: "a", mimeType: "audio/wav" }));
  const store = deviceStorage(scope, {
    interruptedWavs: () => [trackId(recording.id, "microphone")], list: () => files,
    async read() { return ""; }, confirm(row) { files.splice(files.findIndex(f => f.key === row.key), 1); },
    keep: () => null, forgetMeeting() {}, moveAccount() {}, forgetAll: () => ({ left: 0 }),
  }, {
    async get(key) { return docs.get(key); }, async keys() { return [...docs.keys()]; },
    async put(key, value) {
      if (refuse && key.startsWith("span-" + recording.id + "-")) throw Error("Disk full");
      docs.set(key, value);
    }, async remove(key) { docs.delete(key); },
  });
  const sdk = createRecordingSDK({ ...store, newId: () => "", async prepare() { return "ready"; },
    async open() { throw Error("no capture"); }, async local() { return [{ text: "words" }]; } });
  expect((await sdk.recover()).map(r => r.transcription)).toEqual(["blocked", "complete"]);
  // A v1 client spreads the stored array directly into its transcript.
  const legacy = [...JSON.parse(docs.get("text-" + second.id + "-microphone-0")!)];
  expect(legacy[0].text).toBe("words");
  expect(await store.transcript(second.id)).toHaveLength(1);
  if (refuse) {
    expect(files.map(row => row.key)).toEqual([recording.id]);
    expect(await store.transcript(recording.id)).toEqual([]);
    return;
  }
  expect(await store.transcript(recording.id)).toHaveLength(1);
  expect(files).toHaveLength(0);
  expect(await sdk.recover()).toMatchObject([{ id: recording.id, durationMs: 3000, transcription: "blocked" }]);
  const span = "span-" + recording.id + "-3000";
  docs.delete(span);
  expect(await sdk.recover()).toMatchObject([{ durationMs: 3000, transcription: "blocked" }]);
  const text = "text-" + recording.id + "-microphone-0";
  docs.set(text, JSON.stringify({ segments: JSON.parse(docs.get(text)!), endMs: 3010 }));
  expect(await store.transcript(recording.id)).toHaveLength(1);
  expect(await sdk.recover()).toMatchObject([{ durationMs: 3010, transcription: "blocked" }]);
  docs.set(span + ".part", "");
  await store.discard(recording);
  expect([...docs.keys()].some(key => key.includes(recording.id))).toBe(false);
});

test("discard of an attached local meeting waits for the bound native queue", async () => {
  const host = fakeDesktopBridge({ capabilities: { mic: true, localSpeech: true }, started: { transcribesAt: "device" } });
  let bound = "";
  const actions: string[] = [];
  Object.defineProperty(globalThis, "desktop", { configurable: true, value: Object.freeze({
    ...host.bridge,
    async recordingQueue(id: string, action: string) { actions.push(action + ":" + id); return null; },
  }) });
  try {
    const sdk = await createRecordings({ ...scope, attachment: {
      id: () => "mtg_" + "a".repeat(20), epoch: 1, claim: () => true, release() {},
      async bindLocalQueue(id) { bound = id; },
      spool: { list: () => [], keep: () => null, async read() { return ""; }, confirm() {},
        forgetMeeting() { actions.push("forget"); }, moveAccount() {}, forgetAll: () => ({ left: 0 }) },
      async commit({ chunkId }) { return { chunkId, revision: "1" }; },
    } });
    const take = await sdk.start({ sources: ["microphone"], locale: "en", transcription: { mode: "local-only" } });
    await take.discard();
    expect(bound).toMatch(/^rec_/);
    expect(actions).toEqual(["discard:" + bound, "forget"]);
  } finally { Reflect.deleteProperty(globalThis, "desktop"); }
});
