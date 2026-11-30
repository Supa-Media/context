import { v } from "convex/values";
import { internalAction } from "../_generated/server";
import { resendCategory, sendAccountMailResult } from "./lib/accountMail";
import { testAccountAddress } from "./lib/testAccount";

/**
 * The test account's mail check (2026-11-30).
 *
 * Sign-in codes and "Check it's you" codes for the CUJ test account stopped
 * reaching its inbox on 2026-11-29, and nothing noticed: account mail logged
 * Resend's status and moved on, and nobody reads the inbox until a runner
 * slot needs reconnecting. So `.github/workflows/test-account-mail.yml` sends
 * one mail here on a schedule, the same way a code is sent (Resend, the auth
 * sender, `TEST_ACCOUNT_EMAIL`), waits for it in the inbox, and goes red when
 * it does not land, asking `delivery` what Resend made of it.
 *
 * Both are internal: only the deployment's deploy key runs them. Neither
 * answers with the address, because the workflow's log is public. The mail
 * carries a letters-only token and no digits, so the inbox's code reader never
 * takes it for a code. Unset `TEST_ACCOUNT_EMAIL` (a preview, a self-host)
 * sends nothing and says so.
 */

const TOKEN_LETTERS = "abcdefghijklmnopqrstuvwxyz";
const TOKEN_LENGTH = 12;

export const CANARY_SUBJECT_PREFIX = "Context mail check";

/** A token of letters only: no run of digits that could read as a code. */
export function canaryToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(TOKEN_LENGTH));
  return Array.from(bytes, (b) => TOKEN_LETTERS[b % TOKEN_LETTERS.length]).join("");
}

/** Resend's delivery events. Anything else is `other`. */
const RESEND_EVENTS = new Set([
  "sent",
  "delivered",
  "delivery_delayed",
  "complained",
  "bounced",
  "opened",
  "clicked",
  "scheduled",
  "queued",
  "canceled",
  "failed",
  "suppressed",
]);

export const send = internalAction({
  args: {},
  returns: v.object({
    sent: v.boolean(),
    token: v.optional(v.string()),
    id: v.optional(v.string()),
    status: v.optional(v.number()),
    reason: v.optional(v.string()),
  }),
  handler: async () => {
    const to = testAccountAddress();
    if (to === undefined) return { sent: false, reason: "no_test_account" };
    const token = canaryToken();
    const result = await sendAccountMailResult("mail_canary", {
      to,
      subject: `${CANARY_SUBJECT_PREFIX} ${token}`,
      text:
        `Context checks on a schedule that account mail, such as sign-in codes, reaches this test inbox.\n\n` +
        `Check: ${token}. Nothing to do.`,
    });
    if (!result.ok) return { sent: false, token, status: result.status, reason: result.reason };
    return { sent: true, token, status: result.status, id: result.id };
  },
});

/** What Resend says became of one email: its last event, or why it could not be read. */
export const delivery = internalAction({
  args: { id: v.string() },
  returns: v.object({ lastEvent: v.string() }),
  handler: async (_ctx, { id }) => {
    if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) return { lastEvent: "bad_id" };
    const apiKey = process.env.RESEND_API_KEY;
    if (typeof apiKey !== "string" || apiKey.length === 0) return { lastEvent: "resend_unconfigured" };
    try {
      const response = await fetch(`https://api.resend.com/emails/${id}`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      // A send-only key cannot read emails back; that is an answer too.
      if (!response.ok) return { lastEvent: `unreadable:${await resendCategory(response)}` };
      const event = ((await response.json()) as { last_event?: unknown }).last_event;
      return { lastEvent: typeof event === "string" && RESEND_EVENTS.has(event) ? event : "other" };
    } catch {
      return { lastEvent: "transport_error" };
    }
  },
});
