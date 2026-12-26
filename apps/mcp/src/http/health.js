/**
 * `GET /health`: the gateway's answer to the deploy order's waits (docs/deploy-order.md, scripts/wait-health.mjs).
 * It names the commit this version was deployed from (`TEX_CODE_VERSION`, set by every deploy) and the tex-contract
 * version that commit serves (`TEX_CONTRACT_VERSION`, counted by scripts/tex-contract.mjs at deploy), so
 * Supa-Media/tex can refuse to deploy a Tex that needs doors this gateway does not have yet. `takenBack` names the
 * versions that commit went back from (`TEX_CONTRACT_TAKEN_BACK`): a revert counts up to a newer version, so "at least
 * Tex's version" alone would pass a Tex pinned to one of them. Public and unauthenticated:
 * a commit and a version are already public in this repository, and nothing about a workspace, setting or secret is
 * read. A gateway whose control plane is not configured answers 503 before this route (`index.js`), so a 200 here
 * means it can serve. The commit or the contract unset reads as null, which the waits treat as not ready.
 */

export const HEALTH_PATH = "/health";

const SHA = /^[0-9a-f]{7,40}$/;
const VERSION = /^\d+\.\d+\.\d+$/;

export function handleHealth(request, env) {
  if (request.method !== "GET" && request.method !== "HEAD") return Response.json({ error: "method_not_allowed" }, { status: 405, headers: { allow: "GET, HEAD" } });
  const commit = typeof env?.TEX_CODE_VERSION === "string" && SHA.test(env.TEX_CODE_VERSION) ? env.TEX_CODE_VERSION : null;
  const contract = typeof env?.TEX_CONTRACT_VERSION === "string" && VERSION.test(env.TEX_CONTRACT_VERSION) ? env.TEX_CONTRACT_VERSION : null;
  const takenBack = typeof env?.TEX_CONTRACT_TAKEN_BACK === "string" ? env.TEX_CONTRACT_TAKEN_BACK.split(",").filter((version) => VERSION.test(version)) : [];
  return Response.json({ ok: true, service: "gateway", commit, contract, takenBack }, { headers: { "cache-control": "no-store" } });
}
