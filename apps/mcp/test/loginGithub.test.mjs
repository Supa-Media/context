/**
 * GitHub for a bot's run on its person's own computer (`src/http/githubOut.js`; SUPA-316,
 * docs/decisions/app-and-console/computer-logins.md). The attacks: another repository, by its name, a spelling or a
 * changed note; a repository's keys, people and secrets; a workspace the App isn't for; a token in an answer or on the
 * computer; and one used after the run.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { before, beforeEach, test } from "node:test";

import { allowedAddress, loginsFor } from "../src/botRunner/computerLogins.js";
import { saveNetworkSecret } from "../src/botRunner/networkSecrets.js";
import { forgetGithub, githubLogin, githubRequest } from "../src/http/githubOut.js";
import { WS } from "./botOnMachineWorld.mjs";
import { loginWorld, PROD } from "./loginOutWorld.mjs";

const REPOS = ["acme/app", "acme/site.js"];
const TOKEN = `ghs_${"T".repeat(36)}`;
const MINT = "https://api.github.com/app/installations/2/access_tokens";
const GIT = "https://github.com/acme/app.git";
const API = "https://api.github.com";
const BASIC = `Basic ${btoa(`x-access-token:${TOKEN}`)}`;
let more;
before(async () => {
  const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const der = Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64");
  more = { BOT_GITHUB_APP_ID: "1", BOT_GITHUB_INSTALLATION_ID: "2", BOT_GITHUB_APP_KEY: `-----BEGIN ${"PRIVATE"} KEY-----\n${der}\n-----END ${"PRIVATE"} KEY-----`, BOT_GITHUB_APP_SLUG: "context-bots", BOT_GITHUB_BOT_USER_ID: "42", BOT_GITHUB_WORKSPACES: createHash("sha256").update(WS).digest("hex") };
});
beforeEach(forgetGithub);

/** GitHub: the token for what was asked, unless `granted` says otherwise, and `answer` for all else. */
const github = ({ answer = () => new Response("ok"), granted = (names) => names.map((name) => ({ full_name: `acme/${name}` })) } = {}) => (url, init) =>
  url === MINT ? Response.json({ token: TOKEN, repositories: granted(JSON.parse(init.body).repositories) }, { status: 201 }) : answer(url, init);
const started = async (options = {}) => {
  const w = await loginWorld({ signIn: false, site: false, repos: REPOS, more, ...options });
  return { w, assign: await w.start() };
};
const sentTo = (out) => out.tries.filter((each) => each.url !== MINT);

test("the run is told GitHub is there for its repositories, and is sent no token", async () => {
  const { w, assign } = await started();
  assert.deepEqual(assign.logins, { url: "https://mcp.example.invalid/machines/out", hosts: ["github.com", "api.github.com"] });
  assert.match(assign.settings.systemPrompt, /in your repositories alone: use git with https addresses.* Commit as .* <42\+context-bots\[bot\]@users\.noreply\.github\.com>\. Your repositories: acme\/app, acme\/site\.js\./);
  assert.equal(JSON.stringify(w.server.sent).includes("ghs_"), false);
});

test("the workspace objects' own Worker, told the App is there and not given its key, starts what the gateway approved", async () => {
  const { BOT_GITHUB_APP_ID: _id, BOT_GITHUB_INSTALLATION_ID: _installation, BOT_GITHUB_APP_KEY: _key, ...rest } = more;
  const { w, assign } = await started({ object: { ...rest, BOT_GITHUB_ON: "yes" } });
  assert.deepEqual(assign.logins.hosts, ["github.com", "api.github.com"]);
  assert.match(assign.settings.systemPrompt, /Commit as .* <42\+context-bots\[bot\]@users\.noreply\.github\.com>\./);
  assert.equal(sentTo(await w.out(assign, { address: `${GIT}/git-receive-pack` }, { site: github() }))[0].headers.authorization, BASIC);
  // Not told, it can't read the yes the gateway wrote, and nothing starts.
  assert.equal((await started({ object: rest })).assign, null);
  // Told, it still makes no token: only the gateway can.
  forgetGithub();
  assert.equal(await githubLogin({ ...rest, BOT_GITHUB_ON: "yes" }, { workspaceId: WS, repos: REPOS, host: "github.com", fetcher: github(), now: () => 1 }), null);
  const other = await started({ object: { ...rest, BOT_GITHUB_ON: "yes", BOT_GITHUB_WORKSPACES: "0".repeat(64) } });
  assert.equal(other.assign, null);
});

