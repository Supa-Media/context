/** @jest-environment jsdom */
import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { CLOUD_TRANSCRIPTION_CONSENT_VERSION, NO_TRANSCRIPTION_CONSENT } from "@context/shared";
import type { RecorderError } from "@context/sdk/recordings";
import { recordings } from "../../features/meetings/recordings";
import { CAPTURE_MESSAGES } from "../../features/recordings/messages";
import { setCaptureOffline } from "../../features/recordings/connectivity";
import { memorySpool, setAudioSpool } from "../../features/recordings/spool";
import { fakeTranscriber, setTranscriber, setTranscriptionConsent } from "../../features/recordings/transcriber";
import type { TranscriptSegment } from "../../features/meetings/protocol";
import { setCurrentAccount } from "../../features/offline/account";
import { endSession } from "../../features/offline/epoch";
import {
  advance, FakeAudioContext, FakeAudioNode, installSharing, recordedStream, resetWebBrowser, teardownWebBrowser, webState,
} from "../meetingsCaptureWeb/fixtures";

/**
 * THE RECORDER PEOPLE USE IN A BROWSER, end to end: `appRecorder` over `@context/recordings`' browser driver.
 */

const MEETING = `mtg_${"a".repeat(20)}`;

/** The crash checkpoints' tap. Silent here: these tests are about whole slices. */
class FakeWorkletNode {
  port = { onmessage: null, close() {} };
  disconnect() {}
}

beforeEach(() => {
  resetWebBrowser();
  installSharing();
  Object.assign(FakeAudioNode.prototype, { disconnect() {} });
  Object.assign(FakeAudioContext.prototype, { audioWorklet: { addModule: async () => {} } });
  Object.assign(globalThis, { AudioWorkletNode: FakeWorkletNode });
  setCurrentAccount("alice");
});

afterEach(() => {
  setCaptureOffline(false);
  teardownWebBrowser();
  Reflect.deleteProperty(FakeAudioNode.prototype, "disconnect");
  Reflect.deleteProperty(FakeAudioContext.prototype, "audioWorklet");
  Reflect.deleteProperty(globalThis, "AudioWorkletNode");
  setCurrentAccount(null);
});

async function open() {
  const spool = memorySpool();
  setAudioSpool(spool);
  const cloud = fakeTranscriber();
  setTranscriber({
    ...cloud,
    async transcribe(clip) {
      await cloud.transcribe(clip);
      return { segments: [{
        id: clip.chunkId + "-0", startMs: clip.offsetMs, endMs: clip.offsetMs + clip.durationMs,
        channel: "mic", text: "words", speaker: null, confidence: null,
      }], refusedSegments: 0 };
    },
  });
  setTranscriptionConsent(CLOUD_TRANSCRIPTION_CONSENT_VERSION);
  const recorder = await recordings.recorder("work");
  const errors: RecorderError[] = [];
  const rows: TranscriptSegment[] = [];
  recorder.onError((error) => errors.push(error));
  recorder.onSegment((row) => rows.push(row));
  const start = (more = {}) => recorder.start({
    sessionId: MEETING, systemAudio: true, persistTranscript: async () => {}, ...more,
  });
  const finish = async () => {
    const done = recorder.stop();
    await advance(50);
    await done;
    await recorder.drain?.();
  };
  return { recorder, cloud, errors, rows, spool, start, finish };
}

/** Everything the browser shows its recording mark for. */
const live = () => [...webState.tracks, ...webState.displayTracks]
  .filter((track) => track.readyState === "live").map((track) => track.kind);

describe("no consent, no microphone", () => {
  test.each([
    ["no answer yet", null, false],
    ["turned off", null, true],
    ["a yes to another version", CLOUD_TRANSCRIPTION_CONSENT_VERSION + 1, false],
  ] as [string, number | null, boolean][])("%s: nobody is asked for a microphone or a tab", async (_, version, withdrawn) => {
    const { start, cloud, spool } = await open();
    setTranscriptionConsent(version, withdrawn);
    await expect(start()).rejects.toThrow(NO_TRANSCRIPTION_CONSENT);
    await advance(20_000);
    expect(webState.prompts).toEqual([]);
    expect(cloud.chunks).toHaveLength(0);
    expect(spool.list()).toHaveLength(0);
  });

  test("turning it off mid-call lets go of both inputs, sends nothing more and erases what is held", async () => {
    const { start, finish, cloud, errors, spool } = await open();
    await start();
    await advance(5_000);
    expect(cloud.chunks).toHaveLength(1);
    setCaptureOffline(true);
    await advance(9_000);
    expect(spool.list().length).toBeGreaterThan(0);

    setTranscriptionConsent(null, true);
    setCaptureOffline(false);
    await advance(20_000);
    expect(live()).toEqual([]);
    expect(cloud.chunks).toHaveLength(1);
    expect(spool.list()).toEqual([]);
    expect(errors.filter((error) => !error.recoverable).map((error) => error.message)).toEqual([NO_TRANSCRIPTION_CONSENT]);
    await finish();
    expect(spool.list()).toEqual([]);
  });
});

