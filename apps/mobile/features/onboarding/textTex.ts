/**
 * The web "Text Tex" handoff: the last screen after a web sign-up, which sends
 * the person straight into a first text to Tex (projects/web-signup-first-text
 * in the team's notes; Steve Jobs's yes, 2026-12-08 11:30 PM ET).
 *
 * People who start by texting Tex are almost always active on their first day;
 * people who sign up on the web mostly are not, because the web path ends in
 * the console and never in a first text. This screen ends it in one tap.
 *
 * Behind `onboarding.text-tex`, off for everyone until Sayo says yes to the
 * exact text below. Only an account with a phone sees it (`line` is null
 * without one, `functions/texHome.ts`): Tex knows a texter by their number
 * alone, so a first text from a number the account doesn't hold would start a
 * second account by text. Email-only sign-ups wait for the code-carrying text.
 *
 * Pure, so the tests walk every device and state without drawing anything.
 */

import { textBackHref } from "../texts/textsLink";

/** The flag that turns the screen on (`packages/shared/src/texShared/flags.cjs`). */
export const TEXT_TEX_FLAG = "onboarding.text-tex";

/** What the person sends: Sayo's text, word for word. */
export const FIRST_TEXT = "Hi Tex, I just signed up";

/**
 * Every word on the screen, as `handoff-copy.md` has it. One place, so an edit
 * of Sayo's is a change to this object and nothing else.
 */
export const TEXT_TEX_COPY = {
  heading: "You're in. Now say hi to Tex.",
  bodyTap: "Tex lives in your texts. Send one message to start.",
  bodyScan: "Text Tex from your phone to start.",
  button: "Text Tex",
  fromPhone: "Text from your phone instead",
  underQr: "Scan to text Tex",
  underNumber: "Or text this number",
  skip: "Skip for now",
} as const;

/**
 * Which screen a device gets. `phone` opens Messages; so does `mac`, which
 * also offers the QR for a Mac whose Messages isn't set up; `other` (Windows,
 * Linux, anything else) can't open Messages, so it shows the QR and number.
 */
export type TextTexDevice = "phone" | "mac" | "other";

export interface DeviceHints {
  /** `Platform.OS`. */
  os: string;
  /** `navigator.userAgent` on the web, or null. */
  userAgent: string | null;
  /** `navigator.maxTouchPoints` on the web: an iPad says Macintosh but has touch. */
  touchPoints: number;
}

export function deviceOf(hints: DeviceHints): TextTexDevice {
  if (hints.os === "ios" || hints.os === "android") return "phone";
  const agent = hints.userAgent ?? "";
  if (/iPhone|iPad|iPod|Android/i.test(agent)) return "phone";
  if (/Macintosh|Mac OS X/i.test(agent)) return hints.touchPoints > 1 ? "phone" : "mac";
  return "other";
}

export type TextTexView =
  /** Not this screen: go where the run would have gone anyway. */
  | { kind: "skip" }
  /** Flags or the account's line are still loading. */
  | { kind: "wait" }
  | {
      kind: "show";
      device: TextTexDevice;
      /** `sms:` with the first text typed, for `phone` and `mac`; null on `other`. */
      href: string | null;
      /** The same link, drawn as a QR for `mac` (behind "Text from your phone instead") and `other`. */
      qr: string;
      /** Tex's number, shown under the QR. */
      number: string;
    };

export function resolveTextTexView(inputs: {
  /** The flag, or undefined while the person's flags load. */
  flag: boolean | undefined;
  /** `texHome.mine`: undefined while loading, null for no personal workspace. */
  home: { line: string | null } | null | undefined;
  /** A link that sent the person to sign up wins over this screen. */
  next: string | null;
  device: TextTexDevice;
}): TextTexView {
  if (inputs.next !== null) return { kind: "skip" };
  if (inputs.flag === undefined) return { kind: "wait" };
  if (!inputs.flag) return { kind: "skip" };
  if (inputs.home === undefined) return { kind: "wait" };
  const line = inputs.home?.line ?? null;
  const href = textBackHref(line, FIRST_TEXT);
  if (line === null || href === null) return { kind: "skip" };
  return { kind: "show", device: inputs.device, href: inputs.device === "other" ? null : href, qr: href, number: line };
}

/** `+15555550164` as `+1 (555) 555-0164`; any other country as it is. */
export function shownNumber(line: string): string {
  const us = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(line);
  return us ? `+1 (${us[1]}) ${us[2]}-${us[3]}` : line;
}
