/** @jest-environment jsdom */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { CLOUD_TRANSCRIPTION_CONSENT_VERSION } from "@context/shared";
import * as speech from "../../features/meetings/capture/audioWeb/browserSpeech";
import { memorySpool, setAudioSpool } from "../../features/meetings/capture/spool";
import { setCaptureOffline } from "../../features/meetings/capture/connectivity";
import { setTranscriptionConsent } from "../../features/meetings/capture/transcriber";
import { TEST_MEETING_ID, advance, harness, resetWebBrowser, teardownWebBrowser, webState } from "./fixtures";

beforeEach(() => {
  resetWebBrowser();
  jest.spyOn(speech, "browserSpeechSupported").mockReturnValue(true);
  jest.spyOn(speech, "warmBrowserSpeech").mockImplementation(() => {
    expect(webState.instances[0]?.state).toBe("recording");
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  setCaptureOffline(false);
  setAudioSpool(undefined);
  teardownWebBrowser();
});

test("capture starts before warmup and retains every slice while recognition is stalled", async () => {
  const spool = memorySpool();
  setAudioSpool(spool);
  const { recorder, transcriber } = harness();
  setTranscriptionConsent(null);
  setCaptureOffline(true);
  jest.spyOn(speech, "recognizeBrowserChunk").mockImplementation(() => new Promise(() => {}));
  await recorder.start();
  expect(speech.warmBrowserSpeech).toHaveBeenCalledTimes(1);
  await advance(16400);
  await recorder.stop();
  expect(spool.list().map(c => c.durationMs)).toEqual([4000, 4000, 4000, 4000, 400]);
  expect(spool.list().every(c => c.localOnly && c.browserFirst)).toBe(true);
  expect(transcriber.chunks).toEqual([]);
});

test("cloud fallback is allowed only after the session records that choice", async () => {
  const spool = memorySpool();
  setAudioSpool(spool);
  const { recorder, transcriber } = harness();
  jest.spyOn(speech, "recognizeBrowserChunk").mockRejectedValue(Error("model unavailable"));
  const markCloud = jest.fn(async () => { expect(transcriber.chunks).toHaveLength(0); });
  await recorder.start({ sessionId: TEST_MEETING_ID, systemAudio: false, markCloud });
  await advance(4000);
  expect(markCloud).toHaveBeenCalledTimes(1);
  expect(transcriber.chunks).toHaveLength(1);
  await recorder.stop();
});

test("later consent cannot upload an earlier local-only meeting", async () => {
  const spool = memorySpool();
  setAudioSpool(spool);
  const { recorder, transcriber } = harness();
  setTranscriptionConsent(null);
  jest.spyOn(speech, "recognizeBrowserChunk").mockRejectedValue(Error("missing model"));
  const markCloud = jest.fn(async () => {});
  await recorder.start({ sessionId: TEST_MEETING_ID, systemAudio: false, markCloud });
  setTranscriptionConsent(CLOUD_TRANSCRIPTION_CONSENT_VERSION);
  await advance(4000);
  expect(transcriber.chunks).toHaveLength(0);
  expect(markCloud).not.toHaveBeenCalled();
  expect(spool.list()).toHaveLength(1);
  await recorder.stop();
});
