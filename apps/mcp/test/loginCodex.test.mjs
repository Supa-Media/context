/**
 * Codex on a ChatGPT sign-in, for a bot's run on its person's own computer (`src/http/codexSignIn.js`; SUPA-316,
 * docs/decisions/app-and-console/computer-logins.md). The attacks: another page of the person's ChatGPT account, naming
 * an account or a route of the tool's own, a colleague's sign-in, a sign-in in an answer, and an answer that outlives its run.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { beforeEach, test } from "node:test";

import { allowedAddress } from "../src/botRunner/computerLogins.js";
import { environmentSignInFacts, saveEnvironmentCodex } from "../src/botRunner/environmentSignIns.js";
import { busyWhy, forgetAccounts } from "../src/http/codexSignIn.js";
import { TOKEN } from "./botOnMachineWorld.mjs";
import { protocol } from "./machineWorld.mjs";
import { chatgptOf, loginWorld, PRIVATE } from "./loginOutWorld.mjs";

const HOST = "https://chatgpt.com";
const RESPONSES = `${HOST}/backend-api/codex/responses`;
const CHECK = `${HOST}/backend-api/wham/accounts/check`;
const ONE = chatgptOf("one");
const TWO = chatgptOf("two");
beforeEach(forgetAccounts);

/** The bot runner's binding: ChatGPT's account check, and `answer(url, init, n)` for all else. `seen` is everything asked. */
function chatgpt(answer = () => new Response("ok"), { route = "NO_CONSTRAINT", check = () => null } = {}) {
  const seen = [];
  const runner = async (url, init) => {
    const headers = new Headers(init.headers);
    const ask = { url, method: init.method ?? "GET", headers: Object.fromEntries(headers), body: init.body == null ? null : await new Response(init.body).text(), signal: init.signal, redirect: init.redirect };
    seen.push(ask);
    if (url === CHECK) return check(ask) ?? Response.json({ accounts: [{ id: headers.get("chatgpt-account-id"), workspace_backend_origin: "NO_CONSTRAINT", account_routing_override: route, email: "nora@example.org" }] });
    return await answer(url, init, seen.filter((each) => each.url !== CHECK).length);
  };
  return { runner, seen, asked: () => seen.filter((each) => each.url !== CHECK) };
}
const started = async (c, options = {}) => {
  const w = await loginWorld({ signIn: false, chatgpt: [ONE], runner: c.runner, ...options });
  return { w, assign: await w.start() };
};
const ask = { address: RESPONSES };

test("the run is told Codex is signed in, and is sent no sign-in", async () => {
  const c = chatgpt();
  const { w, assign } = await started(c);
  assert.deepEqual([assign.logins.codex, assign.logins.hosts], ["sign-in", ["chatgpt.com", "api.example.org"]]);
  assert.equal(protocol.invalid("Assign", assign), null);
  for (const never of [ONE.access_token, ONE.refresh_token, ONE.account_id]) assert.equal(JSON.stringify(w.server.sent).includes(never), false);
  // With no way out, as in a preview, it is not offered at all.
  const none = await started({ runner: undefined });
  assert.deepEqual([none.assign.logins.codex, none.assign.logins.hosts], [undefined, ["api.example.org"]]);
});

