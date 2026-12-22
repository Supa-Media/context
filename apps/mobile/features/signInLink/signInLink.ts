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

/** The waits between tries to open the link: about eight seconds in all, then the ordinary sign-in. */
export const OPEN_RETRY_MS: readonly number[] = [300, 700, 1_500, 2_500, 3_000];

/**
 * Open the link, and try again when the call never got an answer. Convex fails an action whose connection drops under
 * it, and a phone's browser just brought up from Messages can drop its first one: the page then took that for a dead
 * link and sent the person to the email sign-in, and only a second tap worked (Dev, 2026-12-21). Trying again is safe:
 * an opening that did reach us texts no second code (`functions/textSignIn.ts` `openByHash`). An answer, a spent link
 * included, is final.
 */
export async function openLink(
  open: () => Promise<OpenAnswer>,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<OpenAnswer> {
  for (const ms of [...OPEN_RETRY_MS, null]) {
    try {
      return await open();
    } catch {
      if (ms !== null) await wait(ms);
    }
  }
  // Unreachable: the ordinary sign-in still works.
  return { status: "spent" };
}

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
