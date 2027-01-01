/**
 * One unclear moment must not change a meeting's language, and somebody who
 * really changes language must still be written down in the new one.
 *
 * SABOTAGE, each run and reverted: `sure === false` loosened to `sure !== true`
 * fails "no stated certainty"; the language comparison removed fails "same
 * language"; the check that the second answer has words removed fails "hears nothing"; the
 * answer's language read from the second hearing fails "does not report".
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { AUDIO, envWith, FALLBACK_MODEL, handleRequest, post, TURBO_MODEL } from "./fixtures";

afterEach(() => {
  vi.restoreAllMocks();
});

const said = (text: string, language: string, probability?: number) => ({
  text,
  segments: [{ start: 0, end: 2, text, avg_logprob: -0.5 }],
  transcription_info: { language, duration: 2, language_probability: probability },
});
const silence = { text: "", segments: [], transcription_info: { language: "en", language_probability: 1, duration: 2 } };

/** An engine that answers each call in turn. */
async function hear(answers: unknown[], body: Record<string, unknown> = {}) {
  const calls: { model: string; input: Record<string, unknown> }[] = [];
  const binding = {
    async run(model: string, input: Record<string, unknown>) {
      calls.push({ model, input });
      const answer = answers[calls.length - 1];
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  const response = await handleRequest(
    post({ audioBase64: AUDIO, mimeType: "audio/mp4", ...body }),
    envWith(binding),
  );
  expect(response.status).toBe(200);
  return { calls, answer: (await response.json()) as { text: string; language?: string } };
}

const ENGLISH = { usualLanguage: "en" };

describe("an unsure guess at another language", () => {
  it("is heard again in the meeting's own language", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { calls, answer } = await hear([said("Gracias.", "es", 0.32), said("Thank you.", "en", 1)], ENGLISH);
    expect(calls).toEqual([
      { model: TURBO_MODEL, input: { audio: AUDIO, vad_filter: true } },
      { model: TURBO_MODEL, input: { audio: AUDIO, vad_filter: true, language: "en" } },
    ]);
    expect(answer.text).toBe("Thank you.");
    expect(log.mock.calls.join()).toContain('"heardAgain":true');
  });

  it("does not report the meeting's language back as if it had been heard", async () => {
    const { answer } = await hear([said("Gracias.", "es", 0.32), said("Thank you.", "en", 1)], ENGLISH);
    expect(answer).not.toHaveProperty("language");
  });

  it.each([
    ["fails", new Error("upstream")],
    ["cannot be read", 7],
    ["hears nothing", silence],
  ])("keeps the first words when the second hearing %s", async (_, second) => {
    const { answer } = await hear([said("Gracias.", "es", 0.32), second], ENGLISH);
    expect(answer.text).toBe("Gracias.");
  });
});

describe("everything else is heard once", () => {
  it.each([
    ["a sure change of language", said("Buenos días.", "es", 0.84), ENGLISH, "es"],
    ["an unsure guess at the same language", said("This year.", "en", 0.3), ENGLISH, undefined],
    ["a guess with no stated certainty", said("Gracias.", "es"), ENGLISH, undefined],
    ["a first piece, with no language known", said("Gracias.", "es", 0.32), {}, undefined],
    ["a hint that is not a language", said("Gracias.", "es", 0.32), { usualLanguage: "English please" }, undefined],
    ["a hint of the wrong type", said("Gracias.", "es", 0.32), { usualLanguage: 4 }, undefined],
    ["a quiet piece", { ...silence, transcription_info: { language: "es", language_probability: 0.3 } }, ENGLISH, undefined],
    ["a quiet piece it was sure of", silence, {}, undefined],
  ])("%s", async (_, first, body, language) => {
    const { calls, answer } = await hear([first], body);
    expect(calls).toHaveLength(1);
    expect(answer.text).toBe((first as { text: string }).text);
    expect(answer.language).toBe(language);
  });

  it("the older model is never given a language", async () => {
    const { calls } = await hear([new Error("no such model"), said("Gracias.", "es", 0.32)], ENGLISH);
    expect(calls.map((call) => call.model)).toEqual([TURBO_MODEL, FALLBACK_MODEL]);
    expect(calls[1].input).toEqual({ audio: AUDIO });
  });
});
