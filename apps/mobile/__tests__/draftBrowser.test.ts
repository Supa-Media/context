import { afterEach, expect, jest, test } from "@jest/globals";
import { createMessageDictation, bindDraftSpeech } from "../features/voice/messageDictation.web";
import { stopSpeaking } from "../features/voice/phone/turnedOff";

const mockLocal = jest.fn<() => Promise<string>>();
jest.mock("../../../packages/recordings/browserSpeech", () => ({ recognizeDraft: () => mockLocal() }));

const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
let disconnect: (() => void) | undefined;
afterEach(() => {
  disconnect?.();
  if (original) Object.defineProperty(globalThis, "navigator", original);
  else Reflect.deleteProperty(globalThis, "navigator");
  Reflect.deleteProperty(globalThis, "MediaRecorder");
  mockLocal.mockReset();
});

async function setup(allowed: boolean, online = true) {
  const stop = jest.fn();
  const track = { stop };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {
    onLine: online, mediaDevices: { getUserMedia: async () => stream },
  } });
  Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: class {
    state = "recording";
    mimeType = "audio/webm";
    ondataavailable?: (event: { data: Blob }) => void;
    onstop?: () => void;
    start() {}
    stop() {
      this.state = "inactive";
      this.ondataavailable?.({ data: new Blob(["tail"]) });
      this.onstop?.();
    }
  } });
  const toText = jest.fn(async () => "cloud result");
  const consent = jest.fn(async () => allowed);
  disconnect = bindDraftSpeech({ allowed: consent, allow: async () => {}, toText });
  const draft = createMessageDictation();
  const sink = { interim: jest.fn(), final: jest.fn(), ended: jest.fn(), error: jest.fn() };
  draft.open(sink);
  await Promise.resolve();
  draft.finalize();
  return { draft, sink, consent, toText, stop };
}
const tick = () => new Promise(resolve => setTimeout(resolve, 5));

test("offline local recognition works without Web Speech or account calls", async () => {
  mockLocal.mockResolvedValue("local words");
  const { stop, sink, consent, toText } = await setup(true, false);
  await tick();
  expect(stop).toHaveBeenCalled();
  expect(sink.final).toHaveBeenCalledWith("local words");
  expect(consent).not.toHaveBeenCalled();
  expect(toText).not.toHaveBeenCalled();
});

test("only a local failure and active consent can send the complete clip", async () => {
  mockLocal.mockRejectedValue(Error("model missing"));
  const { sink, toText } = await setup(true);
  await tick();
  expect(toText).toHaveBeenCalledWith(expect.objectContaining({ base64: "dGFpbA==", mimeType: "audio/webm" }), expect.anything());
  expect(sink.final).toHaveBeenCalledWith("cloud result");
  expect(sink.ended).toHaveBeenCalledTimes(1);
});

test("denied fallback keeps the clip on device", async () => {
  mockLocal.mockRejectedValue(Error("model missing"));
  const { sink, consent, toText } = await setup(false);
  await tick();
  expect(consent).toHaveBeenCalledTimes(1);
  expect(toText).not.toHaveBeenCalled();
  expect(sink.error).toHaveBeenCalled();
});

test("revocation while inference is pending prevents fallback and late edits", async () => {
  let fail!: () => void;
  mockLocal.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
  const { sink, toText } = await setup(true);
  await tick();
  stopSpeaking();
  fail();
  await tick();
  expect(toText).not.toHaveBeenCalled();
  expect(sink.final).not.toHaveBeenCalled();
});