test("nobody is offered it without repositories, the App, or a workspace the App is for", async () => {
  for (const [what, options] of Object.entries({ "no repositories": { repos: [], site: true }, "no App": { more: {}, site: true }, "another workspace's App": { more: { ...more, BOT_GITHUB_WORKSPACES: "0".repeat(64) }, site: true }, "none named": { more: { ...more, BOT_GITHUB_WORKSPACES: "" }, site: true } })) {
    const { w, assign } = await started(options);
    assert.deepEqual(assign.logins.hosts, ["api.example.org"], what);
    const out = await w.out(assign, { address: `${GIT}/git-receive-pack` }, { site: github() });
    assert.deepEqual([out.code, out.tries.length], ["not_allowed", 0], what);
  }
});

test("a token a person saved for GitHub is not used: it may reach more than the environment's repositories", async () => {
  const w = await loginWorld({ signIn: false, repos: REPOS, more, approved: false });
  assert.equal((await saveNetworkSecret(w.vault("nora"), { environment: "prod", host: "github.com", header: "Authorization", scheme: "Bearer", value: `ghp_${"x".repeat(36)}` })).ok, true);
  await w.approve();
  const assign = await w.start() ?? w.assigns(w.server).at(-1);
  const out = await w.out(assign, { address: `${GIT}/git-upload-pack` }, { site: github() });
  assert.equal(sentTo(out)[0].headers.authorization, BASIC);
  // Nor where Context has none of its own to add.
  delete w.env.BOT_GITHUB_WORKSPACES;
  assert.deepEqual(await loginsFor(w.vault("nora"), { name: "prod", repos: REPOS }, w.env), { hosts: ["api.example.org"] });
});

test("a token made for one environment's repositories is not used for another's", async () => {
  const minted = [];
  const fetcher = async (url, init) => (minted.push(JSON.parse(init.body).repositories), github()(url, init));
  const ask = async (workspaceId, repos) => await githubLogin(more, { workspaceId, repos, host: "github.com", fetcher, now: () => 1 });
  await ask(WS, ["acme/app", "acme/site.js"]);
  await ask(WS, ["acme/site.js", "acme/app"]);
  await ask(WS, ["acme/app"]);
  assert.deepEqual(minted, [["app", "site.js"], ["app"]]);
  assert.equal(await ask("ws_other", ["acme/app"]), null);
});

test("a push goes with a token made for exactly the environment's repositories, and one is made for many requests", async () => {
  const { w, assign } = await started();
  const site = github();
  const first = await w.out(assign, { address: `${GIT}/info/refs?service=git-receive-pack`, method: "GET", headers: { authorization: "Basic mine", "git-protocol": "version=2", "user-agent": "git/2.43.0" } }, { site });
  assert.deepEqual([first.status, first.state, first.tries.length], [200, "used", 2]);
  assert.deepEqual(JSON.parse(first.tries[0].body).repositories, ["app", "site.js"]);
  assert.deepEqual(first.tries[1].headers, { "accept-encoding": "identity", authorization: BASIC, "git-protocol": "version=2", "user-agent": "git/2.43.0" });
  const push = await w.out(assign, { address: `${GIT}/git-receive-pack`, body: "0000PACK", headers: { "content-type": "application/x-git-receive-pack-request" } }, { site });
  assert.deepEqual([push.tries.length, push.tries[0].body, push.tries[0].headers.authorization], [1, "0000PACK", BASIC]);
  const api = await w.out(assign, { address: `${API}/repos/acme/app/pulls`, body: "{}" }, { site });
  assert.deepEqual([api.tries.length, api.tries[0].headers.authorization], [1, `token ${TOKEN}`]);
  // Not kept for long, and not past one GitHub no longer takes.
  w.clock.at += 11 * 60_000;
  assert.equal((await w.out(assign, { address: `${API}/graphql`, body: "{}" }, { site })).tries[0].url, MINT);
  assert.equal((await w.out(assign, { address: `${API}/graphql`, body: "{}" }, { site: github({ answer: () => new Response("{}", { status: 401 }) }) })).status, 401);
  assert.equal((await w.out(assign, { address: `${API}/graphql`, body: "{}" }, { site })).tries[0].url, MINT);
});

