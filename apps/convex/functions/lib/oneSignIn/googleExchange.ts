import { decodeJwtPayload, postToken, type FetchLike } from "../googleOAuth";
import type { GoogleClaims } from "./rules";

const ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);

/**
 * Spend a sign-in code at Google's token endpoint and read who signed in from the id token it answers with.
 *
 * The id token comes over TLS straight from Google, for a code and verifier only this server holds, so it is read
 * without checking its signature (`googleOAuth.ts` gives the argument in full). That holds for this server-side
 * exchange only: an id token handed to us by a client would need its signature, aud, iss, exp and nonce checked.
 * `email_verified` is mapped here, and anything but `true` (missing included) is false. No token is kept.
 */
export async function exchangeSignInCode(options: {
  clientId: string;
  clientSecret: string;
  code: string;
  verifier: string;
  redirectUri: string;
  fetchImpl?: FetchLike;
}): Promise<GoogleClaims | null> {
  const body = await postToken(
    {
      grant_type: "authorization_code",
      code: options.code,
      code_verifier: options.verifier,
      client_id: options.clientId,
      client_secret: options.clientSecret,
      redirect_uri: options.redirectUri,
    },
    options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init)),
  );
  const claims = typeof body.id_token === "string" ? decodeJwtPayload(body.id_token) : null;
  if (claims === null) return null;
  const { sub, email, aud, iss } = claims;
  if (typeof sub !== "string" || sub.length === 0 || typeof email !== "string" || !email.includes("@")) return null;
  if (aud !== options.clientId || typeof iss !== "string" || !ISSUERS.has(iss)) return null;
  const name = typeof claims.name === "string" && claims.name.trim() !== "" ? claims.name.trim().slice(0, 100) : undefined;
  return { sub, email, emailVerified: claims.email_verified === true, ...(name === undefined ? {} : { name }) };
}
