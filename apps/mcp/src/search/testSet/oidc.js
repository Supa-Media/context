/**
 * GitHub Actions OIDC for the search Test Set's door: the only way a run reaches the sealed cases. A workflow job with
 * `id-token: write` asks GitHub for a token naming this door's audience; GitHub signs it, and its claims say which
 * repository, which workflow file at which ref and which run asked. This checks the signature against GitHub's
 * published keys, then the claims, so only main's own search workflow for each door gets in. There is no secret: a
 * branch can dispatch `search-test-set.yml` on itself, but its token then names `@refs/heads/<branch>` and is refused.
 *
 * The audience stays `context-tex-eval`, the one `scripts/search-test-set.mjs` asks for since the cases lived in Tex's
 * eval service, so the workflows needed no change when the door moved here.
 */

export const ISSUER = "https://token.actions.githubusercontent.com";
export const AUDIENCE = "context-tex-eval";
export const REPOSITORY = "Supa-Media/context";
const JWKS_URL = `${ISSUER}/.well-known/jwks`;

/** The workflow each door takes, as GitHub writes `job_workflow_ref`: the file on main and nowhere else. */
export const WORKFLOWS = Object.freeze({
  "search-run": `${REPOSITORY}/.github/workflows/search-test-set.yml@refs/heads/main`,
  "search-seed": `${REPOSITORY}/.github/workflows/search-test-set-seed.yml@refs/heads/main`,
});

export class Refused extends Error {
  constructor(message) {
    super(message);
    this.name = "Refused";
  }
}

/** GitHub's keys couldn't be read, so nothing is known about the token yet: a caller may try again. */
export class KeysUnread extends Refused {}

let cached = null;
/** GitHub's signing keys, kept ten minutes. */
export async function githubKeys() {
  if (cached && Date.now() - cached.at < 600_000) return cached.keys;
  const res = await fetch(JWKS_URL).catch(() => null);
  const body = res?.ok ? await res.json().catch(() => null) : null;
  if (!Array.isArray(body?.keys) || body.keys.length === 0) throw new KeysUnread("GitHub's signing keys could not be read");
  cached = { at: Date.now(), keys: body.keys };
  return cached.keys;
}

const b64url = (s) => {
  const pad = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  return Uint8Array.from(atob(pad), (c) => c.charCodeAt(0));
};
const decode = (s) => JSON.parse(new TextDecoder().decode(b64url(s)));

/** The bearer token's claims when GitHub signed it for this door; else throws `Refused` with the reason. */
export async function verify(authorization, door, keys = githubKeys, now = Date.now()) {
  const workflow = WORKFLOWS[door];
  if (!workflow) throw new Refused("no such door");
  return await verifyRun(authorization, { audience: AUDIENCE, workflow, keys, now });
}

/**
 * The claims of a token GitHub signed for `audience`, asked for by `workflow` (a `job_workflow_ref` on main) in this
 * repository; else throws `Refused`. The red-main mail's door (`redMain/door.js`) uses it with its own two.
 */
export async function verifyRun(authorization, { audience, workflow, keys = githubKeys, now = Date.now() }) {
  const token = /^Bearer\s+(\S+)$/i.exec(authorization ?? "")?.[1];
  if (!token) throw new Refused("no token");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Refused("not a signed token");
  let header;
  let claims;
  try {
    header = decode(parts[0]);
    claims = decode(parts[1]);
  } catch {
    throw new Refused("not a signed token");
  }
  if (header?.alg !== "RS256") throw new Refused("not signed the way GitHub signs");
  const jwk = (await keys()).find((k) => k.kid === header.kid);
  if (!jwk) throw new Refused("signed by a key GitHub does not publish");
  const key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const good = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!good) throw new Refused("the signature does not hold");
  const s = Math.floor(now / 1000);
  if (claims?.iss !== ISSUER) throw new Refused("not issued by GitHub Actions");
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(audience)) throw new Refused("not meant for this door");
  if (!(claims.exp > s)) throw new Refused("expired");
  if (typeof claims.nbf === "number" && claims.nbf > s + 60) throw new Refused("not valid yet");
  if (claims.repository !== REPOSITORY) throw new Refused("not this repository");
  if (claims.job_workflow_ref !== workflow || claims.ref !== "refs/heads/main") throw new Refused(`only ${workflow} may use this door`);
  if (!/^\d+$/.test(String(claims.run_id ?? ""))) throw new Refused("no run named");
  return claims;
}
