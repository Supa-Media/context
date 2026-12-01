/**
 * Self-serve dev sign-in on previews and staging
 * (`docs/decisions/identity-and-access/dev-sign-in.md`).
 *
 * `/dev-sign-in` sits behind Cloudflare Access on those hosts. The page asks
 * its own router for one persona code (`POST /dev-sign-in/code`); the router
 * adds nothing but the Access token Access gave it, and the control plane
 * answers only on a preview or staging, only for a supa.media developer. The
 * code goes straight into the ordinary sign-in and is never shown or stored.
 */

/** Staging's fictional personas (`apps/convex/functions/lib/issuedSignInCodes.ts`). */
export const DEV_PERSONAS = ["alpha", "beta", "gamma", "delta", "epsilon"] as const;
export type DevPersona = (typeof DEV_PERSONAS)[number];

export const DEV_SIGN_IN_CODE_PATH = "/dev-sign-in/code";

export const NOT_HERE = "Dev sign-in works only on previews and staging, and only once they have Cloudflare Access set up.";
export const NOT_ALLOWED = "Cloudflare Access didn't vouch for a supa.media address. Sign in to Access with your supa.media Google account and try again.";
export const FAILED = "Couldn't get a code. Reload the page and try again.";

export type DevCode = { email: string; code: string } | { error: string };

/** Ask this host's router for a persona code. */
export async function requestDevCode(persona: DevPersona, fetchImpl: typeof fetch = fetch): Promise<DevCode> {
  let response: Response;
  try {
    response = await fetchImpl(DEV_SIGN_IN_CODE_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ persona }),
      credentials: "same-origin",
    });
  } catch {
    return { error: FAILED };
  }
  if (response.status === 404 || response.status === 405 || response.status === 503) return { error: NOT_HERE };
  if (response.status === 403 || response.status === 401) return { error: NOT_ALLOWED };
  if (!response.ok) return { error: FAILED };
  try {
    const body = (await response.json()) as { email?: unknown; code?: unknown };
    if (typeof body.email === "string" && typeof body.code === "string") return { email: body.email, code: body.code };
  } catch {
    // An app page rather than the control plane's answer: this host has no dev sign-in.
    return { error: NOT_HERE };
  }
  return { error: FAILED };
}
