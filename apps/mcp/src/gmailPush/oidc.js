/**
 * Proving a Pub/Sub push came from our own subscription. Plain JS port of
 * `apps/convex/functions/lib/googlePush/oidc.ts`: keep the two in step.
 *
 * An authenticated push subscription sends `Authorization: Bearer <JWT>`, an
 * OIDC ID token Google signs (RS256) for the service account the subscription
 * was configured with, for the audience it was configured with. A delivery is
 * accepted only when all of these hold:
 *
 *  - the signature verifies against one of Google's published keys, chosen by
 *    the token's `kid`, with the algorithm pinned to RS256 (never read from the
 *    token and trusted);
 *  - `iss` is Google, `aud` is exactly this deployment's audience, and the
 *    token is inside its lifetime;
 *  - `email` is exactly our push service account and Google says it is verified.
 *
 * The audience stops a token minted for somebody else's endpoint being replayed
 * here; the email stops anybody else's subscription, signed by Google just the
 * same, from pushing to this one. Every failure, Google's key endpoint being
 * down included, is a refusal (`false`), never an exception.
 */

export const GOOGLE_CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);
/** Clock skew tolerated either side of `iat` and `exp`. */
const SKEW_SECONDS = 60;
/** How long fetched keys are trusted when Google sends no `max-age`. */
const DEFAULT_KEY_TTL_MS = 60 * 60 * 1000;
const MAX_KEY_TTL_MS = 24 * DEFAULT_KEY_TTL_MS;
const TOKEN = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/;

let cachedKeys = null;

/** Test seam: forget fetched keys. */
export function resetGoogleCertCache() {
  cachedKeys = null;
}

function base64UrlToBytes(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function decodeJson(segment) {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(base64UrlToBytes(segment)));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function googleKeys(fetchImpl, now, forceRefresh) {
  if (!forceRefresh && cachedKeys !== null && cachedKeys.expiresAt > now) return cachedKeys.keys;
  const response = await fetchImpl(GOOGLE_CERTS_URL);
  if (!response.ok) throw new Error(`Google certs answered ${response.status}`);
  const body = await response.json();
  const keys = new Map();
  for (const key of Array.isArray(body?.keys) ? body.keys : []) {
    if (typeof key?.kid === "string" && key.kty === "RSA") keys.set(key.kid, key);
  }
  const maxAge = /max-age=(\d+)/.exec(response.headers.get("cache-control") ?? "");
  const ttl = maxAge ? Number(maxAge[1]) * 1000 : DEFAULT_KEY_TTL_MS;
  cachedKeys = { keys, expiresAt: now + Math.min(ttl, MAX_KEY_TTL_MS) };
  return keys;
}

/**
 * True only for a Google-signed ID token for `audience`, issued to
 * `serviceAccount`. `token` is the bare JWT, without the `Bearer ` prefix.
 */
export async function verifyPushToken(token, { audience, serviceAccount, now = Date.now(), fetchImpl = globalThis.fetch } = {}) {
  try {
    const match = TOKEN.exec(typeof token === "string" ? token : "");
    if (match === null) return false;
    const [, headerPart, payloadPart, signaturePart] = match;
    const header = decodeJson(headerPart);
    const claims = decodeJson(payloadPart);
    if (header === null || claims === null) return false;
    // The algorithm is ours to choose. Reading it from the token is how
    // `alg: none` and HS256-with-the-public-key attacks get in.
    if (header.alg !== "RS256" || typeof header.kid !== "string") return false;

    const seconds = Math.floor(now / 1000);
    if (typeof claims.iss !== "string" || !ISSUERS.has(claims.iss)) return false;
    if (claims.aud !== audience) return false;
    if (typeof claims.exp !== "number" || claims.exp + SKEW_SECONDS < seconds) return false;
    if (typeof claims.iat !== "number" || claims.iat - SKEW_SECONDS > seconds) return false;
    if (claims.email_verified !== true) return false;
    if (typeof claims.email !== "string" || claims.email.toLowerCase() !== serviceAccount) return false;

    let jwk = (await googleKeys(fetchImpl, now, false)).get(header.kid);
    // Google rotates keys; an unknown `kid` is worth exactly one refetch.
    if (jwk === undefined) jwk = (await googleKeys(fetchImpl, now, true)).get(header.kid);
    if (jwk === undefined || typeof jwk.n !== "string" || typeof jwk.e !== "string") return false;

    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      base64UrlToBytes(signaturePart),
      new TextEncoder().encode(`${headerPart}.${payloadPart}`),
    );
  } catch {
    return false;
  }
}