describe("the microphone and the shared tab", () => {
  test("the picker is asked before the microphone, and the mix is what is recorded", async () => {
    const { start, finish, errors } = await open();
    await start();
    expect(webState.prompts).toEqual(["picker", "microphone"]);
    expect(recordedStream()).toBe("mix");
    expect(errors).toEqual([]);
    await finish();
    expect(live()).toEqual([]);
  });

  test.each(["cancelled", "silent", "dead"] as const)("a %s share records the microphone and says so", async (answer) => {
    const { start, finish, errors } = await open();
    webState.pickerAnswer = answer;
    await start();
    expect(recordedStream()).toBe("microphone");
    expect(errors.map((error) => [error.kind, error.recoverable])).toEqual([["call-audio-missing", true]]);
    expect(webState.displayTracks.every((track) => track.readyState === "ended")).toBe(true);
    await finish();
  });

  test("a refused microphone hands the share back, and says what to do in words", async () => {
    const { recorder, start } = await open();
    webState.denyMicrophone = true;
    await expect(start()).rejects.toThrow(/Context needs microphone access/);
    expect(live()).toEqual([]);
    expect(recorder.state).toBe("idle");
  });

  test("a share stopped mid-call is said, and the voice goes on", async () => {
    const { start, finish, errors, rows } = await open();
    await start();
    await advance(4_500);
    webState.displayTracks.find((track) => track.kind === "audio")!.end();
    expect(errors.map((error) => [error.kind, error.message])).toEqual([["call-audio-missing", "Call audio stopped. Your voice is still being recorded."]]);
    // The picture goes too, or the browser's sharing bar stays up for the rest of the meeting.
    expect(webState.displayTracks.map((track) => track.readyState)).toEqual(["ended", "ended"]);
    expect(live()).toEqual(["audio"]);
    await advance(4_000);
    await finish();
    expect(rows.length).toBeGreaterThan(1);
  });

  test("a microphone unplugged lets go of everything, and says the rest is typed", async () => {
    const { start, finish, errors, rows, spool } = await open();
    await start();
    await advance(5_000);
    webState.tracks[0]!.end();
    await advance(50);
    expect(live()).toEqual([]);
    expect(errors).toEqual([expect.objectContaining({ recoverable: false, message: expect.stringMatching(/rest of this meeting is typed/) })]);
    const recorders = webState.instances.length;
    await advance(20_000);
    expect(webState.instances).toHaveLength(recorders);
    await finish();
    // The second before it went was heard, and is not lost.
    expect(rows.at(-1)!.endMs).toBeGreaterThanOrEqual(5_000);
    expect(spool.list()).toEqual([]);
  });

  test("a microphone the system mutes, as for a call, says capture will be back; a blink says nothing", async () => {
    const { start, finish, errors } = await open();
    await start();
    const mute = (muted: boolean) => {
      Object.assign(webState.tracks[0]!, { muted });
      webState.tracks[0]!.dispatchEvent(new Event(muted ? "mute" : "unmute"));
    };
    mute(true);
    await advance(500);
    mute(false);
    await advance(3_000);
    expect(errors).toEqual([]);
    mute(true);
    await advance(2_100);
    expect(errors.map((error) => [error.recoverable, error.message])).toEqual([[true, expect.stringMatching(/picks up when it is free/)]]);
    mute(false);
    expect(errors.at(-1)!.kind).toBe("capture-back");
    await finish();
  });

  test("a clip that cannot be put together still lets go of the microphone", async () => {
    const { recorder, start } = await open();
    await start();
    await advance(1_000);
    webState.blobConstructionFails = true;
    const ended = recorder.stop().then(() => "ended", () => "refused");
    await advance(100);
    // The lost tail is refused out loud, so the meeting is not closed as if all of it were heard.
    expect(await ended).toBe("refused");
    expect(live()).toEqual([]);
    expect(recorder.state).toBe("stopped");
    expect(recorder.heldPieces?.()).toBe(1);
  });

  test("a clip that cannot be put together mid-meeting costs its own words, and recording goes on", async () => {
    const { recorder, start, rows } = await open();
    await start();
    webState.blobConstructionFails = true;
    await advance(4_000);
    webState.blobConstructionFails = false;
    expect(recorder.state).toBe("recording");
    expect(live()).toContain("audio");
    await advance(4_000);
    // As above: the meeting is not closed as if all of it were heard.
    const ended = recorder.stop().then(() => "ended", () => "refused");
    await advance(100);
    expect(await ended).toBe("refused");
    expect(live()).toEqual([]);
    expect(rows.map((row) => row.startMs)).toContain(4_000);
  });

  test("End cannot be undone", async () => {
    const { recorder, start, finish } = await open();
    await start();
    await finish();
    await recorder.resume();
    await recorder.pause();
    await advance(10_000);
    expect(live()).toEqual([]);
    expect(recorder.state).toBe("stopped");
  });
});

