/**
 * The OIDC doors take each door's workflow from Context's repository or Tex's (contract 0.3.1, the clean split), on
 * main only, and never a token whose repository and workflow disagree.
 *
 *   node --experimental-strip-types --test scripts/tex-contract/githubOidc.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { AUDIENCE, ISSUER, REPOSITORY, TEX_REPOSITORY, TEX_WORKFLOWS, WORKFLOWS, verify } from "../../packages/shared/src/texShared/githubOidc.ts";

const enc = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v), "binary").toString("base64url");

async function signer() {
  const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "k1" };
  const now = Math.floor(Date.now() / 1000);
  const good = { iss: ISSUER, aud: AUDIENCE, exp: now + 300, iat: now, repository: REPOSITORY, ref: "refs/heads/main", job_workflow_ref: WORKFLOWS.run, run_id: "4242" };
  const sign = async (claims = {}) => {
    const head = enc({ alg: "RS256", kid: "k1", typ: "JWT" });
    const body = enc({ ...good, ...claims });
    const sig = Buffer.from(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(`${head}.${body}`))).toString("base64url");
    return `Bearer ${head}.${body}.${sig}`;
  };
  return { sign, keys: async () => [jwk] };
}

test("each door takes its workflow from Context's main or Tex's main", async () => {
  const { sign, keys } = await signer();
  for (const door of Object.keys(WORKFLOWS)) {
    await assert.doesNotReject(verify(await sign({ job_workflow_ref: WORKFLOWS[door] }), door, keys), `${door} from Context`);
    await assert.doesNotReject(verify(await sign({ repository: TEX_REPOSITORY, job_workflow_ref: TEX_WORKFLOWS[door] }), door, keys), `${door} from Tex`);
  }
});

test("a repository and workflow that disagree, a branch, a fork or another file are refused", async () => {
  const { sign, keys } = await signer();
  const refused = async (claims, door = "run") => assert.rejects(verify(await sign(claims), door, keys), undefined, JSON.stringify(claims));
  // A token from Context naming Tex's workflow, and the other way round.
  await refused({ repository: REPOSITORY, job_workflow_ref: TEX_WORKFLOWS.run });
  await refused({ repository: TEX_REPOSITORY, job_workflow_ref: WORKFLOWS.run });
  // Tex's file on a branch.
  await refused({ repository: TEX_REPOSITORY, job_workflow_ref: `${TEX_REPOSITORY}/.github/workflows/tex-test-set.yml@refs/heads/feature`, ref: "refs/heads/feature" });
  await refused({ repository: TEX_REPOSITORY, job_workflow_ref: TEX_WORKFLOWS.run, ref: "refs/heads/feature" });
  // A fork or a lookalike repository with the same file.
  await refused({ repository: "someone/tex", job_workflow_ref: "someone/tex/.github/workflows/tex-test-set.yml@refs/heads/main" });
  await refused({ repository: "Supa-Media/tex-lab", job_workflow_ref: "Supa-Media/tex-lab/.github/workflows/tex-test-set.yml@refs/heads/main" });
  // Another of Tex's files, and one door's workflow at another door.
  await refused({ repository: TEX_REPOSITORY, job_workflow_ref: `${TEX_REPOSITORY}/.github/workflows/tex-replay.yml@refs/heads/main` });
  await refused({ repository: TEX_REPOSITORY, job_workflow_ref: TEX_WORKFLOWS.seed }, "run");
});
