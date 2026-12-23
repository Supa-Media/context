import { isIsolatedStaging } from "./otpBypass";
import { isIsolatedPreview } from "./previewDeployment";
import { STAGING_PERSONAS } from "./issuedSignInCodes";

/**
 * Self-serve sign-in for supa.media developers on previews and staging.
 *
 * A developer opens `/dev-sign-in` on a preview's or staging's router, which
 * Cloudflare Access puts behind a supa.media sign-in. Access hands the router a
 * signed token (`Cf-Access-Jwt-Assertion`); the router passes it, and only
 * it, to `POST /dev-sign-in/code` here. This module decides whether that token
 * proves a supa.media developer, and on which deployments the question may be
 * asked at all. A yes issues one persona code through the same path staging's
 * scripts use (`functions/signInCodes.ts`), returned once to that browser.
 *
 * It never runs on production, three ways over: the deployment must be the
 * isolated staging deployment or an isolated preview (the same checks
 * `issueTarget` asks before it issues a persona a code), the two Access values
 * must be set (production is never given them), and `issueTarget` refuses a
 * persona anywhere else anyway. See
 * `docs/decisions/identity-and-access/dev-sign-in.md`.
 */

type Environment = Record<string, string | undefined>;

/** The supa.media domain a developer's Access identity must be on. */
export const DEV_EMAIL_DOMAIN = "supa.media";

/** What the log records in place of an email domain when the caller is a listed bot service token. */
export const BOT_CALLER = "bot-service-token";

/** The persona names a developer may sign in as: staging's fictional ones. */
export const DEV_PERSONAS: ReadonlyArray<string> = STAGING_PERSONAS.map((email) => email.split("@")[0]!);

/** A Cloudflare Access team domain, and nothing that could point the certs fetch anywhere else. */
const TEAM_DOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/;
/** An Access application's audience tag: 64 hex characters. */
const AUD_PATTERN = /^[0-9a-f]{64}$/;
/** Clock skew allowed on `nbf` and `iat`. */
const SKEW_SECONDS = 60;
/** How long fetched certs are reused. Access rotates its keys every six weeks, with overlap. */
const CERTS_TTL_MS = 10 * 60 * 1000;

/** A Cloudflare Access service token's client id: `<32 hex>.access`. Not a secret; the secret half never reaches this code. */
const BOT_CLIENT_ID_PATTERN = /^[0-9a-f]{32}\.access$/;

export type DevSignInConfig = { teamDomain: string; auds: string[]; botClientIds: string[] };

/** The Access team domain and audience on a deployment that may answer, or why it may not. */
export function devSignInConfig(env: Environment = process.env): DevSignInConfig | { refused: string } {
  if (!isIsolatedStaging(env) && !isIsolatedPreview(env)) return { refused: "dev sign-in exists only on previews and staging" };
  const teamDomain = (env.DEV_SIGN_IN_ACCESS_TEAM_DOMAIN ?? "").trim().toLowerCase();
  // One tag, or a few separated by commas when staging and previews are separate Access applications.
  const auds = (env.DEV_SIGN_IN_ACCESS_AUD ?? "").split(",").map((tag) => tag.trim().toLowerCase()).filter(Boolean);
  if (!TEAM_DOMAIN_PATTERN.test(teamDomain)) return { refused: "DEV_SIGN_IN_ACCESS_TEAM_DOMAIN is not set to a cloudflareaccess.com team domain" };
  if (auds.length === 0 || auds.length > 4 || !auds.every((tag) => AUD_PATTERN.test(tag))) {
    return { refused: "DEV_SIGN_IN_ACCESS_AUD is not set to Access audience tags" };
  }
  // Bots sign in with an Access service token; only client ids listed here count. Empty means no bot may.
  const botClientIds = (env.DEV_SIGN_IN_BOT_CLIENT_IDS ?? "").split(",").map((id) => id.trim().toLowerCase()).filter(Boolean);
  if (botClientIds.length > 20 || !botClientIds.every((id) => BOT_CLIENT_ID_PATTERN.test(id))) {
    return { refused: "DEV_SIGN_IN_BOT_CLIENT_IDS is not a list of Access service token client ids" };
  }
  return { teamDomain, auds, botClientIds };
}

/** The persona's address for a name a developer picked, or null. */
export function personaEmail(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const lowered = name.trim().toLowerCase();
  return DEV_PERSONAS.includes(lowered) ? `${lowered}@supa.media` : null;
}

type Jwk = JsonWebKey & { kid?: string };
type CertsFetch = (url: string) => Promise<Response>;

