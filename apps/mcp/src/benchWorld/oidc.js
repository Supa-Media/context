/**
 * GitHub Actions' signed token at the bench-world door (`route.js`): a job with `id-token: write` asks GitHub for a
 * token naming `AUDIENCE`, and this checks GitHub's signature and the claims. No secret is kept anywhere: the token
 * is GitHub's, minted per job, good for minutes.
 *
 * Who gets in: any workflow run of the private tex repository, on any ref (its replay runs on its pull requests,
 * which is the point of the door), and Context's own workflows on main. A world holds invented notes only, so a run
 * in can read and write nothing but the worlds it makes.
 */

export const ISSUER = "https://token.actions.githubusercontent.com";
export const AUDIENCE = "context-bench-world";
/** Repositories in, by any ref. Compared lowercased: GitHub's names are case-insensitive. */
const ANY_REF = new Set(["supa-media/tex"]);
/** Repositories in from main only (public: a branch there is anyone's). */
const MAIN_ONLY = new Set(["supa-media/context"]);
const JWKS_URL = `${ISSUER}/.well-known/jwks`;

let cached = null;
/** GitHub's signing keys, kept ten minutes per isolate. */
export async function githubKeys() {
  if (cached && Date.now() - cached.at < 600_000) return cached.keys;
  const response = await fetch(JWKS_URL);
  if (!response.ok) throw new Error("GitHub's signing keys could not be read");
  const body = await response.json();
  cached = { at: Date.now(), keys: Array.isArray(body?.keys) ? body.keys : [] };
  return cached.keys;
}

const b64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const decode = (s) => JSON.parse(new TextDecoder().decode(b64url(s)));

/** Whether `token` looks like a signed token at all, so the door knows which check to run. */
export const looksSigned = (token) => /^eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token ?? "");

/** `{claims}` when GitHub signed `token` for this door and a run allowed in; otherwise `{refused}`. */
export async function verifyWorldToken(token, { keys = githubKeys, now = Date.now() } = {}) {
  const parts = String(token ?? "").split(".");
  if (parts.length !== 3) return { refused: "not a signed token" };
  let header;
  let claims;
  try {
    header = decode(parts[0]);
    claims = decode(parts[1]);
  } catch {
    return { refused: "not a signed token" };
  }
  if (header?.alg !== "RS256") return { refused: "not signed the way GitHub signs" };
  let jwk;
  try {
    jwk = (await keys()).find((k) => k.kid === header.kid);
  } catch {
    return { refused: "GitHub's signing keys could not be read" };
  }
  if (!jwk) return { refused: "signed by a key GitHub does not publish" };
  let good = false;
  try {
    const key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    good = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  } catch {
    good = false;
  }
  if (!good) return { refused: "the signature does not hold" };
  const s = Math.floor(now / 1000);
  if (claims?.iss !== ISSUER) return { refused: "not issued by GitHub Actions" };
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(AUDIENCE)) return { refused: "not meant for the bench-world door" };
  if (!(claims.exp > s)) return { refused: "expired" };
  if (typeof claims.nbf === "number" && claims.nbf > s + 60) return { refused: "not valid yet" };
  const repository = typeof claims.repository === "string" ? claims.repository.toLowerCase() : "";
  if (ANY_REF.has(repository)) return { claims };
  if (MAIN_ONLY.has(repository) && claims.ref === "refs/heads/main") return { claims };
  return { refused: "only the tex repository's runs, and Context's on main, use the bench-world door" };
}
