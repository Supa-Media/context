import { afterAll, beforeAll, describe, expect, jest, test } from "@jest/globals";
import { previewSpeech, recognizeAudio, recognizeDraft, spokenWords } from "../../../packages/recordings/browserSpeech";

/** The browser's Whisper writes labels for sounds. A meeting on Jan 1, 2027 saved them as if they had been said. */

describe("labels are not words", () => {
  test.each([
    "[BLANK_AUDIO]", "(scoffs)", "(sad music) [BLANK_AUDIO]", "(scoffs) (sad music) [BLANK_AUDIO]",
    " [ Silence ] ", "[Música]", "(música).", "...",
  ])("%s is nothing said", (heard) => expect(spokenWords(heard)).toBe(""));

  test.each([
    ["Okay, that's a decent one. [BLANK_AUDIO]", "Okay, that's a decent one."],
    ["So [MUSIC PLAYING] we ship it", "So we ship it"],
    ["Ask the team (the one in Boston) today", "Ask the team (the one in Boston) today"],
    ["(laughs) That's it", "(laughs) That's it"],
    ["42", "42"],
    ["これはテストです", "これはテストです"],
    ["Testing, testing.", "Testing, testing."],
  ])("%s keeps its words", (heard, said) => expect(spokenWords(heard)).toBe(said));
});

describe("every way the browser makes words", () => {
  let answer = "";
  const before = { Worker: globalThis.Worker, OfflineAudioContext: globalThis.OfflineAudioContext };
  const clip = Buffer.from("sound").toString("base64");
  const live = () => new AbortController().signal;

  beforeAll(() => {
    jest.useFakeTimers();
    class FakeWorker {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      postMessage() { void Promise.resolve().then(() => this.onmessage?.({ data: { text: answer } })); }
      terminate() {}
    }
    class FakeAudio {
      async decodeAudioData() { return { length: 2, numberOfChannels: 1, getChannelData: () => new Float32Array([0.5, 0.5]) }; }
    }
    Object.assign(globalThis, { Worker: FakeWorker, OfflineAudioContext: FakeAudio });
  });
  afterAll(() => {
    jest.useRealTimers();
    Object.assign(globalThis, before);
  });

  test("a clip of only labels has no words, and is not sent anywhere else", async () => {
    answer = " (scoffs) (sad music) [BLANK_AUDIO]";
    expect(await recognizeAudio(clip)).toBe("");
    expect(await recognizeDraft(clip, live())).toBe("");
    expect(await previewSpeech(new Float32Array(1), live())).toBe("");
  });

  test("words beside a label stay", async () => {
    answer = " That's a decent one. [BLANK_AUDIO]";
    for (const said of [await recognizeAudio(clip), await recognizeDraft(clip, live()), await previewSpeech(new Float32Array(1), live())]) {
      expect(said).toBe("That's a decent one.");
    }
  });

  test("no answer at all is still a failure, so the clip is tried another way", async () => {
    answer = " ";
    expect(await recognizeAudio(clip)).toBeNull();
    await expect(recognizeDraft(clip, live())).rejects.toThrow("No local transcript");
  });
});
