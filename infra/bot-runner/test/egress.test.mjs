/**
 * Environments and injected secrets in the runner (`src/egressPlan.js`, `src/egress.js`, `src/runner.js` `start`;
 * SUPA-208): the secrets become intercepts and never reach the container or the object's storage; the network setting
 * maps to `enableInternet` and passthroughs; a secret's handler sends its header to its own host and nowhere else.
 * Fake values throughout.
 *
 * Sabotage record (2026-12-12, temporary local edits, reverted): `leaksSecret` answering false makes "a secret in the
 * container's environment stops the run before it starts" fail; `injectFetch` skipping its host check makes "the
 * secret's handler refuses another host" fail; dropping the "not a secret's host" check in `egressPlan` makes "a
 * passthrough never replaces a secret's handler" fail.
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { allowFetch, egressPlan, injectFetch, leaksSecret, MAX_INTERCEPTS, registerEgress, secretsOf } from "../src/egressPlan.js";
import { prepareErrorOf, runCommand, runEnvOf } from "../src/scripts.js";

register("./stubs/loader.mjs", import.meta.url);
const { BotRunner } = await import("../src/runner.js");
const { AllowHost, InjectSecrets } = await import("../src/egress.js");
const { createGithubState, githubFetch } = await import("../src/githubCalls.js");

const MODEL = { host: "api.anthropic.com", header: "Authorization", value: "Bearer sk-ant-oat01-" + "m".repeat(40) };
const GRANT = { host: "mcp.example.invalid", header: "Authorization", value: "Bearer cat_" + "g".repeat(64) };
const NET = { host: "registry.npmjs.org", header: "Authorization", value: "Bearer net-" + "n".repeat(30) };
const ENVIRONMENT = { network: "allowlist", hosts: ["registry.npmjs.org", "*.pypi.org", "api.anthropic.com"], repos: ["acme/site"], setup: "npm ci", variables: { NODE_ENV: "production" } };
const run = (extra = {}) => ({ model: "claude-sonnet-5-5", mcpUrl: "https://mcp.example.invalid/mcp", env: { CLAUDE_CODE_OAUTH_TOKEN: "placeholder-injected", CONTEXT_TOKEN: "placeholder-injected" }, secrets: [MODEL, GRANT, NET], environment: ENVIRONMENT, ...extra });

test("successful GitHub logs are never cached", async () => {
  let calls = 0;
  const props = { state: createGithubState(), runKey: "run", cacheEnabled: true, reserveMode: "off" };
  const fetcher = async () => new Response(String(++calls));
  for (const path of ["/repos/acme/app/actions/runs/1/logs", "/repos/acme/app/actions/jobs/2/logs", "/repos/acme/app/actions/runs/1/attempts/1/logs"]) {
    const request = new Request(`https://api.github.com${path}`);
    assert.notEqual(await (await githubFetch(request, props, fetcher)).text(), await (await githubFetch(request, props, fetcher)).text());
  }
  assert.equal(calls, 6);
});

test("missing rate-limit headers leave the remaining count unknown instead of zero", async () => {
  const reset = String(Math.floor(Date.now() / 1000) + 3600);
  const strict = { state: createGithubState(), runKey: "run", cacheEnabled: false, reserveMode: "on" };
  let first = true;
  const fetcher = async () => {
    if (first) {
      first = false;
      return new Response("ok", { headers: { "x-ratelimit-reset": reset } });
    }
    return new Response("ok", { headers: { "x-ratelimit-remaining": "10", "x-ratelimit-reset": reset } });
  };
  const issue = new Request("https://api.github.com/repos/acme/app/issues/1");
  assert.equal((await githubFetch(issue, strict, fetcher)).status, 200);
  assert.equal((await githubFetch(issue, strict, fetcher)).status, 200, "a missing remaining header is unknown, not zero");

  const both = { state: createGithubState(), runKey: "run-2", cacheEnabled: false, reserveMode: "on" };
  const messages = [];
  const original = console.log;
  console.log = (message) => messages.push(JSON.parse(message));
  try {
    const missing = async () => new Response("ok");
    assert.equal((await githubFetch(issue, both, missing)).status, 200);
    assert.equal((await githubFetch(issue, both, missing)).status, 200);
  } finally {
    console.log = original;
  }
  const remaining = messages.filter((message) => message.event === "github_read_remaining");
  assert.equal(remaining.length, 2);
  assert.ok(remaining.every((message) => message.remaining === null));
});

test("low allowance refuses nonessential reads in enforce mode and reports them in log mode", async () => {
  const headers = { "x-ratelimit-remaining": "10", "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 3600) };
  const fetcher = async () => new Response("ok", { headers });
  const issue = new Request("https://api.github.com/repos/acme/app/issues/1");
  const main = new Request("https://api.github.com/repos/acme/app/branches/main");
  const strict = { state: createGithubState(), runKey: "run", cacheEnabled: false, reserveMode: "on" };
  await githubFetch(issue, strict, fetcher); // Establish the core rate counter.
  assert.equal((await githubFetch(issue, strict, fetcher)).status, 429);
  assert.equal((await githubFetch(main, strict, fetcher)).status, 200);
  const log = { ...strict, state: createGithubState(), reserveMode: "log" };
  await githubFetch(issue, log, fetcher);
  const messages = [];
  const original = console.log;
  console.log = (message) => messages.push(JSON.parse(message));
  try { assert.equal((await githubFetch(issue, log, fetcher)).status, 200); } finally { console.log = original; }
  assert.ok(messages.some((message) => message.event === "github_read_reserve" && message.wouldRefuse === true));
});

test("GitHub cache separates runs and Accept headers, caches only 200, and clears on writes", async () => {
  let calls = 0;
  const props = { state: createGithubState(), runKey: "run-a", cacheEnabled: true, reserveMode: "off" };
  const fetcher = async () => new Response(String(++calls), { status: 200 });
  const get = (accept = "application/vnd.github+json") => new Request("https://api.github.com/repos/acme/app", { headers: { accept } });
  assert.equal(await (await githubFetch(get(), props, fetcher)).text(), "1");
  assert.equal(await (await githubFetch(get(), props, fetcher)).text(), "1");
  assert.equal(await (await githubFetch(get("application/json"), props, fetcher)).text(), "2");
  assert.equal(await (await githubFetch(get(), { ...props, runKey: "run-b" }, fetcher)).text(), "3");
  await githubFetch(new Request("https://api.github.com/repos/acme/app", { method: "POST" }), props, fetcher);
  assert.equal(await (await githubFetch(get(), props, fetcher)).text(), "5");
  assert.equal(calls, 5);
});

test("GitHub cache never stores errors or non-200 answers, and bypasses search, GraphQL and rate_limit", async () => {
  let calls = 0;
  const props = { state: createGithubState(), runKey: "run", cacheEnabled: true, reserveMode: "off" };
  const fetcher = async (request) => {
    calls += 1;
    if (new URL(request.url).pathname === "/repos/acme/fail") throw new Error("temporary");
    return new Response("ok", { status: 403 });
  };
  const failed = new Request("https://api.github.com/repos/acme/fail");
  await assert.rejects(githubFetch(failed, props, fetcher), /temporary/);
  await assert.rejects(githubFetch(failed, props, fetcher), /temporary/);
  for (const path of ["/search/issues?q=x", "/graphql", "/rate_limit"]) {
    const request = new Request(`https://api.github.com${path}`);
    await githubFetch(request, props, fetcher);
    await githubFetch(request, props, fetcher);
  }
  assert.equal(calls, 8);
});

test("GitHub reservation is log-only by default, passes writes and bypass resources, and enforces the unknown-run cap only when on", async () => {
  let calls = 0;
  const props = { state: createGithubState(), runKey: "run", cacheEnabled: false, reserveMode: "log" };
  // One reset for the whole test: a new one starts a new budget, so a second passing in the middle lost the count.
  const reset = String(Math.floor(Date.now() / 1000) + 3600);
  const fetcher = async () => {
    calls += 1;
    return new Response("ok", { status: 200, headers: { "x-ratelimit-remaining": "10", "x-ratelimit-reset": reset } });
  };
  for (let i = 0; i < 31; i += 1) await githubFetch(new Request("https://api.github.com/repos/acme/app/actions/runs/100"), props, fetcher);
  assert.equal(calls, 31, "log mode never refuses");
  const strict = { ...props, state: createGithubState(), reserveMode: "on" };
  for (let i = 0; i < 30; i += 1) await githubFetch(new Request("https://api.github.com/repos/acme/app/actions/runs/200"), strict, fetcher);
  const capped = await githubFetch(new Request("https://api.github.com/repos/acme/app/actions/runs/200"), strict, fetcher);
  assert.equal(capped.status, 429);
  const write = await githubFetch(new Request("https://api.github.com/repos/acme/app", { method: "POST" }), strict, fetcher);
  assert.equal(write.status, 200);
  const search = await githubFetch(new Request("https://api.github.com/search/issues?q=x"), strict, fetcher);
  assert.equal(search.status, 200);
  const afterWrite = await githubFetch(new Request("https://api.github.com/repos/acme/app/actions/runs/200"), strict, fetcher);
  assert.equal(afterWrite.status, 429, "a write does not clear the read budget");
  assert.equal(calls, 63);
});

test("low allowance refuses non-main branches whose names end in main", async () => {
  const headers = { "x-ratelimit-remaining": "10", "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 3600) };
  const fetcher = async () => new Response("ok", { headers });
  const strict = { state: createGithubState(), runKey: "run", cacheEnabled: false, reserveMode: "on" };
  const at = (path) => new Request(`https://api.github.com/repos/acme/app/${path}`);
  await githubFetch(at("issues/1"), strict, fetcher);
  assert.equal((await githubFetch(at("commits/feature-main"), strict, fetcher)).status, 429);
  assert.equal((await githubFetch(at("commits/domain"), strict, fetcher)).status, 429);
  assert.equal((await githubFetch(at("branches/feature-main"), strict, fetcher)).status, 429);
  assert.equal((await githubFetch(at("commits/main"), strict, fetcher)).status, 200);
  assert.equal((await githubFetch(at("branches/main"), strict, fetcher)).status, 200);
  assert.equal((await githubFetch(at("compare/main...feature"), strict, fetcher)).status, 200);
});

test("a GET in flight during a write does not cache pre-write data or relearn run identities", async () => {
  let calls = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const props = { state: createGithubState(), runKey: "run", cacheEnabled: true, reserveMode: "off" };
  const fetcher = async (request) => {
    calls += 1;
    if (request.method === "POST") return new Response("written");
    if (calls === 1) {
      await gate;
      return Response.json({ id: 9, title: "old", head_branch: "main", workflow_runs: [{ id: 9, head_branch: "main" }] });
    }
    return Response.json({ id: 1, title: "new" });
  };
  const getPull = () => new Request("https://api.github.com/repos/acme/app/pulls/1");
  const slow = githubFetch(getPull(), props, fetcher);
  const write = await githubFetch(new Request("https://api.github.com/repos/acme/app/pulls/1", { method: "POST" }), props, fetcher);
  assert.equal(write.status, 200);
  release();
  assert.equal((await (await slow).json()).title, "old");
  const after = await (await githubFetch(getPull(), props, fetcher)).json();
  assert.equal(after.title, "new", "the pre-write response is not cached");
  assert.equal(calls, 3);

  let releaseRun;
  const runGate = new Promise((resolve) => { releaseRun = resolve; });
  const state = createGithubState();
  const runProps = { state, runKey: "run", cacheEnabled: false, reserveMode: "off" };
  const slowRun = githubFetch(new Request("https://api.github.com/repos/acme/app/actions/runs/55"), runProps, async () => {
    await runGate;
    return Response.json({ id: 55, head_branch: "main" });
  });
  await githubFetch(new Request("https://api.github.com/repos/acme/app/actions/runs/56", { method: "POST" }), runProps, async () => new Response("written", { status: 201 }));
  releaseRun();
  await slowRun;
  assert.equal(state.runs.has("55"), false, "a pre-write response is not learned after the write");
});

test("GitHub reservation learns pull request head checks and keeps unknown check reads capped", async () => {
  const props = { state: createGithubState(), runKey: "run", cacheEnabled: false, reserveMode: "on" };
  const headers = { "x-ratelimit-remaining": "10", "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 3600) };
  const fetcher = async (request) => {
    const path = new URL(request.url).pathname;
    if (path.endsWith("/pulls/4/commits")) return Response.json([{ sha: "abc123" }], { headers });
    if (path.endsWith("/commits/abc123/check-runs")) return Response.json({ check_runs: [{ id: 77 }] }, { headers });
    return Response.json({ id: 77 }, { headers });
  };
  await githubFetch(new Request("https://api.github.com/repos/acme/app/pulls/4/commits"), props, fetcher);
  await githubFetch(new Request("https://api.github.com/repos/acme/app/commits/abc123/check-runs"), props, fetcher);
  assert.equal((await githubFetch(new Request("https://api.github.com/repos/acme/app/check-runs/77"), props, fetcher)).status, 200);
  for (let i = 0; i < 30; i += 1) await githubFetch(new Request(`https://api.github.com/repos/acme/app/check-runs/${100 + i}`), props, fetcher);
  assert.equal((await githubFetch(new Request("https://api.github.com/repos/acme/app/check-runs/999"), props, fetcher)).status, 429);
});

test("GitHub allowlist writes invalidate runner answers", async () => {
  const routes = [];
  registerEgress({ route: (route) => routes.push(route) }, egressPlan(run()), { runnerKey: "runner", runKey: "run", cacheEnabled: true, reserveMode: "off" });
  const github = routes.find((route) => route.host === "github.com" && route.protocol === "https");
  assert.equal(github.props.runnerKey, "runner");
  assert.equal(github.props.runKey, "run");
});

test("a wildcard github.com allow intercept carries the runner routing props", () => {
  const routes = [];
  const plan = egressPlan(run({ environment: { ...ENVIRONMENT, hosts: ["*.github.com"] } }));
  registerEgress({ route: (route) => routes.push(route) }, plan, { runnerKey: "runner", runKey: "run", cacheEnabled: true, reserveMode: "off" });
  const wildcard = routes.find((route) => route.host === "*.github.com" && route.protocol === "https");
  assert.equal(wildcard.props.runnerKey, "runner");
  assert.equal(wildcard.props.runKey, "run");
});

test("allowlist: closed, secrets' hosts first, then each listed host and github.com let through on both protocols", () => {
  const plan = egressPlan(run());
  assert.equal(plan.enableInternet, false);
  assert.deepEqual(
    plan.intercepts.map((each) => `${each.kind} ${each.protocol} ${each.host}`),
    [
      "inject https api.anthropic.com",
      "inject https mcp.example.invalid",
      "inject https registry.npmjs.org",
      "allow https *.pypi.org",
      "allow https github.com",
      "allow https api.github.com",
      "allow http *.pypi.org",
      "allow http github.com",
      "allow http api.github.com",
    ],
  );
  assert.deepEqual(plan.intercepts[0].props, MODEL);
});

test("a passthrough never replaces a secret's handler", () => {
  const plan = egressPlan(run());
  for (const secret of [MODEL, GRANT, NET]) {
    const forHost = plan.intercepts.filter((each) => each.host === secret.host && each.protocol === "https");
    assert.deepEqual(forHost.map((each) => each.kind), ["inject"], secret.host);
  }
});

test("none: closed but for the secrets' hosts; full and no environment: open, with only the secrets intercepted", () => {
  const none = egressPlan(run({ environment: { ...ENVIRONMENT, network: "none" } }));
  assert.equal(none.enableInternet, false);
  assert.deepEqual(none.intercepts.map((each) => each.host), ["api.anthropic.com", "mcp.example.invalid", "registry.npmjs.org"]);
  const full = egressPlan(run({ environment: { ...ENVIRONMENT, network: "full" } }));
  assert.equal(full.enableInternet, true);
  assert.deepEqual(full.intercepts.map((each) => each.kind), ["inject", "inject", "inject", "allow", "allow"]);
  const noEnvironment = egressPlan(run({ environment: null }));
  assert.equal(noEnvironment.enableInternet, true);
  assert.deepEqual(noEnvironment.intercepts.map((each) => each.kind), ["inject", "inject", "inject"]);
});

test("malformed secrets are dropped, a host keeps its first, and the intercepts stay under Cloudflare's ceiling", () => {
  const kept = secretsOf({ secrets: [MODEL, { ...MODEL, value: "Bearer other" }, { host: "*.example.com", header: "x", value: "v" }, { host: "a.example.com", header: "Host", value: "v" }, { host: "https://b.example.com", header: "x", value: "v" }, { host: "c.example.com", header: "x", value: "v\nInjected: 1" }] });
  assert.deepEqual(kept, [MODEL]);
  const many = egressPlan(run({ environment: { ...ENVIRONMENT, hosts: Array.from({ length: 64 }, (_, i) => `h${i}.example.com`) } }));
  assert.equal(many.intercepts.length, MAX_INTERCEPTS);
  assert.ok(many.dropped > 0);
});

test("the secret's handler sets its header on its own host and hands redirects back", async () => {
  const sent = [];
  const fetcher = async (request) => (sent.push(request), new Response("ok"));
  const answer = await injectFetch(new Request("https://api.anthropic.com/v1/messages", { headers: { Authorization: "Bearer placeholder-injected", "anthropic-beta": "oauth-2025-04-20" } }), MODEL, fetcher);
  assert.equal(answer.status, 200);
  assert.equal(sent[0].headers.get("authorization"), MODEL.value);
  assert.equal(sent[0].headers.get("anthropic-beta"), "oauth-2025-04-20");
  assert.equal(sent[0].redirect, "manual");
  // Through the entrypoint the same way, its props from the intercept.
  const entry = new InjectSecrets({ props: MODEL }, {});
  assert.equal((await entry.fetch(new Request("https://evil.example.com/"))).status, 403);
});

test("a counted answer passes through the entrypoint and is told to the gateway without holding the box", async (t) => {
  const told = [], jobs = [], kept = [];
  const text = 'event: message_start\ndata: {"message":{"model":"claude-haiku-5-5","usage":{"input_tokens":5,"output_tokens":2}}}\n\n';
  t.mock.method(globalThis, "fetch", async () => new Response(text));
  t.mock.method(console, "log", () => {});
  const count = { workspaceId: "ws_1", bot: "ledger", owner: "@nora", run: "c1", part: "turn", model: "claude-haiku-5-5", price: null };
  const env = { GATEWAY: { fetch: async (request) => { told.push([new URL(request.url).pathname, await request.json()]); return Response.json({ ok: true }); } }, BOT_RUNNER_DO: { idFromName: (name) => name, get: (name) => ({ answered: async (answer) => { kept.push([name, answer.run, answer.tokens.output]); } }) } };
  const entry = new InjectSecrets({ props: { ...MODEL, count }, waitUntil: (job) => jobs.push(job) }, env);
  const answer = await entry.fetch(new Request("https://api.anthropic.com/v1/messages", { method: "POST", body: "{}", headers: { "x-context-work": "t-2 card-lookup" } }));
  assert.equal(await answer.text(), text);
  await Promise.all(jobs);
  assert.deepEqual([told.length, told[0][0], told[0][1].use.run, told[0][1].use.named, told[0][1].use.output], [1, "/runner/use", "c1:t-2", ["card-lookup"], 2]);
  assert.deepEqual(kept, [["ws_1:ledger", "c1", 2]], "and to the bot's own object, for the limit of a run that ends with no result");
});

test("the public gateway health probe can opt out of injected authorization", async () => {
  const sent = [];
  const request = new Request("https://context.lc/mcp", {
    method: "POST",
    headers: { "x-context-health-check": "1", "content-type": "application/json" },
    body: "{}",
  });
  const answer = await injectFetch(request, { host: "context.lc", header: "Authorization", value: "Bearer private" }, (forwarded) => (sent.push(forwarded), new Response("ok")));
  assert.equal(answer.status, 200);
  assert.equal(sent[0].headers.has("authorization"), false);
  assert.equal(sent[0].headers.has("x-context-health-check"), false);
});

test("the gateway health probe opt-out also covers the MCP gateway host", async () => {
  const sent = [];
  const request = new Request("https://mcp.context.lc/mcp", { method: "POST", headers: { "x-context-health-check": "1" }, body: "{}" });
  await injectFetch(request, { host: "mcp.context.lc", header: "Authorization", value: "Bearer private" }, (forwarded) => (sent.push(forwarded), new Response("ok")));
  assert.equal(sent[0].headers.has("authorization"), false);
  assert.equal(sent[0].headers.has("x-context-health-check"), false);
});

test("the secret's handler refuses another host, plain HTTP and another port", async () => {
  let reached = 0;
  const fetcher = async () => ((reached += 1), new Response("ok"));
  for (const url of ["https://evil.example.com/", "https://api.anthropic.com.evil.example.com/", "http://api.anthropic.com/", "https://api.anthropic.com:8443/"]) {
    assert.equal((await injectFetch(new Request(url), MODEL, fetcher)).status, 403, url);
  }
  assert.equal(reached, 0);
});

test("a passthrough lets only its own host, and its own protocol, through", async () => {
  let reached = 0;
  const fetcher = async () => ((reached += 1), new Response("ok"));
  const props = { host: "*.pypi.org", protocol: "https" };
  assert.equal((await allowFetch(new Request("https://files.pypi.org/x"), props, fetcher)).status, 200);
  assert.equal((await allowFetch(new Request("https://evil.example.com/x"), props, fetcher)).status, 403);
  assert.equal((await allowFetch(new Request("http://files.pypi.org/x"), props, fetcher)).status, 403);
  assert.equal(reached, 1);
  assert.equal(typeof new AllowHost({ props }, {}).fetch, "function");
});

test("the run's environment: variables, placeholders and the CA, with the run's own lines winning", () => {
  const env = runEnvOf(run({ environment: { ...ENVIRONMENT, variables: { NODE_ENV: "production", PATH: "/evil", HOME: "/evil", lower: "x", LD_PRELOAD: "/tmp/x.so" } } }), { PATH: "/usr/bin", HOME: "/home/bot" });
  assert.equal(env.LD_PRELOAD, undefined);
  assert.equal(env.NODE_ENV, "production");
  assert.equal(env.PATH, "/usr/bin");
  assert.equal(env.HOME, "/home/bot");
  assert.equal(env.lower, undefined);
  assert.equal(env.REPOS, "acme/site");
  assert.equal(env.SETUP, "npm ci");
  assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, "placeholder-injected");
  assert.match(env.NODE_EXTRA_CA_CERTS, /cloudflare-containers-ca\.crt$/);
  assert.equal(runEnvOf(run({ environment: { ...ENVIRONMENT, repos: ["../../etc", "acme/ok"] } }), {}).REPOS, "acme/ok");
  // The script reads them from the environment, never from its arguments.
  const [, , script] = runCommand();
  assert.match(script, /done <<< "\$\{REPOS:-\}"/);
  assert.equal(script.includes("acme/site"), false);
});

test("the leak check finds a secret's value, with or without its scheme, anywhere in the environment", () => {
  const secrets = [MODEL, NET];
  assert.equal(leaksSecret(runEnvOf(run(), {}), secrets), false);
  assert.equal(leaksSecret({ X: MODEL.value }, secrets), true);
  assert.equal(leaksSecret({ CLAUDE_CODE_OAUTH_TOKEN: MODEL.value.replace(/^Bearer /, "") }, secrets), true);
  assert.equal(leaksSecret({ MCP_CONFIG: `{"token":"${NET.value.slice(7)}"}` }, secrets), true);
});

test("a failed preparation is named for the run's last error", () => {
  assert.equal(prepareErrorOf("ok"), null);
  assert.equal(prepareErrorOf(""), null);
  assert.match(prepareErrorOf("repos"), /repository/);
  assert.match(prepareErrorOf("setup:2"), /exit 2/);
  assert.match(prepareErrorOf("setup:124"), /out of time/);
});

// ── The Durable Object's start, with Cloudflare stubbed ──

function world(answer, extraEnv = {}) {
  const order = [];
  const stored = [];
  const values = new Map([["who", { workspaceId: "ws_1", bot: "ledger", owner: "@nora", botName: "Ledger" }], ["queue", [{ type: "mail", note: "a/mail/nora.md" }]]]);
  const storage = {
    async get(key) {
      return values.get(key);
    },
    async put(key, value) {
      const entries = typeof key === "string" ? { [key]: value } : key;
      stored.push(JSON.stringify(entries));
      for (const [k, v] of Object.entries(entries)) values.set(k, v);
    },
    async delete(key) {
      values.delete(key);
    },
    async setAlarm() {},
    async getAlarm() {
      return null;
    },
  };
  const container = {
    running: false,
    interceptOutboundHttps: (host, handler) => order.push(["https", host, handler]),
    interceptOutboundHttp: (host, handler) => order.push(["http", host, handler]),
    start(options) {
      order.push(["start", options]);
      this.running = true;
    },
    async setInactivityTimeout() {},
    async destroy() {
      this.running = false;
    },
    async exec(command, options) {
      order.push(["exec", command, options]);
      return { exitCode: Promise.resolve(0), output: async () => ({ stdout: new Uint8Array() }) };
    },
  };
  const exports = { InjectSecrets: ({ props }) => ({ kind: "inject", props }), AllowHost: ({ props }) => ({ kind: "allow", props }) };
  const gatewayCalls = [];
  const env = { ...extraEnv, GATEWAY: { fetch: async (request) => (gatewayCalls.push({ path: new URL(request.url).pathname, body: await request.json() }), Response.json(request.url.endsWith("/runner/start") ? answer : { ok: true })) } };
  const runner = new BotRunner({ storage, container, exports, waitUntil() {}, blockConcurrencyWhile: (fn) => fn() }, env);
  return { runner, order, stored, values, gatewayCalls };
}

test("start registers every intercept before the container starts, closed for an allowlist, and asks to inject", async () => {
  const { runner, order, gatewayCalls, stored, values } = world({ run: run() });
  await runner.start();
  const startAt = order.findIndex(([kind]) => kind === "start");
  assert.ok(startAt > 0);
  assert.ok(order.slice(0, startAt).every(([kind]) => kind === "https" || kind === "http"));
  assert.deepEqual(order[startAt][1], { enableInternet: false });
  // Its answers are counted for this bot, on a run id kept for the refresh.
  const { count, ...props } = order[0][2].props;
  assert.deepEqual([order[0][2].kind, props], ["inject", MODEL]);
  assert.deepEqual([count.workspaceId, count.bot, count.part, count.run], ["ws_1", "ledger", "turn", stored.find((each) => JSON.stringify(each).includes("countId")) && values.get("run").countId]);
  assert.equal(gatewayCalls[0].body.inject, true);
  // The CA is trusted as root, then the run starts as the bot.
  const execs = order.filter(([kind]) => kind === "exec");
  assert.equal(execs[0][2].user, "0:0");
  assert.equal(execs[1][2].user, "1000:1000");
});

test("no secret value is ever in the container's exec environment or the object's storage", async () => {
  const { runner, order, stored, values } = world({ run: run() });
  await runner.start();
  assert.equal(values.get("state"), "running");
  const execs = order.filter(([kind]) => kind === "exec");
  const everything = JSON.stringify([...execs.map(([, command, options]) => [command, options]), ...stored]);
  for (const secret of [MODEL, GRANT, NET]) {
    assert.equal(everything.includes(secret.value), false, secret.host);
    assert.equal(everything.includes(secret.value.replace(/^Bearer /, "")), false, secret.host);
  }
  assert.equal(execs[1][2].env.NODE_ENV, "production");
});

test("a secret in the container's environment stops the run before it starts", async () => {
  const { runner, order, values } = world({ run: run({ env: { CLAUDE_CODE_OAUTH_TOKEN: MODEL.value.replace(/^Bearer /, ""), CONTEXT_TOKEN: "placeholder-injected" } }) });
  await runner.start();
  assert.equal(order.some(([kind]) => kind === "start" || kind === "exec"), false);
  assert.equal(values.get("state"), "idle");
  assert.match(values.get("lastError"), /secret/);
});

test("a full environment starts with the internet open and only the secrets intercepted", async () => {
  const { runner, order } = world({ run: run({ environment: { ...ENVIRONMENT, network: "full" } }) });
  await runner.start();
  assert.deepEqual(order.find(([kind]) => kind === "start")[1], { enableInternet: true });
  assert.equal(order.filter(([kind]) => kind === "https" || kind === "http").length, 5);
});

test("a skipped environment tells its person why", async () => {
  const { runner, values } = world({ skip: "bad environment" });
  await runner.start();
  assert.match(values.get("lastError"), /environment note has a mistake/);
});

test("a git write through the github.com inject handler clears the runner's cached GitHub answers, a read does not", async (t) => {
  let invalidated = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const runner = { invalidateGithub: async () => { invalidated += 1; await gate; return true; } };
  const env = { BOT_RUNNER_DO: { idFromString: (id) => id, get: (id) => (id === "obj-1" ? runner : null) } };
  let forwarded = 0;
  t.mock.method(globalThis, "fetch", async () => ((forwarded += 1), new Response("ok")));
  const entry = new InjectSecrets({ props: { host: "github.com", header: "Authorization", value: "Bearer fake-git", runnerKey: "obj-1" } }, env);
  const headers = { Authorization: "Bearer placeholder" };
  assert.equal((await entry.fetch(new Request("https://github.com/acme/app.git/info/refs?service=git-upload-pack", { headers }))).status, 200);
  assert.equal(invalidated, 0, "reads leave cached answers alone");
  const before = forwarded;
  const write = entry.fetch(new Request("https://github.com/acme/app.git/git-receive-pack", { method: "POST", body: "x", headers }));
  await Promise.resolve();
  assert.equal(invalidated, 1, "a push starts the clear before it goes out");
  assert.equal(forwarded, before, "the push is not forwarded while the clear is pending");
  release();
  assert.equal((await write).status, 200);
  assert.equal(forwarded, before + 1);
});

test("a git write through the github.com allow handler also waits for the runner's GitHub answers to clear", async (t) => {
  let invalidated = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const runner = { invalidateGithub: async () => { invalidated += 1; await gate; return true; } };
  const env = { BOT_RUNNER_DO: { idFromString: (id) => id, get: (id) => (id === "obj-1" ? runner : null) } };
  let forwarded = 0;
  t.mock.method(globalThis, "fetch", async () => ((forwarded += 1), new Response("ok")));
  const entry = new AllowHost({ props: { host: "github.com", protocol: "https", runnerKey: "obj-1" } }, env);
  assert.equal((await entry.fetch(new Request("https://github.com/acme/app.git/info/refs?service=git-upload-pack"))).status, 200);
  assert.equal(invalidated, 0, "reads leave cached answers alone");
  const before = forwarded;
  const write = entry.fetch(new Request("https://github.com/acme/app.git/git-receive-pack", { method: "POST", body: "x" }));
  await Promise.resolve();
  assert.equal(invalidated, 1);
  assert.equal(forwarded, before, "the push is not forwarded while the clear is pending");
  release();
  assert.equal((await write).status, 200);
  assert.equal(forwarded, before + 1);
});

test("a failed github.com write invalidation is logged and does not block the write", async (t) => {
  const runner = { invalidateGithub: () => { throw new Error("object unavailable"); } };
  const env = { BOT_RUNNER_DO: { idFromString: (id) => id, get: () => runner } };
  t.mock.method(globalThis, "fetch", async () => new Response("ok"));
  const logs = [];
  t.mock.method(console, "log", (message) => logs.push(message));
  const entry = new AllowHost({ props: { host: "github.com", protocol: "https", runnerKey: "obj-1" } }, env);
  const answer = await entry.fetch(new Request("https://github.com/acme/app.git/git-receive-pack", { method: "POST", body: "x" }));
  assert.equal(answer.status, 200);
  assert.ok(logs.some((message) => JSON.parse(message).event === "github_invalidate_failed"));
});

test("an actions GET whose body parses across a write does not cache or relearn after the write", async () => {
  let calls = 0;
  let release;
  let started;
  const gate = new Promise((resolve) => { release = resolve; });
  const reading = new Promise((resolve) => { started = resolve; });
  const props = { state: createGithubState(), runKey: "run", cacheEnabled: true, reserveMode: "off" };
  const fetcher = async (request) => {
    calls += 1;
    if (request.method === "POST") return new Response("written");
    if (calls > 1) return Response.json({ workflow_runs: [{ id: 10, head_branch: "feature" }] });
    const stream = new ReadableStream({
      async pull(controller) {
        started();
        await gate;
        controller.enqueue(new TextEncoder().encode(JSON.stringify({ workflow_runs: [{ id: 9, head_branch: "main", head_sha: "abc" }] })));
        controller.close();
      },
    });
    return new Response(stream, { status: 200, headers: { "content-type": "application/json", "x-ratelimit-remaining": "10", "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 3600) } });
  };
  const get = () => new Request("https://api.github.com/repos/acme/app/actions/runs");
  const slow = githubFetch(get(), props, fetcher);
  await reading;
  const write = await githubFetch(new Request("https://api.github.com/repos/acme/app/actions/runs", { method: "POST" }), props, fetcher);
  assert.equal(write.status, 200);
  release();
  assert.equal((await slow).status, 200);
  assert.equal(props.state.runs.has("9"), false, "a pre-write response is not learned after the write");
  assert.equal(props.state.commits.size, 0);
  assert.equal(props.state.cache.size, 0, "a pre-write response is not cached after the write");
  assert.equal(props.state.counters.get("actions:https://api.github.com"), null, "a pre-write response does not overwrite the write's counter");
  const next = await (await githubFetch(get(), props, fetcher)).json();
  assert.equal(next.workflow_runs[0].id, 10, "the next GET reaches upstream after the write");
  assert.equal(calls, 3);
});

test("the runner's write invalidation keeps the read budget and drops cached answers and learned identities", () => {
  const { runner } = world({ run: run() });
  const state = createGithubState();
  state.cache.set("key", { response: new Response("old"), expires: Date.now() + 60_000 });
  state.budgets.set("run:core", { reset: 0, count: 30, unknown: 0 });
  state.runs.set("55", true);
  state.commits.add("abc");
  runner.githubState = state;
  assert.equal(runner.invalidateGithub(), true);
  assert.equal(state.cache.size, 0);
  assert.equal(state.runs.size, 0);
  assert.equal(state.commits.size, 0);
  assert.equal(state.budgets.get("run:core").count, 30, "the per-reset read budget survives a write");
});

test("trailing-dot GitHub hosts still route through the runner and clear cache on writes", async (t) => {
  let githubCalls = 0;
  let invalidated = 0;
  let forwarded = 0;
  const runner = {
    githubCall: async (request) => {
      githubCalls += 1;
      return new Response(`github:${new URL(request.url).hostname}`);
    },
    invalidateGithub: async () => {
      invalidated += 1;
      return true;
    },
  };
  const env = { BOT_RUNNER_DO: { idFromString: (id) => id, get: (id) => (id === "obj-1" ? runner : null) } };
  t.mock.method(globalThis, "fetch", async () => ((forwarded += 1), new Response("direct")));
  const inject = new InjectSecrets({ props: { host: "api.github.com", header: "Authorization", value: "Bearer fake-token", runnerKey: "obj-1" } }, env);
  assert.equal(await (await inject.fetch(new Request("https://api.github.com./repos/acme/app"))).text(), "github:api.github.com.");
  assert.equal(githubCalls, 1);
  assert.equal(forwarded, 0);

  const gitInject = new InjectSecrets({ props: { host: "github.com", header: "Authorization", value: "Bearer fake-git", runnerKey: "obj-1" } }, env);
  assert.equal((await gitInject.fetch(new Request("https://github.com./acme/app.git/git-receive-pack", { method: "POST", body: "x" }))).status, 200);
  assert.equal(invalidated, 1, "a dotted github.com write clears cached answers before forwarding");
  assert.equal(forwarded, 1);

  const allow = new AllowHost({ props: { host: "api.github.com", protocol: "https", runnerKey: "obj-1" } }, env);
  assert.equal(await (await allow.fetch(new Request("https://api.github.com./repos/acme/app"))).text(), "github:api.github.com.");
  assert.equal(githubCalls, 2);
  assert.equal(forwarded, 1);

  const allowGit = new AllowHost({ props: { host: "github.com", protocol: "https", runnerKey: "obj-1" } }, env);
  assert.equal((await allowGit.fetch(new Request("https://github.com./acme/app.git/git-receive-pack", { method: "POST", body: "x" }))).status, 200);
  assert.equal(invalidated, 2);
  assert.equal(forwarded, 2);

  const legacyAllow = new AllowHost({ props: { host: "api.github.com", protocol: "https" } }, env);
  assert.equal(await (await legacyAllow.fetch(new Request("https://api.github.com/repos/acme/app"))).text(), "direct", "an intercept without a runner key keeps the old passthrough");
});

test("AllowHost validates its own host and protocol before routing api.github.com to the runner", async (t) => {
  let githubCalls = 0;
  let invalidated = 0;
  let forwarded = 0;
  const runner = {
    githubCall: async () => ((githubCalls += 1), new Response("github")),
    invalidateGithub: async () => ((invalidated += 1), true),
  };
  const env = { BOT_RUNNER_DO: { idFromString: (id) => id, get: (id) => (id === "obj-1" ? runner : null) } };
  t.mock.method(globalThis, "fetch", async () => ((forwarded += 1), new Response("direct")));
  const allow = new AllowHost({ props: { host: "github.com", protocol: "https", runnerKey: "obj-1" } }, env);
  assert.equal((await allow.fetch(new Request("https://api.github.com/repos/acme/app/issues/1"))).status, 403);
  assert.equal(githubCalls, 0, "a github.com intercept does not reach api.github.com");
  assert.equal(forwarded, 0);
  assert.equal((await allow.fetch(new Request("https://api.github.com/repos/acme/app/issues/1", { method: "POST" }))).status, 403);
  assert.equal(invalidated, 0, "a refused Host mismatch does not clear the runner's cache");
  const httpMismatch = new AllowHost({ props: { host: "api.github.com", protocol: "https", runnerKey: "obj-1" } }, env);
  assert.equal((await httpMismatch.fetch(new Request("http://api.github.com/repos/acme/app/issues/1"))).status, 403);
  assert.equal(githubCalls, 0);
  assert.equal((await allow.fetch(new Request("https://github.com/acme/app"))).status, 200);
  assert.equal(forwarded, 1);
  const wildcard = new AllowHost({ props: { host: "*.github.com", protocol: "https", runnerKey: "obj-1" } }, env);
  assert.equal(await (await wildcard.fetch(new Request("https://api.github.com./repos/acme/app"))).text(), "github");
  assert.equal(githubCalls, 1, "a wildcard that covers api.github.com may still route it");
});

test("tokenless and token-bearing GitHub reads do not share cached answers", async () => {
  let calls = 0;
  const props = { state: createGithubState(), runKey: "run", cacheEnabled: true, reserveMode: "off" };
  const fetcher = async () => new Response(String(++calls));
  const issue = new Request("https://api.github.com/repos/acme/app/issues/1");
  assert.equal(await (await githubFetch(issue, props, fetcher)).text(), "1");
  assert.equal(await (await githubFetch(issue, { ...props, tokenless: true }, fetcher)).text(), "2");
  assert.equal(await (await githubFetch(issue, { ...props, tokenless: true }, fetcher)).text(), "2");
  assert.equal(await (await githubFetch(issue, props, fetcher)).text(), "1");
  assert.equal(calls, 2);
});

test("successive main runs on one runner get distinct GitHub run keys and do not share cached workflow lists", async (t) => {
  let upstream = 0;
  t.mock.method(globalThis, "fetch", async () => {
    upstream += 1;
    return Response.json({ workflows: [{ id: 1, name: "deploy" }] });
  });
  const { runner, order, values } = world({ run: run() }, { GITHUB_READ_CACHE: "1", GITHUB_CALL_RESERVE: "log" });
  await runner.start();
  const apiProps = () => order.filter(([kind, host, handler]) => kind === "https" && host === "api.github.com" && handler.props?.runnerKey !== undefined).at(-1)[2].props;
  const first = apiProps();
  assert.notEqual(first.runKey, "", "a normal run gets a non-empty run key");
  assert.equal(first.runKey, values.get("run").countId);
  const workflows = () => new Request("https://api.github.com/repos/acme/app/actions/workflows");
  assert.equal((await (await runner.githubCall(workflows(), first)).json()).workflows[0].id, 1);
  await runner.githubCall(workflows(), first);
  assert.equal(upstream, 1, "the same run uses its cache");
  values.set("state", "idle");
  values.set("queue", [{ type: "mail", note: "b/mail/nora.md" }]);
  await runner.start();
  const second = apiProps();
  assert.notEqual(second.runKey, "", "the next run also gets a non-empty run key");
  assert.notEqual(second.runKey, first.runKey, "successive runs do not share a run key");
  await runner.githubCall(workflows(), second);
  assert.equal(upstream, 2, "the next run does not read the first run's cached workflow list");
  const budgets = [...runner.githubState.budgets.keys()];
  assert.ok(budgets.includes(`${first.runKey}:actions`));
  assert.ok(budgets.includes(`${second.runKey}:actions`));
});

test("the runner's githubCall accepts a trailing-dot api.github.com host", async (t) => {
  const { runner } = world({ run: run() });
  t.mock.method(globalThis, "fetch", async () => new Response("ok"));
  const response = await runner.githubCall(new Request("https://api.github.com./repos/acme/app"), { runKey: "run", cacheEnabled: false, reserveMode: "off" });
  assert.equal(response.status, 200);
});

test("expired GitHub read cache entries are swept even when their key is never asked for again", async () => {
  const state = createGithubState();
  state.cache.set("old-key", { response: new Response("old"), expires: 1 });
  const props = { state, runKey: "run", cacheEnabled: true, reserveMode: "off" };
  const response = await githubFetch(new Request("https://api.github.com/repos/acme/app/issues/1"), props, async () => new Response("new"));
  assert.equal(await response.text(), "new");
  assert.equal(state.cache.has("old-key"), false);
  assert.equal(state.cache.size, 1);
});