test("a token GitHub made for anything but those repositories is not used", async () => {
  for (const granted of [() => [{ full_name: "acme/app" }], () => [{ full_name: "evil/app" }, { full_name: "acme/site.js" }], () => undefined, (names) => [...names, "more"].map((name) => ({ full_name: `acme/${name}` }))]) {
    const { w, assign } = await started();
    const out = await w.out(assign, { address: `${GIT}/git-receive-pack` }, { site: github({ granted }) });
    assert.deepEqual([out.code, sentTo(out).length], ["no_login", 0]);
  }
});

test("the workspace taken off the App's list is refused at once, token kept or not", async () => {
  const env = { ...more };
  const { w, assign } = await started({ more: env, runner: async () => new Response() });
  const ask = { address: `${GIT}/git-receive-pack` };
  assert.equal((await w.out(assign, ask, { site: github() })).state, "used");
  w.env.BOT_GITHUB_WORKSPACES = "";
  const out = await w.out(assign, ask, { site: github() });
  assert.deepEqual([out.code, out.tries.length], ["no_login", 0]);
});

test("a yes given while GitHub wasn't offered there doesn't cover it once it is", async () => {
  const { w } = await started({ more: { ...more, BOT_GITHUB_WORKSPACES: "" }, site: true });
  const first = w.assigns(w.server).at(-1);
  assert.deepEqual(first.logins.hosts, ["api.example.org"]);
  await w.frame(w.server, { type: "result", runId: first.runId, outcome: "finished", answer: "Done.", wallMs: 5 });
  w.env.BOT_GITHUB_WORKSPACES = more.BOT_GITHUB_WORKSPACES;
  await w.start();
  assert.equal(w.assigns(w.server).length, 1);
  const [now] = await w.app({ op: "logins-status" });
  // Neither note changed, and the approval says what did.
  assert.deepEqual([now.approved, now.changed, now.repos], [false, "github", REPOS]);
  await w.approve();
  assert.deepEqual((await w.start()).logins.hosts, ["github.com", "api.github.com", "api.example.org"]);
});

test("a yes taken back ends a run's GitHub access too", async () => {
  const { w, assign } = await started();
  assert.equal((await w.out(assign, { address: `${GIT}/git-receive-pack` }, { site: github() })).response.status, 200);
  assert.deepEqual(await w.app({ op: "logins-withdraw" }), [{ ok: true }, 200]);
  const after = await w.out(assign, { address: `${GIT}/git-receive-pack` }, { site: github() });
  assert.deepEqual([after.response.status, after.tries.length], [403, 0]);
});

test("a repository added to the note while it runs is not reached, and the next run waits for its person's yes", async () => {
  const { w, assign } = await started();
  w.notes[PROD] = w.notes[PROD].replace("acme/app", "acme/app, acme/secret");
  assert.equal((await w.out(assign, { address: "https://github.com/acme/secret.git/git-receive-pack" }, { site: github() })).code, "not_allowed");
  await w.frame(w.server, { type: "result", runId: assign.runId, outcome: "finished", answer: "Done.", wallMs: 5 });
  assert.equal((await w.out(assign, { address: `${GIT}/git-receive-pack` }, { site: github() })).code, "unknown_run");
  await w.start();
  assert.equal(w.assigns(w.server).length, 1);
});