test("a request leaves by the runner's way out with the person's sign-in, and the answer comes back and is counted", async () => {
  const c = chatgpt(() => new Response(`data: ${JSON.stringify({ response: { model: "gpt-test", usage: { input_tokens: 7, output_tokens: 3 } } })}\n\n`, { headers: { "content-type": "text/event-stream", "x-codex-turn-state": "s1", "set-cookie": "a=b" } }), { route: "us" });
  const { w, assign } = await started(c);
  const out = await w.out(assign, { ...ask, headers: { authorization: "Bearer mine", "chatgpt-account-id": "acct-victim", "x-openai-account-routing-override": "elsewhere", cookie: "mine", originator: "codex_exec", session_id: "s", "x-codex-turn-state": "s0", "session-id": "n", "x-openai-internal-codex-responses-lite": "true", "x-context-chosen": "mine", "x-odd": "mine", "content-encoding": "zstd" } });
  assert.deepEqual([out.status, out.state, out.tries.length], [200, "used", 0], "nothing goes straight from the gateway");
  const [sent] = c.asked();
  assert.deepEqual([sent.url, sent.method, sent.redirect], [RESPONSES, "POST", "manual"]);
  const { "content-type": _type, "x-context-line-bot": line, "x-context-line-own": own, ...headers } = sent.headers;
  assert.deepEqual([/^[0-9a-f]{64}$/.test(line), own], [true, "1"], "whose turn it is, for the account's waiting line");
  assert.deepEqual(headers, { authorization: `Bearer ${ONE.access_token}`, "chatgpt-account-id": ONE.account_id, "x-openai-account-routing-override": "us", originator: "codex_exec", session_id: "s", "session-id": "n", "x-codex-turn-state": "s0", "x-openai-internal-codex-responses-lite": "true", "x-context-chosen": "1", "content-encoding": "zstd" });
  assert.match(sent.body, new RegExp(PRIVATE));
  assert.deepEqual([out.response.headers.get("x-codex-turn-state"), out.response.headers.get("set-cookie")], ["s1", null]);
  assert.deepEqual(out.spent.map(([model, usage]) => [model, usage.input, usage.output]), [["gpt-test", 7, 3]]);
  assert.deepEqual(out.lines.map((line) => JSON.parse(line)).filter(({ outcome }) => outcome === "counted").map(({ kind, fresh, output }) => [kind, fresh, output]), [["codex", 7, 3]]);
  // ChatGPT is asked about the account once, not before every request.
  await w.out(assign, ask);
  assert.deepEqual([c.seen.filter((each) => each.url === CHECK).length, c.asked().length], [1, 2]);
});

test("only what Codex needs is reached: no other page of the account, and its name stays here", async () => {
  const c = chatgpt();
  const { w, assign } = await started(c);
  for (const [path, method] of [["/backend-api/me", "GET"], ["/backend-api/conversations", "GET"], ["/backend-api/codex/responses", "GET"], ["/backend-api/codex/models", "POST"], ["/backend-api/codex/models?client_version=1&x=1", "GET"], ["/backend-api/codex/%72esponses", "POST"], ["/backend-api/codex/responses/", "POST"], ["/backend-api/codex//responses", "POST"], ["/backend-api/wham/accounts/check", "POST"], ["/api/auth/session", "GET"], ["/", "GET"]]) {
    assert.equal((await w.out(assign, { address: `${HOST}${path}`, method })).code, "not_allowed", `${method} ${path}`);
  }
  for (const address of ["https://auth.openai.com/oauth/token", "https://www.chatgpt.com/backend-api/codex/responses", "http://chatgpt.com/backend-api/codex/responses", "https://chatgpt.com:8443/backend-api/codex/responses"]) assert.notEqual((await w.out(assign, { address })).state, "used", address);
  assert.equal(c.seen.length, 0);
  assert.equal(allowedAddress(`${HOST}/backend-api/x/../codex/responses`, "POST", ["chatgpt.com"]).pathname, "/backend-api/codex/responses", "what is checked is what is sent");
  const known = await w.out(assign, { address: CHECK, method: "GET" });
  assert.deepEqual(JSON.parse(known.text), { accounts: [{ id: "context-adds-this", workspace_backend_origin: HOST, account_routing_override: "NO_CONSTRAINT" }] });
  assert.equal(c.seen.length, 0, "answered here");
  assert.equal((await w.out(assign, { address: `${HOST}/backend-api/codex/models?client_version=0.180.0`, method: "GET" })).state, "used");
});

test("nobody but the person who saved it, and no website's key saved for ChatGPT, is used", async () => {
  const c = chatgpt();
  const w = await loginWorld({ signIn: false, runner: c.runner });
  assert.equal((await saveEnvironmentCodex(w.vault("ade"), "prod", TWO)).ok, true);
  w.vault("nora");
  const assign = await w.start();
  assert.deepEqual([assign.logins.codex, assign.logins.hosts], [undefined, ["api.example.org"]]);
  assert.equal((await w.out(assign, ask)).code, "not_allowed");
  assert.equal(c.seen.length, 0);
});

