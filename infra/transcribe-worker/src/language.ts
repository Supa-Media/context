/**
 * Keeping one unclear moment from changing a meeting's language.
 *
 * Every piece of a meeting arrives alone, and the engine guesses its language
 * alone. The caller may say which language the meeting has been in
 * (`usualLanguage`). It is only ever a fallback for a guess the engine itself
 * was unsure of, so somebody who really changes language is still written down
 * in the new one. The numbers are in
 * `docs/decisions/meetings/meeting-language.md`.
 */

/**
 * How sure the engine must be for its guess to stand against the meeting's.
 *
 * Measured on Whisper large v3 turbo: a wrong language came with 0.57 at most,
 * clear speech with 0.92 or more.
 */
export const SURE_OF_LANGUAGE = 0.7;

const LANGUAGE_CODE = /^[a-z]{2,3}$/;

/** A language code the engine could be given, or `null` for anything else. */
export function readLanguage(value: unknown): string | null {
  return typeof value === "string" && LANGUAGE_CODE.test(value) ? value : null;
}

/** What the engine says it heard. `sure` is `null` when it did not say how sure it was. */
export function heardLanguage(raw: unknown): { language: string; sure: boolean | null } | null {
  const info = (raw as { transcription_info?: unknown } | null)?.transcription_info;
  if (typeof info !== "object" || info === null) return null;
  const language = readLanguage((info as Record<string, unknown>)["language"]);
  if (language === null) return null;
  const probability = (info as Record<string, unknown>)["language_probability"];
  const stated = typeof probability === "number" && probability >= 0 && probability <= 1;
  return { language, sure: stated ? probability >= SURE_OF_LANGUAGE : null };
}

/** Whether to ask once more in the meeting's own language: a different guess, and an unsure one. */
export function shouldHearAgain(
  heard: { language: string; sure: boolean | null } | null,
  usual: string | null,
): usual is string {
  return usual !== null && heard !== null && heard.sure === false && heard.language !== usual;
}

/** The app stops waiting at 45 seconds, so a second hearing has to fit well inside that. */
const AGAIN_MS = 10_000;
const BOTH_MS = 30_000;

/** How long a second hearing may take after a first one that took `spentMs`. Zero is no time for one. */
export function timeToHearAgain(spentMs: number): number {
  return Math.max(0, Math.min(AGAIN_MS, BOTH_MS - spentMs));
}

/** `work`, or a rejection once `ms` have passed. */
export async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("too slow")), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