test("what of GitHub gets the token, what goes with none, and what is not sent", () => {
  const what = (method, address) => githubRequest(new URL(address), method, REPOS);
  const all = (expected, list) => {
    for (const line of list) {
      const [method, address] = line.split(" ");
      assert.equal(what(method, address.startsWith("/") ? `${API}${address}` : `https://github.com/${address}`), expected, line);
    }
  };
  all("token", ["GET acme/app/info/refs?service=git-upload-pack", "POST acme/app/git-upload-pack", "POST Acme/App.git/git-receive-pack", "POST acme/site.js.git/git-receive-pack", "POST /graphql", "GET /", "GET /rate_limit", "GET /search/code?q=x", "GET /repos/acme/app", "GET /repos/acme/app/contents/src/auth/token.js?ref=x", "GET /repos/acme/app/git/ref/heads%2Fa%2Fb", "GET /repos/acme/app/contents/100%25.txt", "GET /repos/acme/app/contents/caf%C3%A9.md", "GET /repos/acme/app/branches/feature/x", "GET /repos/acme/app/contents/branches/a/protection", "DELETE /repos/acme/app/git/refs/heads/done", "PUT /repos/acme/app/pulls/5/merge", "POST /repos/acme/app/issues/5/comments", "POST /repos/acme/app/actions/workflows/ci.yml/dispatches", "GET /repos/acme/app/actions/jobs/1/logs", "GET /repositories/5/pulls?page=2"]);
  all("stranger", ["GET other/tool/releases/download/v1/tool.tar.gz", "GET other/lib/info/refs?service=git-upload-pack", "POST other/lib.git/git-upload-pack", "GET acme/app/settings/secrets", "GET login/oauth/authorize", "GET acme/app/info/refs"]);
  all(null, ["POST other/lib/git-receive-pack", "POST acme/app/settings/keys", "POST login/oauth/access_token", "POST acme/app/info/refs?service=git-receive-pack", "POST acme/app/git-receive-pack?x=1", "POST acme/app.git/info/lfs/objects/batch", "POST acme/app/../../other/lib%2Fgit-receive-pack", "POST acme/app/%2e%2e%2flib/git-receive-pack",
    "GET /repos/acme/secret", "GET /repos/acme/secret/contents/a", "PATCH /repos/acme/app", "DELETE /repos/acme/app", "POST /repos/acme/app/transfer", "POST /repos/acme/app/keys", "POST /repos/acme/app/hooks", "PUT /repos/acme/app/collaborators/evil", "GET /repos/acme/app/actions/secrets", "POST /repos/acme/app/actions/runners/registration-token", "PUT /repos/acme/app/actions/permissions", "PUT /repos/acme/app/branches/main/protection", "GET /repos/acme/app/branches/main/protection/required_status_checks", "DELETE /repos/acme/app/branches/feature/x/protection", "DELETE /repos/acme/app/branches/feature%2Fx/protection", "DELETE /repos/acme/app/branches/feature%2Fx%2Fprotection", "DELETE /repos/acme/app/branches/main/%70rotection", "DELETE /repos/acme/app/branches/main/%2570rotection", "GET /repositories/5/branches/feature/x/protection", "GET /repos/acme/app/contents/%25/%252e%252e/%252e%252e/x", "GET /repos/acme/app/contents/%c0%ae%c0%ae/x", "GET /repos/acme/app/environments", "POST /repos/acme/app/rulesets", "GET /repos/acme/app/contents/%2e%2e%2f%2e%2e%2f%2e%2e%2fsecret", "GET /repos/acme/app/contents/%252e%252e%252fsecret", "GET /repos/acme%2Fapp", "GET /repos/acme/app%2f..%2fsecret/contents/a",
    "POST /rate_limit", "POST /search/code", "POST /repositories/5/pulls", "GET /repositories/5", "GET /repositories/5/keys", "POST /app/installations/2/access_tokens", "GET /installation/repositories", "DELETE /installation/token", "GET /user", "POST /user/repos", "GET /orgs/acme", "GET /graphql", "POST /graphql?x=1"]);
  // The dots a URL already resolves are resolved before anything is asked.
  assert.equal(allowedAddress(`${API}/repos/acme/app/../secret/contents/a`, "GET", ["api.github.com"], REPOS), null);
  for (const host of ["gist.github.com", "uploads.github.com", "github.com.evil.example"]) assert.equal(allowedAddress(`https://${host}/acme/app`, "GET", ["github.com", "api.github.com"], REPOS), null);
});

test("a public page is asked for with no login at all", async () => {
  const { w, assign } = await started();
  const out = await w.out(assign, { address: "https://github.com/other/tool/releases/download/v1/x.gz", method: "GET", headers: { authorization: "Bearer mine", cookie: "mine" } }, { site: github({ answer: () => new Response(null, { status: 302, headers: { location: "https://objects.example/x" } }) }) });
  assert.deepEqual([out.status, out.state, out.tries.length], [302, "used", 1]);
  assert.deepEqual(out.tries[0].headers, { accept: "*/*", "accept-encoding": "identity" });
});

test("an answer that repeats the token is stopped, in git's spelling and the API's", async () => {
  for (const text of [TOKEN, BASIC.slice(6), Buffer.from(TOKEN).toString("hex")]) {
    const { w, assign } = await started();
    for (const address of [`${GIT}/git-upload-pack`, `${API}/graphql`]) assert.equal((await w.out(assign, { address }, { site: github({ answer: () => new Response(`x ${text} y`) }) })).text, "(cut)");
  }
});
