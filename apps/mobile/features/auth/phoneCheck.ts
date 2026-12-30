/**
 * What the phone check screen says for each answer the server gives.
 *
 * The rule itself (who is asked, what counts as confirmed, one phone per
 * account) is the server's: `apps/convex/functions/lib/phoneCheck.ts`. This is
 * only the words, kept here so they can be read and tested without a screen.
 */

export type SendStatus = "sent" | "invalid_phone" | "taken" | "too_many" | "failed" | "not_needed" | "has_account";
export type ConfirmStatus = "confirmed" | "joined" | "wrong" | "taken" | "too_many" | "failed" | "has_account";

export const PHONE_CHECK_TITLE = "Add your phone number";
/** Why it is asked, in one line (Dev2, 2026-12-29). A confirmed number is one Tex answers and one that signs in. */
export const PHONE_CHECK_WHY = "So you can text Tex, and sign in without your email.";
/** The button pressed over an empty field. */
export const PHONE_CHECK_EMPTY = "Enter your phone number.";

/** After "joined": this email went onto the account the number already had. */
export const JOINED_TITLE = "Welcome back.";
export const JOINED_BODY =
  "That number already has a Context account, so this email is on it now. Sign in again with your phone or this email to open it.";

/**
 * One person, one account, however many emails (Dev2, 2026-10-09): a number
 * another account holds joins the two when either owns nothing ("joined",
 * `lib/account/phoneJoin.ts`). "taken" is left only for two accounts that
 * each own a workspace, which are never joined.
 */
const TAKEN =
  "That number already signs in to another Context account that has its own workspace. Use a different number, or sign out and sign in with your phone.";
/**
 * The number's account already has an email (Dev2, 2026-10-12): a texted code
 * alone never puts another email on it, so this email is added from there.
 */
const HAS_ACCOUNT =
  "That number already has a Context account. Sign out, sign in with your phone, then add this email in Settings › Account.";
const TOO_MANY = "Too many tries for now. Wait a bit, then try again.";
const FAILED = "We couldn't send a text just now. Try again in a minute.";

export function sendError(status: SendStatus): string | null {
  switch (status) {
    case "sent":
    case "not_needed":
      return null;
    case "invalid_phone":
      return "That number doesn't look right. Check it and the country beside it.";
    case "taken":
      return TAKEN;
    case "has_account":
      return HAS_ACCOUNT;
    case "too_many":
      return TOO_MANY;
    case "failed":
      return FAILED;
  }
}

/** Whether a refused send is about the number typed, which then has a red edge, and not about the texting. */
export function refusesNumber(status: SendStatus): boolean {
  return status === "invalid_phone" || status === "taken" || status === "has_account";
}

export function confirmError(status: ConfirmStatus): string | null {
  switch (status) {
    case "confirmed":
    case "joined":
      return null;
    case "wrong":
      return "That code didn't work. Check the text, or send a new code.";
    case "taken":
      return TAKEN;
    case "has_account":
      return HAS_ACCOUNT;
    case "too_many":
      return TOO_MANY;
    case "failed":
      return "We couldn't check the code just now. Try again in a minute.";
  }
}

/** Whether the app should stop at the phone screen. Unknown is never a stop. */
export function blocksForPhone(answer: { required: boolean } | undefined): boolean {
  return answer?.required === true;
}