test("a used-up plan rests until OpenAI says, and the next request is on the other one", async () => {
  const c = chatgpt((_url, init) => (init.headers.get("chatgpt-account-id") === c.first ? Response.json({ error: { type: "usage_limit_reached", resets_in_seconds: 7200 } }, { status: 429 }) : new Response("ok")));
  const { w, assign } = await started(c, { chatgpt: [ONE, TWO] });
  const probe = await w.out(assign, ask);
  assert.equal(probe.status, 200);
  c.first = c.asked()[0].headers["chatgpt-account-id"];
  const limited = await w.out(assign, ask);
  assert.deepEqual([limited.status, limited.state, JSON.parse(limited.text).error.type], [429, "used", "usage_limit_reached"], "Codex is told in OpenAI's own words");
  assert.equal(c.asked().length, 2, "and nothing is moved to another account on its way");
  const next = await w.out(assign, ask);
  assert.equal(next.status, 200);
  assert.notEqual(c.asked()[2].headers["chatgpt-account-id"], c.first);
  const facts = (await environmentSignInFacts(w.vault("nora"), "prod", { now: w.clock.at })).find((each) => each.harness === "codex");
  assert.equal(facts.accounts.find((each) => each.resting).restingUntil, w.clock.at + 7200_000);
});

test("being asked to slow down is no used-up plan: the request waits and is sent again, and Codex is told after four refusals", async () => {
  const c = chatgpt(() => Response.json({ error: { type: "rate_limit_exceeded" } }, { status: 429, headers: { "retry-after": "30" } }));
  const { w, assign } = await started(c);
  const waits = [];
  const out = await w.out(assign, { ...ask, headers: { "x-openai-account-routing-override": "elsewhere" } }, { deps: { codexWait: async (ms) => waits.push(ms) } });
  assert.deepEqual([out.status, JSON.parse(out.text).error.type, c.asked().length, waits.length], [429, "rate_limit_exceeded", 4, 3]);
  assert.ok(waits.every((ms) => ms >= 30_000 && ms <= 40_000), `${waits}`);
  assert.equal(c.asked()[0].headers["x-openai-account-routing-override"], undefined, "the tool never says how an account is routed");
  assert.equal((await environmentSignInFacts(w.vault("nora"), "prod", { now: w.clock.at })).find((each) => each.harness === "codex").resting, false);
});

test("a new turn that waited in the account's own line is not waited for again, and goes there as this bot's, whoever it says it is", async () => {
  const c = chatgpt(() => Response.json({ error: { code: "turn_rate_limit_exceeded" } }, { status: 429, headers: { "retry-after": "56", "x-context-line": "waited" } }));
  const { w, assign } = await started(c);
  const waits = [];
  const out = await w.out(assign, { ...ask, headers: { "x-context-line-bot": "another", "x-context-line-own": "no" } }, { deps: { codexWait: async (ms) => waits.push(ms) } });
  assert.deepEqual([out.status, c.asked().length, waits.length], [429, 1, 0]);
  assert.match(c.asked()[0].headers["x-context-line-bot"], /^[0-9a-f]{64}$/);
  assert.notEqual(c.asked()[0].headers["x-context-line-own"], "no");
});

test("a bot's turn on Tex waits as its own, though its grant is a helper's, and a helper of it doesn't", async () => {
  const c = chatgpt();
  const { w, assign } = await started(c);
  const { logins } = w.machines.run(assign.runId);
  for (const [name, more] of [["turn", { turn: { id: "t1", tools: [] } }], ["helper", {}]]) {
    const run = { ...assign, runId: `run_${name}`, grant: { token: `${TOKEN}nora.${name}` } };
    w.machines.start({ runId: run.runId, machineId: "mch_nora", jobId: name, kind: "helper", bot: "ledger", chat: "bot", fromOwner: true, askerId: "user_nora", part: 1, tool: "codex", deadline: w.clock.at + 600_000, environment: "prod", grantHash: createHash("sha256").update(run.grant.token).digest("hex"), logins: { ...logins, grantHash: createHash("sha256").update(run.grant.token).digest("hex") }, ...more });
    assert.equal((await w.out(run, ask)).state, "used", name);
  }
  // An agent that Codex started inside the turn.
  await w.out({ ...assign, runId: "run_turn", grant: { token: `${TOKEN}nora.turn` } }, { ...ask, headers: { "x-openai-subagent": "collab_spawn" } });
  assert.deepEqual(c.asked().map((each) => each.headers["x-context-line-own"]), ["1", undefined, undefined]);
});

