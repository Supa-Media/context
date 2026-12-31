/** @jest-environment jsdom */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import * as speech from "../../features/recordings/browserSpeech";
import { memorySpool, setAudioSpool } from "../../features/recordings/spool";
import { setCaptureOffline } from "../../features/recordings/connectivity";
import { TEST_MEETING_ID, advance, harness, resetSignedInBrowser, teardownSignedInBrowser, webState } from "./fixtures";

beforeEach(() => {
  resetSignedInBrowser();
  jest.spyOn(speech, "browserSpeechSupported").mockReturnValue(true);
  jest.spyOn(speech, "warmBrowserSpeech").mockImplementation(() => {
    expect(webState.instances[0]?.state).toBe("recording");
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  setCaptureOffline(false);
  setAudioSpool(undefined);
  teardownSignedInBrowser();
});

test("cloud fallback is allowed only after the session records that choice", async () => {
  const spool = memorySpool();
  setAudioSpool(spool);
  const { recorder, transcriber } = await harness();
  jest.spyOn(speech, "recognizeBrowserChunk").mockRejectedValue(Error("model unavailable"));
  const markCloud = jest.fn(async () => { expect(transcriber.chunks).toHaveLength(0); });
  await recorder.start({ sessionId: TEST_MEETING_ID, systemAudio: false, markCloud });
  await advance(4000);
  expect(markCloud).toHaveBeenCalledTimes(1);
  expect(transcriber.chunks).toHaveLength(1);
  await recorder.stop();
});