test("a share the person stopped does not count as this browser not sharing", async () => {
  for (const answer of ["shared", "cancelled", "last"] as const) {
    const { start, finish } = await open();
    if (answer === "cancelled") webState.pickerAnswer = "cancelled";
    webState.prompts.length = 0;
    await start();
    // One stopped, then one cancelled: only two that gave nothing stop it asking.
    expect(webState.prompts).toContain("picker");
    if (answer === "shared") webState.displayTracks.filter((track) => track.kind === "audio").at(-1)!.end();
    await finish();
  }
});

describe("what is said about words that do not come", () => {
  const answer = { now: "words" as "words" | "quiet" | "fail" };
  async function talking() {
    answer.now = "words";
    const opened = await open();
    const cloud = fakeTranscriber();
    setTranscriber({ ...cloud, async transcribe(clip) {
      if (answer.now === "fail") throw Error("Unreachable");
      return answer.now === "quiet" ? { segments: [], refusedSegments: 1 } : { segments: [{
        id: clip.chunkId + "-0", startMs: clip.offsetMs, endMs: clip.offsetMs + clip.durationMs,
        channel: "mic", text: "words", speaker: null, confidence: null,
      }], refusedSegments: 0 };
    } });
    await opened.start();
    return opened;
  }
  const NOT_YET = "Not transcribed yet. The audio is saved and will be sent later.";

  test("a clip that cannot be sent says it is kept, once, until clips go again", async () => {
    const { finish, errors, spool } = await talking();
    answer.now = "fail";
    await advance(12_500);
    expect(errors).toEqual([{ recoverable: true, message: NOT_YET }]);
    expect(spool.list()).toHaveLength(3);
    answer.now = "words";
    await advance(4_000);
    expect(errors.slice(1)).toEqual([{ recoverable: true, kind: "capture-back", message: NOT_YET }]);
    await finish();
  });

  test("a pause says nothing, a long quiet stretch says so once, and the line goes when somebody speaks", async () => {
    const { finish, errors } = await talking();
    answer.now = "quiet";
    await advance(12_500);
    answer.now = "words";
    await advance(4_000);
    answer.now = "quiet";
    await advance(16_000);
    expect(errors).toEqual([]);
    await advance(8_000);
    expect(errors).toEqual([{ recoverable: true, message: expect.stringMatching(/^No speech was heard/) }]);
    answer.now = "words";
    await advance(4_000);
    expect(errors).toHaveLength(2);
    expect(errors[1]).toMatchObject({ kind: "capture-back", message: errors[0]!.message });
    await finish();
  });

  test.each(["pause", "stop"] as const)("neither line outlives the recording, nor starts as it ends (%s)", async (action) => {
    for (const how of ["quiet", "fail"] as const) {
      const { recorder, finish, errors } = await talking();
      answer.now = how;
      await advance(24_500);
      expect(errors).toHaveLength(1);
      const done = recorder[action]();
      await advance(50);
      await done;
      await recorder.drain?.();
      expect(errors.slice(1)).toEqual([{ recoverable: true, kind: "capture-back", message: errors[0]!.message }]);
      await finish();
      expect(errors).toHaveLength(2);
    }
  });

  test("nothing is promised for later once the yes to the cloud is gone, or the microphone is", async () => {
    const consent = await talking();
    answer.now = "fail";
    await advance(2_000);
    // The answer went missing, which stops the recording without erasing it.
    setTranscriptionConsent(null);
    await advance(500);
    expect(consent.errors.map((error) => error.message)).toEqual([NO_TRANSCRIPTION_CONSENT]);
    await consent.finish().catch(() => {});

    const lost = await talking();
    answer.now = "fail";
    await advance(2_000);
    webState.tracks.at(-1)!.end();
    await advance(500);
    expect(lost.errors.map((error) => error.message)).toEqual([expect.stringMatching(/rest of this meeting is typed/)]);
    await lost.finish().catch(() => {});
  });

  test("the signed-out demo is not told its audio will be sent later", async () => {
    setCurrentAccount(null);
    setTranscriber({ ...fakeTranscriber(), transcribe: async () => { throw Error("Unreachable"); } });
    setTranscriptionConsent(CLOUD_TRANSCRIPTION_CONSENT_VERSION);
    const recorder = await recordings.recorder("work", "visitor");
    const errors: RecorderError[] = [];
    recorder.onError((error) => errors.push(error));
    recorder.onSegment(() => {});
    await recorder.start({ sessionId: MEETING, systemAudio: false });
    await advance(4_500);
    expect(errors.map((error) => error.message)).toContainEqual(expect.stringMatching(/not being transcribed/));
    expect(errors.map((error) => error.message)).not.toContain(NOT_YET);
    const done = recorder.stop();
    await advance(50);
    await done.catch(() => {});
  });

  test("neither takes the place of the line that says the microphone is taken", async () => {
    const { finish, errors } = await talking();
    const mute = (muted: boolean) => {
      Object.assign(webState.tracks[0]!, { muted });
      webState.tracks[0]!.dispatchEvent(new Event(muted ? "mute" : "unmute"));
    };
    mute(true);
    answer.now = "quiet";
    await advance(30_000);
    answer.now = "fail";
    await advance(4_000);
    expect(errors.map((error) => error.message)).toEqual([expect.stringMatching(/picks up when it is free/)]);
    mute(false);
    expect(errors.at(-1)!.kind).toBe("capture-back");
    await finish();
  });
});

