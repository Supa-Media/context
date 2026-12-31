/**
 * A microphone that would not open: refused, dismissed, missing, or held by something else.
 *
 * Every driver throws this one error, so an app can say what to do about it in its own words. A browser's own error
 * and a phone's bare permission answer are neither the same nor a sentence for a person.
 */
const REFUSED = "MicrophoneRefusedError";

export function microphoneRefused(): Error {
  return Object.assign(new Error("Microphone access was refused"), { name: REFUSED });
}

export function isMicrophoneRefused(error: unknown): boolean {
  return error instanceof Error && error.name === REFUSED;
}
