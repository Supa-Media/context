import { loginHref, safeNextRoute } from "../auth/redirect";

/**
 * What opening a link Tex texted answers (`functions/textSignIn.ts`): the
 * last four digits of the phone it was texted to and how texting that phone a
 * code went. Nothing in it signs in; only the code, typed back, does (Q14,
 * Sayo and Billy, 2026-11-30).
 */
export type OpenAnswer =
  | { status: "spent"; next?: string }
  | { status: "open"; ending: string; next: string; sent: string };

/** How the page names the phone a code went to: by its last four digits, never the whole number. */
export function phoneEnding(ending: string): string {
  return `the phone ending in ${ending}`;
}

/**
 * The phone's last four digits to ask for a code for, when one was texted;
 * `null` sends them to the ordinary sign-in.
 */
export function codeSentTo(answer: OpenAnswer): string | null {
  return answer.status === "open" && answer.sent === "sent" ? phoneEnding(answer.ending) : null;
}

/** Where the link's sign-in goes once the code is typed, narrowed by `safeNextRoute` so it never leaves the app. */
export function afterSignIn(answer: OpenAnswer): string {
  return safeNextRoute(answer.next ?? null);
}

/**
 * Where the page goes when there is no code to type: the ordinary sign-in on
 * the way to the link's own destination (spent, expired, or no code could be
 * texted).
 */
export function toOrdinarySignIn(answer: OpenAnswer): string {
  return loginHref(answer.next ?? null);
}
