import { grantRetryAfterMs } from "../../agent/consoleGrantCache";

/** What a failed collaboration request means for the words waiting on it. */

/** The transport throws the response's status as its message (`transport.ts`): compared here, never shown. */
function status(error: unknown): string {
  if (!(error instanceof Error)) return "";
  return error.message;
}

/**
 * A 403 the gateway gave in words (a delegate seat): not a lost sign-in, so the note is not "revoked"; the sentence
 * is shown and the local edits stay on this device.
 */
export class RefusalError extends Error {
  constructor(readonly code: string, readonly sentence: string) {
    super("403");
    this.name = "RefusalError";
  }
}

export function refusalOf(error: unknown): { code: string; sentence: string } | null {
  return error instanceof RefusalError ? { code: error.code, sentence: error.sentence } : null;
}

export function isRevoked(error: unknown): boolean {
  if (error instanceof RefusalError) return false;
  return status(error) === "401" || status(error) === "403";
}

export function isUnavailable(error: unknown): boolean {
  return status(error) === "404";
}

export function isRetryable(error: unknown): boolean {
  return error instanceof TypeError || /^5\d\d$/.test(status(error)) || isUnavailable(error) ||
    // A mint that never answered was bounded by the grant cache; nothing
    // refused this note, so the queued edits wait for the next attempt.
    (error instanceof Error && error.name === "GrantTimeoutError");
}

/**
 * Sync itself is turning requests away: the hourly limit, or a service that
 * answers with errors. Not a lost connection, and not an answer about this
 * note or this person, so what is kept on the device goes once it is back.
 */
export function isSyncRefused(error: unknown): boolean {
  return grantRetryAfterMs(error) !== null || /^(429|5\d\d)$/.test(status(error));
}

/**
 * The gateway read this request and would not take it, so its words are not
 * there. Not a limit, a lost sign-in or a failing service: those say nothing
 * about whether the same request landed the time before.
 */
export function isTurnedDown(error: unknown): boolean {
  return /^4\d\d$/.test(status(error)) && !/^(401|403|404|408|429)$/.test(status(error));
}
