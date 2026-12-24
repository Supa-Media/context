/**
 * Somebody who came to connect a Gmail from a link Tex texted goes back to
 * their messages when they say they're done, not on to a workspace they never
 * asked for (Dev, 2026-12-21). Marked where those links open (`/signin/<token>`,
 * `/add-gmail`), so a connect started inside Context keeps its own ending.
 *
 * Session storage, as `gmailFirst.ts` keeps the trip to Google: it lasts
 * across the page loads of one tab. It also ages out, so a Google account
 * connected later in the same tab, for its own reasons, does not open Messages.
 */

import { textBackHref } from "../../texts/textsLink";

const KEY = "context.fromTex";
export const FROM_TEX_LIFE_MS = 60 * 60 * 1000;

export function rememberFromTex(now: number = Date.now()): void {
  try {
    globalThis.sessionStorage?.setItem(KEY, String(now));
  } catch {
    // Storage refused: the connect ends as one started in Context does.
  }
}

export function cameFromTex(now: number = Date.now()): boolean {
  try {
    const at = Number(globalThis.sessionStorage?.getItem(KEY) ?? Number.NaN);
    return Number.isFinite(at) && now >= at && now - at < FROM_TEX_LIFE_MS;
  } catch {
    return false;
  }
}

export function forgetFromTex(): void {
  try {
    globalThis.sessionStorage?.removeItem(KEY);
  } catch {
    // Nothing kept.
  }
}

/** The thread with Tex, or Messages itself where Tex's number isn't known. */
export function messagesHref(line: string | null): string {
  return textBackHref(line, "") ?? "sms:";
}
