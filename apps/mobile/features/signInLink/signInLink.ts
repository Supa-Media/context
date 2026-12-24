import { startError, type StartStatus } from "../auth/phoneSignIn";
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

/** The waits between tries to send the code: about eight seconds in all, then the page says it couldn't. */
export const OPEN_RETRY_MS: readonly number[] = [300, 700, 1_500, 2_500, 3_000];

/**
 * Ask for the code, and try again when the call never got an answer. Convex fails an action whose connection drops
 * under it, and a phone's browser just brought up from Messages can drop its first one (Dev, 2026-12-21). Trying again
 * is safe: a request that did reach us texts no second code (`functions/textSignIn.ts` `openByHash`). An answer, a
 * spent link included, is final; `null` is no answer at all, and the button asks again.
 */
export async function openLink(
  open: () => Promise<OpenAnswer>,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<OpenAnswer | null> {
  for (const ms of [...OPEN_RETRY_MS, null]) {
    try {
      return await open();
    } catch {
      if (ms !== null) await wait(ms);
    }
  }
  return null;
}

/** What the page shows: the button (with why the last press sent nothing), the code boxes, or a link past its day. */
export type LinkStep = { step: "ask"; error: string | null } | { step: "code" } | { step: "expired" };

/** The step a press of the button leads to. A press that sent nothing stays on the button, never the email sign-in. */
export function stepAfter(answer: OpenAnswer | null): LinkStep {
  if (answer === null) return { step: "ask", error: startError("failed") };
  if (answer.status === "spent") return { step: "expired" };
  if (answer.sent === "sent") return { step: "code" };
  return { step: "ask", error: startError(answer.sent as StartStatus) ?? startError("failed") };
}

/**
 * One press of the button. The first opens the link, which texts the code. Once the link answered that nothing was
 * sent, a press has to text again (`resend`): opening it a second time would take the first for a code on its way.
 */
export async function askForCode(
  last: OpenAnswer | null,
  calls: { open: () => Promise<OpenAnswer>; resend: () => Promise<{ status: string }> },
  wait?: (ms: number) => Promise<void>,
): Promise<OpenAnswer | null> {
  if (last?.status !== "open") return await openLink(calls.open, wait);
  try {
    return { ...last, sent: (await calls.resend()).status };
  } catch {
    return { ...last, sent: "failed" };
  }
}

/** How the page names the phone a code went to: by its last four digits, never the whole number. */
export function phoneEnding(ending: string): string {
  return `the phone ending in ${ending}`;
}

/** Where the link's sign-in goes once the code is typed, narrowed by `safeNextRoute` so it never leaves the app. */
export function afterSignIn(answer: OpenAnswer): string {
  return safeNextRoute(answer.next ?? null);
}

/** The ordinary sign-in, on the way to the link's own destination, for whoever chooses it. */
export function toOrdinarySignIn(answer: OpenAnswer | null): string {
  return loginHref(answer?.next ?? null);
}
