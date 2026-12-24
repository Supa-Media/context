import { grantRetryAfterMs } from "../../agent/consoleGrantCache";

/** What a failed collaboration request means for the words waiting on it. */

/** The transport throws the response's status as its message (`transport.ts`): compared here, never shown. */
function status(error: unknown): string {
  if (!(error instanceof Error)) return "";
  return error.message;
}

export function isRevoked(error: unknown): boolean {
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
