import { phoneEngine } from "@context/recordings/phoneDictation";
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { fakeDesktopBridge } from "@context/desktop-bridge/fake";
import { createDictation } from "@context/sdk/recordings";
import { streamingDictation, type DictationReply } from "@context/recordings/dictation";

const handlers = () => ({ interim: jest.fn(), final: jest.fn(), error: jest.fn(), ended: jest.fn() });
beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => {
  jest.useRealTimers();
  Reflect.deleteProperty(globalThis, "desktop");
});

test("the desktop SDK previews revisions and waits for the final words after Stop without a recording store", async () => {
  const host = fakeDesktopBridge({});
  const calls: string[] = [];
  const states = [
    { state: "listening", text: "tea" },
    { state: "listening", text: "team" },
    { state: "listening", text: "team" },
    { state: "final", text: "team lunch" },
  ];
  const bridge = Object.freeze({ ...host.bridge, async dictate(id: string, action: string) {
    expect(id).toMatch(/^rec_[a-f0-9]{32}$/);
    calls.push(action);
    return JSON.stringify(states.shift());
  } });
  Object.defineProperty(globalThis, "desktop", { configurable: true, value: bridge });
  const sdk = createDictation();
  const draft = handlers();
  sdk.open(draft);
  await jest.advanceTimersByTimeAsync(110);
  expect(draft.interim.mock.calls).toEqual([["tea"], ["team"]]);
  expect(draft.final).not.toHaveBeenCalled();
  sdk.finalize();
  sdk.finalize();
  await jest.advanceTimersByTimeAsync(500);
  expect(draft.final.mock.calls).toEqual([["team lunch"]]);
  expect(draft.ended).toHaveBeenCalledTimes(1);
  expect(calls).toEqual(["open", "read", "stop", "read"]);
  expect(jest.getTimerCount()).toBe(0);
});

test("abandon cancels the original draft and ignores a late response after reopening", async () => {
  let finish!: (reply: DictationReply) => void;
  const delayed = new Promise<DictationReply>(resolve => { finish = resolve; });
  const ids = ["old", "new"];
  const calls: string[] = [];
  const sdk = streamingDictation(async (id, action) => {
    calls.push(id + action);
    return id === "old" ? delayed : { state: "final", text: "new draft" };
  }, () => ids.shift()!);
  const first = handlers(), second = handlers();
  sdk.open(first);
  sdk.abandon();
  sdk.open(second);
  finish({ state: "final", text: "private" });
  await jest.advanceTimersByTimeAsync(500);
  expect(first.final).not.toHaveBeenCalled();
  expect(second.final.mock.calls).toEqual([["new draft"]]);
  expect(calls).toEqual(["oldopen", "oldcancel", "newopen"]);
});

test("a stalled native recognizer releases the microphone and never promotes a guess", async () => {
  const calls: string[] = [];
  const sdk = streamingDictation(async (_, action) => {
    calls.push(action);
    if (action === "stop") return new Promise<DictationReply>(() => {});
    return { state: "listening", text: "unfinished" };
  }, () => "one");
  const draft = handlers();
  sdk.open(draft);
  sdk.finalize();
  await jest.advanceTimersByTimeAsync(16000);
  expect(calls).toEqual(["open", "stop", "cancel"]);
  expect(draft.error).toHaveBeenCalledWith("unreachable");
  expect(draft.final).not.toHaveBeenCalled();
});

test("abandon while asking permission queues cleanup ahead of the next draft", async () => {
  const calls: string[] = [];
  let allow!: () => void;
  const permission = new Promise<void>(resolve => { allow = resolve; });
  const recorder = phoneEngine({
    async start() { calls.push("start"); await permission; return null; },
    async drop() { calls.push("drop"); },
    async finish() { return null; },
  }, async () => "");
  recorder.open(handlers());
  recorder.abandon();
  recorder.open(handlers());
  allow();
  await jest.advanceTimersByTimeAsync(1);
  expect(calls).toEqual(["start", "drop", "start"]);
  recorder.abandon();
});

test("Stop before an unsupported Mac reply cannot start browser capture", async () => {
  const host = fakeDesktopBridge({});
  const start = jest.fn(async () => { throw Error("unexpected browser prompt"); });
  const props = ["navigator", "MediaRecorder"] as const;
  const previous = props.map(key => Object.getOwnPropertyDescriptor(globalThis, key));
  try {
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { mediaDevices: { getUserMedia: start } } });
    Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: class {} });
    Object.defineProperty(globalThis, "desktop", { configurable: true, value: Object.freeze({
      ...host.bridge, async dictate() { return JSON.stringify({ state: "unsupported" }); },
    }) });
    const sdk = createDictation();
    const draft = handlers();
    sdk.open(draft);
    sdk.finalize();
    const other = handlers(); sdk.open(other); expect(other.error).toHaveBeenCalledWith("no-microphone");
    await jest.advanceTimersByTimeAsync(1);
    expect(draft.error).toHaveBeenCalledWith("unsupported");
    expect(start).not.toHaveBeenCalled();
  } finally {
    props.forEach((key, i) => {
      if (previous[i]) Object.defineProperty(globalThis, key, previous[i]!);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
});

test("a discarded pending finish cannot consume the following press", async () => {
  const finish = jest.fn(async () => null);
  const recorder = phoneEngine({ async start() { return null; }, async drop() {}, finish }, async () => "");
  recorder.open(handlers());
  await jest.advanceTimersByTimeAsync(1);
  recorder.finalize();
  recorder.abandon();
  recorder.open(handlers());
  await jest.advanceTimersByTimeAsync(1);
  expect(finish).not.toHaveBeenCalled();
  recorder.abandon();
});
