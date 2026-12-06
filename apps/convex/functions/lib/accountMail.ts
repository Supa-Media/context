/**
 * Mail about the account itself: codes, sign-in alerts, recovery notices.
 * Plain text through Resend, from the auth sender. With no Resend key (tests,
 * a self-host without mail) it sends nothing and logs that, never the address
 * or the body. Logs carry the event name, the status and Resend's error name
 * (only one of its documented names; anything else is `other`), never Resend's
 * error body, which quotes the address.
 *
 * A refusal used to be logged as a bare status, so "the code never came" could
 * not be told apart from "Resend refused it" without Resend's dashboard. The
 * category says which (2026-11-30): a quota, a key, the sender's domain.
 */

/** Resend's documented error names, as `@supa-media/convex/auth` lists them. Anything else is `other`. */
const RESEND_ERROR_NAMES = new Set([
  "application_error",
  "concurrent_idempotent_requests",
  "daily_quota_exceeded",
  "internal_server_error",
  "invalid_access",
  "invalid_api_Key",
  "invalid_attachment",
  "invalid_from_address",
  "invalid_idempotency_key",
  "invalid_idempotent_request",
  "invalid_parameter",
  "invalid_region",
  "method_not_allowed",
  "missing_api_key",
  "missing_required_field",
  "monthly_quota_exceeded",
  "not_found",
  "rate_limit_exceeded",
  "restricted_api_key",
  "security_error",
  "validation_error",
]);

/** What one send came to. `id` is Resend's email id, only when it accepted the mail. */
export type AccountMailResult =
  | { ok: true; status: number; id?: string }
  | { ok: false; status?: number; reason: string };

/** Resend's error name when it is a documented one, else `other`. Never the body itself. */
export async function resendCategory(response: Response): Promise<string> {
  try {
    const name = (JSON.parse(await response.text()) as { name?: unknown }).name;
    if (typeof name === "string" && RESEND_ERROR_NAMES.has(name)) return name;
  } catch {
    // Not JSON, or not readable.
  }
  return "other";
}

/** Resend's id for an accepted send, when it is shaped like one. */
async function acceptedId(response: Response): Promise<string | undefined> {
  try {
    const id = (JSON.parse(await response.text()) as { id?: unknown }).id;
    return typeof id === "string" && /^[A-Za-z0-9-]{1,64}$/.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}

/** Send one account mail and say what happened. Never throws. */
export async function sendAccountMailResult(
  event: string,
  mail: { to: string; subject: string; text: string; from?: string; headers?: Record<string, string>; idempotencyKey?: string },
): Promise<AccountMailResult> {
  const apiKey = process.env.RESEND_API_KEY;
  if (typeof apiKey !== "string" || apiKey.length === 0) {
    console.log(JSON.stringify({ event, ok: false, reason: "resend_unconfigured" }));
    return { ok: false, reason: "resend_unconfigured" };
  }
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        // Resend keeps the key a day: the same key again answers with the first send instead of sending twice.
        ...(mail.idempotencyKey === undefined ? {} : { "Idempotency-Key": mail.idempotencyKey }),
      },
      body: JSON.stringify({
        from: mail.from ?? process.env.AUTH_EMAIL_FROM ?? "auth@context.lc",
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
        ...(mail.headers === undefined ? {} : { headers: mail.headers }),
      }),
    });
    if (!response.ok) {
      const reason = await resendCategory(response);
      console.log(JSON.stringify({ event, ok: false, status: response.status, reason }));
      return { ok: false, status: response.status, reason };
    }
    console.log(JSON.stringify({ event, ok: true, status: response.status }));
    const id = await acceptedId(response);
    return id === undefined ? { ok: true, status: response.status } : { ok: true, status: response.status, id };
  } catch {
    console.log(JSON.stringify({ event, ok: false, reason: "transport_error" }));
    return { ok: false, reason: "transport_error" };
  }
}

/** Send one account mail; the outcome is only logged. */
export async function sendAccountMail(
  event: string,
  mail: { to: string; subject: string; text: string; from?: string },
): Promise<void> {
  await sendAccountMailResult(event, mail);
}

/** The app's address, for links in account mail (`APP_ORIGIN`, as billing reads it). */
export function appOrigin(): string {
  const origin = process.env.APP_ORIGIN ?? "https://context.lc";
  return origin.replace(/\/+$/, "");
}
