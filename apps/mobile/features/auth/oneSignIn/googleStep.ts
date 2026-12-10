/**
 * What `/login/google` draws for each answer of `oneSignIn.googleState` (step 3 contract). Pure, so each kind's
 * step is tested without a backend. The copy for a refusal is chosen here, in plain words; no raw reason is shown.
 */
export type GoogleState =
  | { kind: "ready" }
  | { kind: "email_code"; masked: string }
  | { kind: "phone"; allowNew: boolean }
  | { kind: "attach_needs_email_proof" }
  | { kind: "refused"; reason: "unverified" | "ambiguous" | "expired" | "too_many" };

export type GoogleStep =
  | { step: "loading" }
  | { step: "signingIn" }
  | { step: "emailCode"; masked: string }
  | { step: "phone"; allowNew: boolean }
  | { step: "attach" }
  | { step: "refused"; title: string; message: string };

export const REFUSED_COPY: Record<"unverified" | "ambiguous" | "expired" | "too_many", { title: string; message: string }> = {
  unverified: {
    title: "Google couldn't confirm that address",
    message: "Your Google account's email isn't verified yet. Sign in with your phone or email instead.",
  },
  ambiguous: {
    title: "That email is on more than one account",
    message: "Sign in with your phone or email instead, so you land in the right one.",
  },
  expired: {
    title: "That Google sign-in has ended",
    message: "A Google sign-in lasts 15 minutes and finishes in the tab where it started. Start again.",
  },
  too_many: {
    title: "Too many codes",
    message: "Too many codes were sent to that address. Try again in an hour.",
  },
};

/** `g` or the key missing reads as an ended sign-in, the same as the server's `expired`. */
export function googleStep(state: GoogleState | undefined, has: { g: boolean; key: boolean }): GoogleStep {
  if (!has.g || !has.key) return { step: "refused", ...REFUSED_COPY.expired };
  if (state === undefined) return { step: "loading" };
  switch (state.kind) {
    case "ready":
      return { step: "signingIn" };
    case "email_code":
      return { step: "emailCode", masked: state.masked };
    case "phone":
      return { step: "phone", allowNew: state.allowNew };
    case "attach_needs_email_proof":
      return { step: "attach" };
    case "refused":
      return { step: "refused", ...(REFUSED_COPY[state.reason] ?? REFUSED_COPY.expired) };
  }
}
