/** @jest-environment jsdom */
import { afterEach, expect, jest, test } from "@jest/globals";
import { livePreview } from "../../../../packages/recordings/livePreview";

const mockWhisper = jest.fn<() => Promise<string>>();
jest.mock("../../../../packages/recordings/browserSpeech", () => ({ previewSpeech: () => mockWhisper() }));

const tick = async () => { await Promise.resolve(); await Promise.resolve(); };
function setup(status = "available") {
  const preview = { stop: jest.fn() };
  const input = { readyState: "live", clone: () => preview, stop: jest.fn() };
  const stream = { getAudioTracks: () => [input] } as unknown as MediaStream;
  const show = jest.fn();
  const start = jest.fn();
  class Native {
    static available = jest.fn(async (_options: unknown) => status);
    get processLocally() { return this.local; }
    set processLocally(value) { this.local = value; }
    local = false;
    interimResults = false;
    onresult?: (event: unknown) => void;
    onerror?: () => void;
    abort = jest.fn();
    start(track: unknown) { start(track, this.local, this.interimResults); }
  }
  const native = new Native();
  class Speech extends Native { constructor() { super(); return native; } }
  Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: Speech });
  const session = livePreview(stream, "en-US", show);
  const speak = () => {
    for (let i = 0; i < 12; i++) session.accept(new Uint8Array(new Int16Array(1600).fill(500).buffer));
  };
  return { session, input, preview, start, show, native, speak, probe: Native.available };
}
afterEach(() => {
  Reflect.deleteProperty(window, "SpeechRecognition");
  mockWhisper.mockReset();
});

test("requires an installed local pack, clones the track and treats even native finals as previews", async () => {
  const { session, native, show, start, preview, input, probe, speak } = setup();
  await tick();
  expect(probe).toHaveBeenCalledWith({ langs: ["en-US"], processLocally: true });
  expect(start).toHaveBeenCalledWith(preview, true, true);
  const late = native.onresult!;
  late({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: "rough" } }] });
  speak();
  expect(mockWhisper).not.toHaveBeenCalled();
  session.boundary();
  session.close();
  late({ resultIndex: 0, results: [{ 0: { transcript: "too late" } }] });
  expect(show.mock.calls).toEqual([["rough"], [""]]);
  expect(preview.stop).toHaveBeenCalledTimes(1);
  expect(input.stop).not.toHaveBeenCalled();
});

test("native failure falls back to rolling Whisper without interrupting the recording", async () => {
  const { native, session, input, show, speak } = setup();
  await tick();
  native.onerror!();
  mockWhisper.mockResolvedValue("fallback");
  speak();
  await tick();
  expect(show).toHaveBeenCalledWith("fallback");
  expect(input.stop).not.toHaveBeenCalled();
  session.close();
});

test("no language pack never launches remote speech and a delayed preview cannot cross a slice", async () => {
  const { session, start, show, speak } = setup("downloadable");
  await tick();
  expect(start).not.toHaveBeenCalled();
  mockWhisper.mockResolvedValue("old");
  speak();
  session.boundary();
  await tick();
  expect(mockWhisper).toHaveBeenCalledTimes(1);
  expect(show).not.toHaveBeenCalled();
  session.close();
});

test("closing while checking availability never starts a recognizer", async () => {
  const { session, start } = setup();
  session.close();
  await tick();
  expect(start).not.toHaveBeenCalled();
});
