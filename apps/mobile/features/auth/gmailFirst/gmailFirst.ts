/**
 * Gmail first (Dev2, 2026-10-20: "we just go straight to asking them to add
 * gmails … the first should be a primary personal gmail … then we can ask
 * them to add more"). The artboards are in tex-signup-gmail-artboards
 * (06 to 10).
 *
 * Which page sent this browser to Google is kept for the trip, so the
 * callback can answer in the same words: `primary` from the one-time email
 * gate, `another` from `/add-gmail`. Absent, the callback is Connected apps'
 * ordinary one. Session storage, so it never outlives the tab.
 */

export type GmailFirstMode = "primary" | "another";

const KEY = "context.gmailFirst";
const BEFORE_KEY = "context.gmailFirst.before";

/**
 * `before`: the Gmails already added when this browser left for Google. The page Google returns to tells the new one
 * by them, and it must know them from before leaving: the new Gmail's binding usually lands before that page's first
 * read, and a list taken then already holds it, which left the page on "Finishing up" until its 30 s fallback
 * (Billy, 2026-12-01: about 70 s on staging, with the server done 0.5 s after Google came back).
 */
export function rememberGmailFirst(mode: GmailFirstMode, before: readonly string[] = []): void {
  try {
    globalThis.sessionStorage?.setItem(KEY, mode);
    globalThis.sessionStorage?.setItem(BEFORE_KEY, JSON.stringify(before));
  } catch {
    // Storage refused: the callback shows its ordinary page.
  }
}

/** The Gmails added before this browser left for Google, or null when none were kept. */
export function readGmailFirstBefore(): string[] | null {
  try {
    const kept = globalThis.sessionStorage?.getItem(BEFORE_KEY) ?? null;
    if (kept === null) return null;
    const parsed: unknown = JSON.parse(kept);
    return Array.isArray(parsed) && parsed.every((item) => typeof item === "string") ? parsed : null;
  } catch {
    return null;
  }
}

export function readGmailFirst(): GmailFirstMode | null {
  try {
    const mode = globalThis.sessionStorage?.getItem(KEY) ?? null;
    return mode === "primary" || mode === "another" ? mode : null;
  } catch {
    return null;
  }
}

/** Once the callback has answered, so a later connect from Settings is Settings' own. */
export function forgetGmailFirst(): void {
  try {
    globalThis.sessionStorage?.removeItem(KEY);
    globalThis.sessionStorage?.removeItem(BEFORE_KEY);
  } catch {
    // Nothing kept.
  }
}

/** Google asks for Gmail, Calendar and Chat together, as Connected apps does. */
export const GMAIL_SERVICES = { gmail: true, calendar: true, chat: true } as const;

/** Google's one permissions page, said where it happens: tick every box (no unverified-app warning since 2026-11-27). */
export function googleTip(touch: boolean): string {
  return `On Google's page, ${touch ? "tap" : "click"} Select all, then Continue.`;
}

/** Which address a finished connect added: the first not in `before`, or null while the binding is still landing. */
export function newGmail(before: readonly string[], now: readonly string[]): string | null {
  return now.find((address) => !before.includes(address)) ?? null;
}
