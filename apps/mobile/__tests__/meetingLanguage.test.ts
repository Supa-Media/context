import { CLOUD_TRANSCRIPTION_CONSENT_VERSION } from "@context/shared";
import { afterEach, beforeEach, expect, test } from "@jest/globals";
import { noteLanguage, usualLanguage } from "../features/recordings/meetingLanguage";
import {
  cloudTranscriber,
  setTranscriptionClient,
  setTranscriptionConsent,
  type ActionRunner,
  type TranscribeChunkArgs,
} from "../features/recordings/transcriber";

/**
 * A meeting's language is learned from the pieces the engine was sure of and
 * sent back as a fallback. It is never a setting, and an older server, which
 * names no language, is never sent an argument it would refuse.
 */

beforeEach(() => setTranscriptionConsent(CLOUD_TRANSCRIPTION_CONSENT_VERSION));
afterEach(() => {
  setTranscriptionClient(null);
  setTranscriptionConsent(null);
});

/** Sends one piece for each answer and returns the language sent with each. */
async function send(meeting: string, languages: (string | undefined)[]) {
  const sent: TranscribeChunkArgs[] = [];
  const queue = [...languages];
  const client: ActionRunner = {
    async action(_, args) {
      sent.push(args);
      const language = queue.shift();
      return { segments: [], refusedSegments: 0, ...(language ? { language } : {}) };
    },
  };
  for (const index of languages.keys()) {
    await cloudTranscriber(client).transcribe({
      audioBase64: "YWJj", mimeType: "audio/mp4", chunkId: `${meeting}-${index}`, offsetMs: 0, durationMs: 6_000,
    });
  }
  return sent.map((args) => ("usualLanguage" in args ? args.usualLanguage : "nothing"));
}

test("two sure pieces make a meeting's language, whatever it is", async () => {
  expect(await send("mtg_a-b", ["pt", "pt", undefined, "pt"])).toEqual(["nothing", "nothing", "pt", "pt"]);
});

test("one odd piece does not change it, and an even split has none", async () => {
  expect(await send("mtg_a", ["en", "en", "es", "es", undefined])).toEqual([
    "nothing", "nothing", "en", "en", "nothing",
  ]);
});

test("a meeting that moves to another language moves with it", async () => {
  expect((await send("mtg_a", ["en", "en", "es", "es", "es", undefined])).at(-1)).toBe("es");
});

test("one meeting's language is not another's", async () => {
  await send("mtg_a", ["es", "es"]);
  expect(await send("mtg_b", [undefined, undefined])).toEqual(["nothing", "nothing"]);
});

test("a server that names no language is never sent one", async () => {
  expect(await send("mtg_a", [undefined, undefined, undefined])).toEqual(["nothing", "nothing", "nothing"]);
});

test("a piece sent twice counts once", () => {
  noteLanguage("mtg_a-0", "es");
  noteLanguage("mtg_a-0", "es");
  expect(usualLanguage("mtg_a-1")).toBeUndefined();
});

test("signing out forgets, and only the newest few meetings are kept", () => {
  for (let meeting = 0; meeting < 9; meeting += 1) {
    noteLanguage(`mtg_${meeting}-0`, "de");
    noteLanguage(`mtg_${meeting}-1`, "de");
  }
  expect(usualLanguage("mtg_0-2")).toBeUndefined();
  expect(usualLanguage("mtg_8-2")).toBe("de");
  setTranscriptionClient(null);
  expect(usualLanguage("mtg_8-2")).toBeUndefined();
});
