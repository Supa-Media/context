/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { SEGMENT_MS } from "@context/recordings/chunks";
import {
  advance,
  harness,
  resetSignedInBrowser,
  teardownSignedInBrowser,
  webState,
} from "./fixtures";

/**
 * What takes the microphone away mid-meeting, how a meeting ends, and why the
 * captured audio is structurally transient. See `fixtures.ts` for the fake
 * browser this suite installs.
 */

beforeEach(() => {
  resetSignedInBrowser();
});

afterEach(() => {
  teardownSignedInBrowser();
});

describe("things taking the microphone away", () => {
});

describe("ending", () => {
  /**
   * The browser keeps its recording indicator lit until every track is stopped.
   * A page that leaves it on is the web's version of iOS's red bar over an app
   * somebody thought they had finished with.
   */
  test("ending a meeting turns the browser's recording indicator off", async () => {
    const { recorder } = await harness();
    await recorder.start();
    await advance(SEGMENT_MS);
    await recorder.stop();
    expect(webState.tracks.every((track) => track.stopped)).toBe(true);
  });

  /** Same second lock as the phone's, for the same red-bar reason. */
  test("resuming a meeting that ended does not reopen the microphone", async () => {
    const { recorder } = await harness();
    await recorder.start();
    await recorder.stop();
    const opened = webState.instances.length;

    await recorder.resume();

    expect(webState.instances).toHaveLength(opened);
    expect(recorder.state).toBe("stopped");
    expect(webState.tracks.every((track) => track.stopped)).toBe(true);
  });

  test("stopping twice is safe", async () => {
    const { recorder } = await harness();
    await recorder.start();
    await recorder.stop();
    await recorder.stop();
    expect(recorder.state).toBe("stopped");
  });
});

describe("the audio is transient, structurally", () => {
  /**
   * There is no file on disk to delete here: the chunk is a `Blob` in a local
   * that goes out of scope when the send returns. What has to be true is the
   * same thing the phone's test asserts — that the interface hands nobody a way
   * to ask for it.
   */
  test("the recorder exposes no way to read what it captured", async () => {
    const { recorder } = await harness();
    await recorder.start();
    await advance(SEGMENT_MS);

    expect(Object.keys(recorder).sort()).toEqual([
      "capability",
      "drain",
      "forgetVisitorAudio",
      "heldPieces",
      "onError",
      "onSegment",
      "pause",
      "requiresDurableStore",
      "resume",
      "shareSystemAudio",
      "start",
      "state",
      "stop",
    ]);
    await recorder.stop();
  });
});

/* -------------------------------------------------------------------------- */
/*                      what an adversarial review found                      */
/* -------------------------------------------------------------------------- */

describe("the stream is let go whatever the network did", () => {
  /**
   * The browser's recording dot is lit until every track is stopped, and
   * `releaseStream()` used to sit behind an awaited send inside the same arrow.
   * A last chunk that could not be transcribed — the ordinary way a meeting
   * ends on a bad link — meant the rejection escaped, `queue` turned it into a
   * report, and the dot stayed on for the life of the tab.
   */
  test("a last chunk that cannot be transcribed still stops the tracks", async () => {
    const { recorder, transcriber } = await harness();
    await recorder.start();
    await advance(5_000);
    transcriber.refuse("the network went away");

    await recorder.stop();

    expect(recorder.state).toBe("stopped");
    expect(webState.tracks.every((track) => track.stopped)).toBe(true);
  });
});

