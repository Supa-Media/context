// The CTO sweep's GitHub reader (SUPA-266). Sabotage: drop the draft skip or the failure check and a test fails.
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";

import { readGithubSnapshot } from "../src/orient/ctoSweepGithub.js";

const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
const env = { BOT_GITHUB_APP_ID: "1", BOT_GITHUB_INSTALLATION_ID: "2", BOT_GITHUB_APP_KEY: key };
const ok = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });

function fetcherFor(routes, seen = []) {
  return async (url, init) => {
    seen.push({ url, init });
    if (url.includes("/access_tokens")) return ok({ token: "t" }, 201);
    for (const [part, body] of routes) if (url.includes(part)) return ok(body);
    return ok({}, 404);
  };
}

test("reads main, failed deploys and green open PRs with a read-only token", async () => {
  const seen = [];
  const snap = await readGithubSnapshot(env, {
    fetcher: fetcherFor([
      ["/actions/runs", { workflow_runs: [{ conclusion: "failure", name: "Deploy prod", head_sha: "abc", html_url: "u1" }] }],
      ["/pulls", [{ number: 7, title: "x", draft: false, head: { sha: "s7" }, user: { login: "a" } }, { number: 8, draft: true, head: { sha: "s8" } }]],
      ["/check-runs", { check_runs: [{ status: "completed", conclusion: "success" }] }],
    ], seen),
  });
  assert.equal(snap.main.state, "red");
  assert.equal(snap.deploys.length, 1);
  assert.deepEqual(snap.prs.map((p) => [p.number, p.green]), [[7, true]]);
  const mint = JSON.parse(seen[0].init.body);
  assert.ok(Object.values(mint.permissions).every((v) => v === "read"));
});

test("no App, or a GitHub failure, returns null", async () => {
  assert.equal(await readGithubSnapshot({}), null);
  assert.equal(await readGithubSnapshot(env, { fetcher: fetcherFor([]) }), null);
});