let certsCache: { teamDomain: string; keys: Jwk[]; at: number } | null = null;

/** Forget fetched certs. Tests only. */
export function resetDevSignInCerts(): void {
  certsCache = null;
}

async function teamKeys(teamDomain: string, fetchCerts: CertsFetch, refresh: boolean): Promise<Jwk[]> {
  if (!refresh && certsCache !== null && certsCache.teamDomain === teamDomain && Date.now() - certsCache.at < CERTS_TTL_MS) {
    return certsCache.keys;
  }
  const response = await fetchCerts(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!response.ok) throw new Error(`Access certs answered ${response.status}`);
  const body = (await response.json()) as { keys?: unknown };
  const keys = Array.isArray(body.keys) ? (body.keys as Jwk[]).filter((key) => key && key.kty === "RSA" && typeof key.kid === "string") : [];
  certsCache = { teamDomain, keys, at: Date.now() };
  return keys;
}

function base64UrlBytes(part: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(part)) return null;
  const padded = part.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (part.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function base64UrlJson(part: string): Record<string, unknown> | null {
  const bytes = base64UrlBytes(part);
  if (bytes === null) return null;
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The address's domain when it is exactly `supa.media`, else null. */
export function devEmailDomain(email: unknown): string | null {
  if (typeof email !== "string") return null;
  const address = email.trim().toLowerCase();
  const at = address.indexOf("@");
  if (at <= 0 || at !== address.lastIndexOf("@")) return null;
  return address.slice(at + 1) === DEV_EMAIL_DOMAIN ? DEV_EMAIL_DOMAIN : null;
}

/**
 * Verify an Access token: RS256 under one of the team's current keys, issued
 * by that team, for this application's audience, in date, for a supa.media
 * address. Answers only the email's domain (`bot-service-token` for a listed Access
 * service token), the one fact the caller logs.
 */
export async function verifyAccessToken(
  token: string | null,
  config: DevSignInConfig,
  fetchCerts: CertsFetch = (url) => fetch(url),
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<{ emailDomain: string } | { refused: string }> {
  if (!token || token.length > 8192) return { refused: "no Access token" };
  const parts = token.split(".");
  if (parts.length !== 3) return { refused: "malformed token" };
  const header = base64UrlJson(parts[0]!);
  const claims = base64UrlJson(parts[1]!);
  const signature = base64UrlBytes(parts[2]!);
  if (header === null || claims === null || signature === null) return { refused: "malformed token" };
  if (header.alg !== "RS256" || typeof header.kid !== "string") return { refused: "unexpected token algorithm" };

  let keys: Jwk[];
  try {
    keys = await teamKeys(config.teamDomain, fetchCerts, false);
    // A key rotated in since the last fetch: look once more before refusing.
    if (!keys.some((key) => key.kid === header.kid)) keys = await teamKeys(config.teamDomain, fetchCerts, true);
  } catch {
    return { refused: "Access certs unavailable" };
  }
  const jwk = keys.find((key) => key.kid === header.kid);
  if (jwk === undefined) return { refused: "unknown signing key" };

  let valid = false;
  try {
    const { kid: _kid, alg: _alg, use: _use, ...material } = jwk as Jwk & { use?: string };
    const key = await crypto.subtle.importKey("jwk", { ...material, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature as Uint8Array<ArrayBuffer>, signed);
  } catch {
    valid = false;
  }
  if (!valid) return { refused: "bad signature" };

  if (claims.iss !== `https://${config.teamDomain}`) return { refused: "wrong issuer" };
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.some((tag) => typeof tag === "string" && config.auds.includes(tag))) return { refused: "wrong audience" };
  if (typeof claims.exp !== "number" || claims.exp <= nowSeconds) return { refused: "expired" };
  if (typeof claims.nbf === "number" && claims.nbf > nowSeconds + SKEW_SECONDS) return { refused: "not yet valid" };
  if (typeof claims.iat === "number" && claims.iat > nowSeconds + SKEW_SECONDS) return { refused: "issued in the future" };
  // A bot: an Access service token carries a client id (`common_name`) and no person's email.
  // Only an id the deployment lists is let in, and only on a test copy (devSignInConfig).
  if (typeof claims.common_name === "string" && claims.email === undefined) {
    return config.botClientIds.includes(claims.common_name.toLowerCase()) ? { emailDomain: BOT_CALLER } : { refused: "service token not listed" };
  }
  const emailDomain = devEmailDomain(claims.email);
  if (emailDomain === null) return { refused: "not a supa.media address" };
  return { emailDomain };
}