test("a request refused once at a busy minute is answered, whole and once", async () => {
  const c = chatgpt((_url, _init, n) => (n === 1 ? Response.json({ error: { type: "rate_limit_exceeded" } }, { status: 429 }) : new Response("ok")));
  const { w, assign } = await started(c);
  const waits = [];
  const out = await w.out(assign, ask, { deps: { codexWait: async (ms) => waits.push(ms) } });
  assert.deepEqual([out.status, out.text, c.asked().length], [200, "ok", 2]);
  assert.equal(c.asked()[1].body, c.asked()[0].body);
  assert.ok(waits[0] >= 60_000 && waits[0] <= 70_000, "a minute when ChatGPT doesn't say");
});

test("a busy minute is logged with ChatGPT's code and numbers, never with its sentence", () => {
  const response = new Response(null, { headers: { "retry-after": "31" } });
  const text = JSON.stringify({ error: { type: "tokens", code: "rate_limit_exceeded", message: "Rate limit reached for gpt in organization org-secret on tokens per min (TPM): Limit 2,000,000, Used 1990000, Requested 58000. Please try again." } });
  const why = busyWhy(text, response, 1234);
  assert.deepEqual(why, { shape: "error", type: "tokens", code: "rate_limit_exceeded", limit: 2_000_000, used: 1_990_000, requested: 58_000, retryAfter: 31, bytes: 1234 });
  assert.doesNotMatch(JSON.stringify(why), /secret|organization/);
  const odd = JSON.stringify(busyWhy(JSON.stringify({ detail: "someone@example.com", "Bad Key": 1, error: { type: "Someone's plan", code: 7 } }), new Response(null), undefined));
  assert.equal(odd, JSON.stringify({ shape: "detail error" }));
  assert.equal(JSON.stringify(busyWhy("<html>", new Response(null), 5)), JSON.stringify({ bytes: 5 }));
});

test("an account check refused at a busy minute rests the only sign-in a minute, not hours, and the request waits for it", async () => {
  let refusals = 1;
  const c = chatgpt(undefined, { check: () => (refusals-- > 0 ? new Response("{}", { status: 429 }) : null) });
  const { w, assign } = await started(c);
  const waits = [];
  const codexWait = async (ms) => {
    const facts = (await environmentSignInFacts(w.vault("nora"), "prod", { now: w.clock.at })).find((each) => each.harness === "codex");
    waits.push([facts.accounts[0].restingUntil - w.clock.at, ms]);
    w.clock.at += ms;
  };
  const out = await w.out(assign, ask, { deps: { codexWait } });
  assert.deepEqual([out.status, c.asked().length, waits.length, waits[0][0]], [200, 1, 1, 60_000]);
  assert.ok(waits[0][1] >= 60_000 && waits[0][1] <= 70_000, `${waits}`);
});

test("a run that ends while its request waits sends nothing more", async () => {
  const c = chatgpt(() => Response.json({ error: { type: "rate_limit_exceeded" } }, { status: 429 }));
  const { w, assign } = await started(c);
  const gone = new AbortController();
  const out = await w.out(assign, { ...ask, signal: gone.signal }, { deps: { codexWait: async () => gone.abort() } }).catch((error) => error);
  assert.notEqual(out.status, 200);
  assert.equal(c.asked().length, 1);
});

test("a sign-in turned away is renewed and the request sent once more, and never a third time", async () => {
  const fresh = chatgptOf("fresh").access_token;
  const auths = [];
  const site = (url, init) => {
    auths.push([url, JSON.parse(init.body).refresh_token]);
    return Response.json({ access_token: fresh, refresh_token: `rt-new-${"g".repeat(30)}` });
  };
  const old = `Bearer ${ONE.access_token}`;
  let revoked = false;
  const c = chatgpt((_url, init) => (revoked && init.headers.get("authorization") === old ? new Response("{}", { status: 401 }) : new Response("ok")), { check: (each) => (revoked && each.headers.authorization === old ? new Response("{}", { status: 401 }) : null) });
  const { w, assign } = await started(c);
  assert.equal((await w.out(assign, ask)).status, 200);
  revoked = true;
  const again = await w.out(assign, ask, { site });
  assert.deepEqual([again.status, again.state], [200, "used"]);
  assert.deepEqual(auths, [["https://auth.openai.com/oauth/token", ONE.refresh_token]]);
  assert.deepEqual(c.asked().slice(1).map((each) => [each.headers.authorization, each.body]), [[old, c.asked()[0].body], [`Bearer ${fresh}`, c.asked()[0].body]]);
  const never = chatgpt((_url, _init, n) => new Response("{}", { status: n < 5 ? 401 : 200 }));
  const two = await started(never);
  assert.equal((await two.w.out(two.assign, ask)).status, 401);
  assert.equal(never.asked().length, 2);
});

