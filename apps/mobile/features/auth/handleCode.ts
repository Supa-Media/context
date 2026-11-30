/**
 * Is a `?code=` URL parameter ours to redeem as a sign-in code?
 *
 * `ConvexAuthProvider`, left unconfigured, says yes on every route — and that
 * default cost a session on every storage connect: the provider redirects back
 * to `/connect/…?code=…` with **its** code, the auth provider redeemed it as a
 * login code, verification answered `tokens: null`, and the client stored the
 * sign-out. A working session, wiped by a successful storage connect.
 * Reproduced live on 2026-08-28 by navigating a signed-in session to a
 * `/connect/…?code=FAKE` URL: both auth keys gone from localStorage.
 *
 * So: a code on a `/connect/…` route belongs to whatever is connecting —
 * never to auth. Everywhere else the default stands, because the invitation
 * flow depends on it (the emailed link lands with a `?code=` that really is
 * a sign-in code).
 *
 * The same holds for the Tex page (`/tex`, `/tex/<handle>`), whose `?code=`
 * is a computer's pairing code.
 *
 * And for GitHub's Data install callback (`/data/github/callback`), whose
 * `?code=` is GitHub's OAuth code for the gateway to trade. Redeemed as a
 * sign-in code it signed the owner out the moment GitHub sent them back
 * (2026-11-25). The route sits outside the `(app)` gate, but the root
 * provider still sees the code.
 *
 * The prefix is deliberately `/connect/`, not `/connect/google`: the next
 * provider added under that prefix gets the same protection without anyone
 * re-finding this bug.
 */
export function shouldHandleAuthCode(pathname: string): boolean {
  if (pathname.startsWith("/connect/")) return false;
  // A runner's pairing link, `/tex?view=machines&code=ABC-DEF`, carries the
  // code shown on the person's computer. Redeemed as a sign-in code it signed
  // the person out on every open, so they could never approve it (2026-11-04).
  if (pathname === "/tex" || pathname.startsWith("/tex/")) return false;
  // GitHub's install callback, `/data/github/callback?code=…&installation_id=…`.
  if (pathname.startsWith("/data/github/")) return false;
  // Shopify's approve callback, `/data/shopify/callback?code=…&hmac=…`: the same, for the same reason.
  if (pathname.startsWith("/data/shopify/")) return false;
  return true;
}

/**
 * The predicate `SupaConvexProvider` wants: zero-argument, evaluated when a
 * code is present. Reads the live URL, and answers `true` where there is no
 * URL to read (native has no `window.location`, and no connect callback
 * either — the redirect origins are web-only).
 */
export function shouldHandleCodeHere(): boolean {
  if (typeof window === "undefined" || !window.location?.pathname) return true;
  return shouldHandleAuthCode(window.location.pathname);
}
