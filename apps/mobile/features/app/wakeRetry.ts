import type { GrantRefresh } from "../agent/consoleGrantCache";
import { onReturnToApp } from "./returnToApp";

/** How long a read that got no answer waits before its one retry. */
export const WAKE_RETRY_PAUSE_MS = 1_000;

/** A short pause, then, if the page is hidden, until somebody comes back to it. */
export function untilAwake(pauseMs: number = WAKE_RETRY_PAUSE_MS): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(() => {
      if (typeof document === "undefined" || document.visibilityState !== "hidden") return resolve();
      const stop = onReturnToApp(() => {
        stop();
        resolve();
      }, ["focus", "visibilitychange"]);
    }, pauseMs);
  });
}

/**
 * One read, tried again once when no answer came back at all.
 *
 * A tab that slept (a laptop lid, a hidden tab the browser froze) wakes with
 * a request that fails on the network, or with a grant that expired while it
 * slept and a mint that has not reconnected yet. The Tex panel showed "I could
 * not reach Tex" and "I could not reach your context" for that first request
 * (Seyi, 2026-12-09) although nothing was wrong. So the first
 * failure waits for the page to be in view, mints a fresh grant, and asks
 * again; only a second failure is shown.
 *
 * Only for reads: a send that threw may still have reached the server, and
 * sending it again would send it twice.
 */
export async function readWithWakeRetry<T>(
  attempt: (refresh: GrantRefresh) => Promise<T>,
  pauseMs: number = WAKE_RETRY_PAUSE_MS,
): Promise<T> {
  try {
    return await attempt(false);
  } catch {
    await untilAwake(pauseMs);
    return attempt(true);
  }
}
