/**
 * `/texts/<token>`: the link the texting assistant sends a phone nobody has
 * linked. Signed in, it shows the code to text back; the code only links the
 * phone the link was texted to, so this page names that phone by its last four
 * digits and nothing more.
 *
 * Pure so the tests can walk every state without a Convex client.
 */

import { errorCodeOf } from "../consent/state";
import { loginHref } from "../auth/redirect";
import { welcomeHref } from "../onboarding/route";

export const TEXTS_ROUTE = "/texts";

export function textsLinkHref(token: string): string {
  return `${TEXTS_ROUTE}/${encodeURIComponent(token)}`;
}

/** What the backend handed back for this link. */
export type Claim =
  | { kind: "idle" }
  | { kind: "claiming" }
  | { kind: "shown"; code: string; phoneEnding: string; expiresAt: number; line?: string | null }
  | { kind: "failed"; error: unknown };

export type TextsLinkView =
  | { kind: "wait" }
  | { kind: "signIn"; href: string }
  /** Signed in with no workspace of their own yet: set one up, then come back here. */
  | { kind: "setUp"; href: string }
  | { kind: "loading" }
  | {
      kind: "ready";
      message: string;
      phoneEnding: string;
      expiresAt: number;
      /** Opens Messages to Tex with the message typed, when the deployment knows Tex's number. */
      textHref: string | null;
    }
  | { kind: "dead"; headline: string; detail: string };

/** What the person sends back. The Worker reads `link CODE` in any case. */
export function linkMessage(code: string): string {
  return `link ${code}`;
}

/**
 * `sms:` to Tex's number with the message already typed: one tap instead of
 * copy, switch apps, paste. `?&body=` is read by both iOS and Android. Only a
 * plain phone number is used; anything else draws no button.
 */
export function textBackHref(line: string | null, message: string): string | null {
  if (line === null || !/^\+[1-9][0-9]{6,14}$/.test(line)) return null;
  return `sms:${line}?&body=${encodeURIComponent(message)}`;
}

export function resolveTextsLinkView(inputs: {
  token: string | null;
  auth: { isLoading: boolean; isAuthenticated: boolean };
  claim: Claim;
}): TextsLinkView {
  if (inputs.auth.isLoading) return { kind: "wait" };
  if (inputs.token === null) return DEAD;
  if (!inputs.auth.isAuthenticated) return { kind: "signIn", href: loginHref(textsLinkHref(inputs.token)) };
  const claim = inputs.claim;
  if (claim.kind === "idle" || claim.kind === "claiming") return { kind: "loading" };
  if (claim.kind === "shown") {
    return {
      kind: "ready",
      message: linkMessage(claim.code),
      phoneEnding: claim.phoneEnding,
      expiresAt: claim.expiresAt,
      textHref: textBackHref(claim.line ?? null, linkMessage(claim.code)),
    };
  }
  if (errorCodeOf(claim.error) === "NO_PERSONAL_WORKSPACE") {
    // Somebody who texted first and has just signed up. Texts answer from their
    // own workspace, so make it, then come straight back for the code.
    return { kind: "setUp", href: welcomeHref(textsLinkHref(inputs.token)) };
  }
  return describeFailure(claim.error);
}

const DEAD: TextsLinkView = {
  kind: "dead",
  headline: "This link has expired",
  detail: "Links work for 30 minutes. Text Tex again and he'll send you a new one.",
};

function describeFailure(error: unknown): TextsLinkView {
  switch (errorCodeOf(error)) {
    case "INVITE_DEAD":
      return DEAD;
    case "RATE_LIMITED":
      return {
        kind: "dead",
        headline: "Too many codes for now",
        detail: "Wait a little while, then open this link again.",
      };
    default:
      return {
        kind: "dead",
        headline: "We couldn't show your code",
        detail: "Something went wrong on our side. Reload this page to try again.",
      };
  }
}
