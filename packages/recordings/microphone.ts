/**
 * The phone's permission was refused, or the browser gave no microphone (refused, dismissed, missing or in use).
 *
 * Both drivers throw this one error, so an app can say what to do about it in its own words. A phone that has the
 * permission and still cannot open its recorder throws what the phone said, and the Mac app reports through its shell.
 */
const REFUSED = "MicrophoneRefusedError";

export function microphoneRefused(): Error {
  return Object.assign(new Error("Microphone access was refused"), { name: REFUSED });
}

export function isMicrophoneRefused(error: unknown): boolean {
  return error instanceof Error && error.name === REFUSED;
}
