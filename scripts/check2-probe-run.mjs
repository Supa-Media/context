/**
 * Check 2 of pull request #2445, on the pr2445 preview only, with no model call.
 *
 * Runs from main in `.github/workflows/saved-card-check2-probe.yml`, because the preview environment's deployment
 * branch policy refuses a throwaway branch. One manual dispatch, under Seyi's yes of 2026-12-29T14:46:24Z. Needs the
 * caller Worker `context-probe-pr2445` and the pr2445 preview at 9f87b7ff to already exist.
 *
 * Makes: a test sign-in for the fictional persona gamma, two test cards and one test login in gamma's own vault, a
 * 10-minute one-to-one texting grant and a 10-minute group texting grant, and three secrets on the caller Worker
 * `context-probe-pr2445` (deployed beforehand). Asks the caller once, prints the answers, then removes all of it,
 * the Worker included. No token, key or preview address is printed.
 */
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference as ref } from "convex/server";

import { issuePersonaCode, personaEmail } from "../packages/sandbox/src/seed.mjs";
import { findConvexPreview } from "../packages/sandbox/src/teardown.mjs";

const HEAD = "9f87b7fff18f5bdc51e431e993d34c29e3a29256";
const GATEWAY = "context-mcp-pr2445";
const PROBE = "context-probe-pr2445";
const PHONES = { line: "+15555550100", beta: "+12125550102", gamma: "+12125550103" }; // fictional (`functions/seed.ts`)
const CARD = { number: "4242424242424242", expMonth: "12", expYear: "2030", cvc: "123", name: "Check Two Holder" };
const ENTRIES = [
  { type: "card", name: "check2 card A", site: "https://www.shop.example/checkout", card: CARD },
  { type: "card", name: "check2 card B", site: "bank.example", card: CARD },
  { type: "login", name: "check2 login", site: "netflix.example", username: "check2-user@example.test", password: "check2-not-a-password" },
];
const EXPECTED = ["bank.example", "shop.example"];
const LEAKS = /4242|check2|Check Two|netflix|not-a-password|"cvc"/i;
const CLI = fileURLToPath(new URL("../node_modules/convex/bin/main.js", import.meta.url));

const need = (name) => {
  if (!process.env[name]) throw new Error(`${name} is not set.`);
  return process.env[name];
};
const deployKey = need("CONVEX_DEPLOY_KEY");
if (!deployKey.startsWith("preview:")) throw new Error("CONVEX_DEPLOY_KEY must be a preview deploy key.");
const account = need("CLOUDFLARE_ACCOUNT_ID");
const apiToken = need("CLOUDFLARE_API_TOKEN");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const secret = () => randomBytes(32).toString("base64url");

