/**
 * GitHub Actions OIDC: the only way a run reaches the Test Set (Tex's own Worker) or the Lab runner
 * (Tex's own Worker). A workflow job with `id-token: write` asks GitHub for a token naming the service as its
 * audience; GitHub signs it, and its claims say which repository, which workflow file at which ref, and which run
 * asked. Each service checks the signature against GitHub's published keys and then the claims, so only main's own
 * workflow for that door, in Context's or Tex's repository, gets in. There is no secret to keep: a branch can dispatch `tex-test-set.yml` on itself,
 * but then its token names `@refs/heads/<branch>`, and is refused.
 */

export const ISSUER = "https://token.actions.githubusercontent.com";
export const AUDIENCE = "context-tex-eval";
/** Context's repository, where these workflows have run until now. */
export const REPOSITORY = "Supa-Media/context";
/**
 * Tex's own repository (the clean split, 2026-11-29): Tex's workflows move there, and while they move each door takes
 * its workflow from either repository, always only from that repository's main. No other repository, fork included.
 */
export const TEX_REPOSITORY = "Supa-Media/tex";
export const REPOSITORIES = [REPOSITORY, TEX_REPOSITORY] as const;
const JWKS_URL = `${ISSUER}/.well-known/jwks`;

/** The workflow file each door takes. */
export const WORKFLOW_FILES = {
  run: "tex-test-set.yml",
  seed: "tex-test-set-seed.yml",
  "search-run": "search-test-set.yml",
  "search-seed": "search-test-set-seed.yml",
  // Not a door of this service: the Lab runner (Tex's own Worker) checks its own audience with this same code.
  "lab-runner": "tex-lab-sandbox.yml",
} as const;
export type Door = keyof typeof WORKFLOW_FILES;

/** A door's workflow as GitHub writes `job_workflow_ref`: the file on that repository's main and nowhere else. */
export const workflowRef = (repository: string, door: Door) => `${repository}/.github/workflows/${WORKFLOW_FILES[door]}@refs/heads/main`;

/** Each door's workflow in Context's repository (as before the split). */
export const WORKFLOWS = Object.fromEntries(Object.keys(WORKFLOW_FILES).map((door) => [door, workflowRef(REPOSITORY, door as Door)])) as Record<Door, string>;
/** Each door's workflow in Tex's repository. */
export const TEX_WORKFLOWS = Object.fromEntries(Object.keys(WORKFLOW_FILES).map((door) => [door, workflowRef(TEX_REPOSITORY, door as Door)])) as Record<Door, string>;

export interface Claims {
  iss: string;
  aud: string | string[];
  exp: number;
  iat: number;
  nbf?: number;
  repository: string;
  ref: string;
  job_workflow_ref: string;
  run_id: string;
  run_attempt?: string;
  actor?: string;
  [k: string]: unknown;
}

export class Refused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Refused";
  }
}

type Jwk = JsonWebKey & { kid?: string };
export type KeySource = () => Promise<Jwk[]>;

let cached: { at: number; keys: Jwk[] } | null = null;
/** GitHub's signing keys, kept ten minutes. */
export const githubKeys: KeySource = async () => {
  if (cached && Date.now() - cached.at < 600_000) return cached.keys;
  const res = await fetch(JWKS_URL);
  if (!res.ok) throw new Refused("GitHub's signing keys could not be read");
  const body = (await res.json()) as { keys?: Jwk[] };
  cached = { at: Date.now(), keys: body.keys ?? [] };
  return cached.keys;
};

const b64url = (s: string) => {
  const pad = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  return Uint8Array.from(atob(pad), (c) => c.charCodeAt(0));
};
const decode = <T>(s: string): T => JSON.parse(new TextDecoder().decode(b64url(s))) as T;

/** The bearer token's claims when GitHub signed it for this door; else throws `Refused` with the reason. */
export async function verify(authorization: string | null, door: Door, keys: KeySource = githubKeys, now = Date.now(), audience: string = AUDIENCE): Promise<Claims> {
  const token = /^Bearer\s+(\S+)$/i.exec(authorization ?? "")?.[1];
  if (!token) throw new Refused("no token");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Refused("not a signed token");
  let header: { alg?: string; kid?: string };
  let claims: Claims;
  try {
    header = decode(parts[0]);
    claims = decode(parts[1]);
  } catch {
    throw new Refused("not a signed token");
  }
  if (header.alg !== "RS256") throw new Refused("not signed the way GitHub signs");
  const jwk = (await keys()).find((k) => k.kid === header.kid);
  if (!jwk) throw new Refused("signed by a key GitHub does not publish");
  const key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const good = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!good) throw new Refused("the signature does not hold");
  const s = Math.floor(now / 1000);
  if (claims.iss !== ISSUER) throw new Refused("not issued by GitHub Actions");
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(audience)) throw new Refused("not meant for this service");
  if (!(claims.exp > s)) throw new Refused("expired");
  if (typeof claims.nbf === "number" && claims.nbf > s + 60) throw new Refused("not valid yet");
  if (!(REPOSITORIES as readonly string[]).includes(claims.repository)) throw new Refused("not this repository");
  // The workflow must be the door's file in the same repository the token names, on its main.
  if (claims.job_workflow_ref !== workflowRef(claims.repository, door) || claims.ref !== "refs/heads/main") {
    throw new Refused(`only ${WORKFLOWS[door]} or ${TEX_WORKFLOWS[door]} may use this door`);
  }
  if (!/^\d+$/.test(String(claims.run_id ?? ""))) throw new Refused("no run named");
  return claims;
}