test("an answer that repeats the sign-in is stopped, and one still on its way is cut with its run", async () => {
  const c = chatgpt(() => new Response(`{"error":"${ONE.access_token}"}`, { status: 400 }));
  const { w, assign } = await started(c);
  assert.equal((await w.out(assign, ask)).text, "(cut)");

  // The account's id is stopped the same way, wherever ChatGPT writes it.
  const id = ONE.account_id;
  for (const [name, answer, code] of [
    ["body", () => new Response(`data: {"account_id":"${id}"}\n\n`), null],
    ["error", () => Response.json({ error: { message: `no ${id}` } }, { status: 403 }), null],
    ["limit", () => Response.json({ error: { type: "rate_limit_exceeded", account: id } }, { status: 429 }), null],
    ["header", () => new Response("ok", { headers: { "x-codex-account": id } }), "login_in_answer"],
  ]) {
    const named = await started(chatgpt(answer));
    const out = await named.w.out(named.assign, ask, { deps: { codexWait: async () => {} } });
    assert.deepEqual([out.code, `${out.text}${JSON.stringify([...out.response.headers])}`.includes(id)], [code, false], name);
    if (code === null) assert.equal(out.text, "(cut)", name);
  }

  let signal;
  const open = chatgpt((_url, init) => {
    ({ signal } = init);
    return new Response(new ReadableStream({ start: (controller) => (controller.enqueue(new TextEncoder().encode("first")), signal.addEventListener("abort", () => controller.error(new Error("aborted")))) }));
  });
  const long = await started(open);
  const out = await long.w.out(long.assign, ask, { read: false, deps: { lookAgainMs: 10 } });
  const reader = out.response.body.getReader();
  await reader.read();
  long.w.machines.end(long.assign.runId, { outcome: "cancelled" });
  await assert.rejects(reader.read());
  assert.equal(signal.aborted, true, "the way out is told to stop too");
});

test("a bot at its limit, a request too long and a way out that is down send nothing", async () => {
  const c = chatgpt();
  const { w, assign } = await started(c);
  assert.equal((await w.out(assign, ask, { deps: { spendOf: () => ({ over: async () => true }) } })).code, "over_limit");
  assert.equal((await w.out(assign, { ...ask, body: "x".repeat(32 * 1024 * 1024 + 1) })).code, "not_allowed");
  assert.equal(c.asked().length, 0);
  const down = await started({ runner: async (url) => (url === CHECK ? Response.json({ accounts: [{ id: ONE.account_id, workspace_backend_origin: HOST, account_routing_override: "us" }] }) : Promise.reject(new Error(`no ${ONE.access_token}`))) });
  assert.equal((await down.w.out(down.assign, ask)).code, "unreachable");
  // Before anything was sent on it is Context that is busy, so the request may be made again.
  forgetAccounts();
  const unknown = await started({ runner: async () => Promise.reject(new Error("away")) });
  assert.equal((await unknown.w.out(unknown.assign, ask)).code, "busy");
});

const OFF = { CONTEXT_BOT_ENVIRONMENT_SIGN_INS: "off" };

test("with environment sign-ins off, no new run is offered one, and a saved key still is", async () => {
  const c = chatgpt();
  const { assign } = await started(c, { signIn: true, more: OFF });
  assert.deepEqual([assign.logins.claude, assign.logins.codex, assign.logins.hosts], [undefined, undefined, ["api.example.org"]]);
});

test("with environment sign-ins turned off while a run goes, its next request gets none", async () => {
  const c = chatgpt();
  const { w, assign } = await started(c, { signIn: true });
  const claude = {};
  for (const each of [ask, claude]) assert.equal((await w.out(assign, each)).state, "used");
  const before = c.seen.length;
  Object.assign(w.env, OFF);
  for (const each of [ask, claude]) {
    const out = await w.out(assign, each);
    assert.deepEqual([out.code, out.tries.length], ["no_login", 0]);
  }
  assert.equal(c.seen.length, before);
});