async function cf(path, init = {}) {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/${path}`, { ...init, headers: { authorization: `Bearer ${apiToken}`, ...init.headers } });
  const body = await response.json().catch(() => null);
  if (!body?.success) throw new Error(`Cloudflare ${init.method ?? "GET"} ${path}: HTTP ${response.status} ${JSON.stringify(body?.errors ?? null)}`);
  return body.result;
}

async function servedHead() {
  const { bindings } = await cf(`scripts/${GATEWAY}/settings`);
  return bindings.find((binding) => binding.name === "TEX_CODE_VERSION")?.text;
}

async function assertServed() {
  const served = await servedHead();
  console.log(`gateway ${GATEWAY} serves ${served}`);
  if (served !== HEAD) throw new Error(`The preview does not serve ${HEAD}.`);
}

function convexRun(deployment, name, args) {
  const result = spawnSync(process.execPath, [CLI, "run", "--deployment", deployment, name, JSON.stringify(args)], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME, CONVEX_DEPLOY_KEY: deployKey, CONVEX_DEPLOYMENT: "", NO_COLOR: "1" } });
  // Arguments and stderr are never echoed: they can carry hashes and addresses.
  if (result.status !== 0) throw new Error(`${name} failed (exit ${result.status}).`);
  return JSON.parse(result.stdout);
}

async function main() {
  await assertServed();
  const probe = await cf(`scripts/${PROBE}/settings`);
  if (probe.bindings.find((binding) => binding.name === "CONTEXT_MCP")?.service !== GATEWAY) throw new Error("The caller is not bound to the preview gateway.");
  const { subdomain } = await cf("subdomain");
  console.log(`::add-mask::${subdomain}`);

  const deployment = await findConvexPreview(deployKey, "pr2445");
  if (deployment === null) throw new Error("There is no pr2445 preview.");
  const client = new ConvexHttpClient(`https://${deployment}.convex.cloud`, { logger: false });
  const email = personaEmail("gamma");
  const code = issuePersonaCode(email, { deployment, deployKey });
  const signed = await client.action(ref("auth:signIn"), { provider: "email", params: { email, code } });
  if (!signed?.tokens?.token) throw new Error("Signing gamma in failed.");
  client.setAuth(signed.tokens.token);
  const own = (await client.query(ref("functions/workspaces:listMyWorkspaces"), {})).find((w) => w.kind === "personal" && w.role === "owner" && !w.pinned);
  if (!own) throw new Error("Gamma has no personal workspace.");

  const started = Date.now();
  try {
    for (const entry of ENTRIES) {
      const { token } = await client.action(ref("functions/vaultSettings:startVaultLink"), { workspaceId: own.workspaceId, kind: "add" });
      await client.action(ref("functions/vault:saveVaultLogin"), { token, ...entry });
    }
    const tokens = { one: `cat_${secret()}`, group: `cat_${secret()}` };
    const expiresAt = Date.now() + 10 * 60 * 1000;
    const linked = convexRun(deployment, "functions/textLinks:applyTextsGrant", { phone: PHONES.gamma, hashedAccessToken: sha(tokens.one), hashedRefreshToken: sha(secret()), expiresAt });
    console.log(`one-to-one grant: ${linked}`);
    if (linked !== "linked") throw new Error("No one-to-one grant.");
    const group = convexRun(deployment, "functions/textGroups:applyGroupTurn", { line: PHONES.line, groupKey: sha(`check2:${secret()}`), sender: PHONES.gamma, participants: [PHONES.line, PHONES.gamma, PHONES.beta], mint: true, hashedAccessToken: sha(tokens.group), hashedRefreshToken: sha(secret()), expiresAt });
    console.log(`group grant: ${group.status}`);
    if (group.status !== "ready") throw new Error("No group grant.");

    const key = secret();
    for (const [name, text] of [["PROBE_KEY", key], ["TOKEN_ONE", tokens.one], ["TOKEN_GROUP", tokens.group]]) {
      await cf(`scripts/${PROBE}/secrets`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, text, type: "secret_text" }) });
    }
    let answer = null;
    for (let attempt = 0; attempt < 12 && answer === null; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      const response = await fetch(`https://${PROBE}.${subdomain}.workers.dev/run`, { method: "POST", headers: { "x-probe-key": key } });
      if (response.ok) answer = await response.json();
      else console.log(`caller answered HTTP ${response.status}`);
    }
    if (answer === null) throw new Error("The caller never answered.");
    await assertServed();
    console.log(`head ${HEAD}\nraw responses and tex#1406 reader results:\n${JSON.stringify(answer, null, 2)}`);
    const checks = {
      "one-to-one returns the hosts": JSON.stringify(answer.oneToOne.read) === JSON.stringify(EXPECTED),
      "group returns an empty list": Array.isArray(answer.group.read) && answer.group.read.length === 0 && answer.group.raw?.isError !== true,
      "no card name, number, field or login site": !LEAKS.test(JSON.stringify([answer.oneToOne.raw, answer.group.raw])),
    };
    for (const [name, passed] of Object.entries(checks)) console.log(`${passed ? "PASS" : "FAIL"} ${name}`);
    if (!Object.values(checks).every(Boolean)) process.exitCode = 1;
  } finally {
    await cleanup(client, own.workspaceId, started);
  }
}

/** Each removal is tried on its own, so one failure leaves the rest to run; any failure fails the job. */
async function cleanup(client, workspaceId, started) {
  const attempt = async (what, work) => {
    try {
      console.log(`removed ${await work()} ${what}`);
    } catch (error) {
      process.exitCode = 1;
      console.log(`NOT REMOVED: ${what}: ${error.message}`);
    }
  };
  await attempt("caller Worker", async () => (await cf(`scripts/${PROBE}?force=true`, { method: "DELETE" }), 1));
  // The group grant sits in a shared workspace gamma belongs to, so every workspace of gamma's is looked through.
  for (const { workspaceId: id } of await client.query(ref("functions/workspaces:listMyWorkspaces"), {})) {
    await attempt("texting grants", async () => {
      const grants = await client.query(ref("functions/grants:listGrants"), { workspaceId: id, activeOnly: true });
      const made = grants.filter((grant) => grant.isMine && ["context_texts", "context_texts_group"].includes(grant.clientId) && grant.createdAt >= started - 60_000);
      for (const grant of made) await client.mutation(ref("functions/grants:revokeGrant"), { grantId: grant.grantId });
      return made.length;
    });
  }
  await attempt("test vault entries", async () => {
    const entries = (await client.action(ref("functions/vaultSettings:listVaultEntries"), { workspaceId })).filter((entry) => entry.name.startsWith("check2 "));
    for (const entry of entries) {
      const { token } = await client.action(ref("functions/vaultSettings:startVaultLink"), { workspaceId, kind: "view", entryId: entry.entryId });
      await client.action(ref("functions/vaultSettings:deleteVaultEntry"), { token });
    }
    return entries.length;
  });
}

await main();