describe("no words are lost", () => {
  test("every second reaches the note once, in order, and the audio goes with its words", async () => {
    const { recorder, start, finish, rows, spool } = await open();
    await start();
    await advance(13_300);
    const pausing = recorder.pause();
    await advance(50);
    await pausing;
    await advance(60_000);
    await recorder.resume();
    await advance(5_300);
    await finish();
    let at = 0;
    for (const row of rows) {
      expect(row.startMs).toBe(at);
      at = row.endMs;
    }
    expect(at).toBe(18_600);
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
    expect(spool.list()).toEqual([]);
  });

  test("offline, nothing is sent and every clip is kept", async () => {
    const { start, finish, cloud, spool } = await open();
    setCaptureOffline(true);
    await start();
    await advance(60_000);
    await finish();
    expect(cloud.chunks).toHaveLength(0);
    expect(spool.list().reduce((total, clip) => total + clip.durationMs, 0)).toBeGreaterThanOrEqual(60_000);
  });

  test("the network's own words never reach the screen", async () => {
    const { start, finish, errors, spool } = await open();
    const cloud = fakeTranscriber();
    setTranscriber({ ...cloud, transcribe: async () => { throw Error("Argument too large: YXVkaW8="); } });
    await start();
    await advance(5_000);
    await finish();
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.every((error) => CAPTURE_MESSAGES.includes(error.message))).toBe(true);
    expect(spool.list().map((clip) => clip.index)).toEqual([0, 1]);
  });

  test("signing out lets go of everything and writes nothing more", async () => {
    const { start, cloud, rows, spool } = await open();
    await start();
    await advance(5_000);
    endSession();
    setCurrentAccount("bob");
    await advance(20_000);
    expect(live()).toEqual([]);
    expect(cloud.chunks).toHaveLength(1);
    expect(rows).toHaveLength(1);
    expect(spool.list()).toEqual([]);
  });

  test("a listener that throws stops neither the recording nor the other listeners", async () => {
    const { recorder, start, finish, errors, rows } = await open();
    recorder.onError(() => { throw Error("a broken screen"); });
    webState.pickerAnswer = "cancelled";
    await start();
    await advance(9_000);
    await finish();
    expect(errors).toHaveLength(1);
    expect(rows.at(-1)!.endMs).toBeGreaterThanOrEqual(9_000);
  });
});

test("each line of a call is put on the side that was speaking", async () => {
  const { start, finish, rows } = await open();
  webState.analyserAmplitude = 0.5;
  webState.callAmplitude = 0.001;
  await start();
  await advance(4_000);
  webState.analyserAmplitude = 0.001;
  webState.callAmplitude = 0.5;
  await advance(4_000);
  await finish();
  expect(rows.slice(0, 2).map((row) => row.channel)).toEqual(["mic", "system"]);
});
