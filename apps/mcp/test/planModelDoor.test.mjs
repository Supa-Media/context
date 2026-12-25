/**
 * A person's own plan, spent through the gateway (`src/http/planModelDoor.js`, SUPA-367). What must hold: the sign-in is
 * in one outgoing header and nowhere else, only the person who saved it (or a bot's run counted on them) spends it, and
 * an environment that isn't theirs is refused without saying whether it is there. Synthetic sign-ins and a stub
 * provider: no real account is reached.
 *
 * Sabotage record (2026-12-24, temporary local edits, reverted): any workspace allowed fails "a shared workspace's
 * environment is not spent yet"; an unscrubbed refusal, or every status retried, fails "a refusal that quotes the
 * sign-in is scrubbed"; any client allowed fails "only a person's texting grant and a bot's own run may ask at all".
 */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { disconnectEnvironmentSignIn, environmentSignInFacts, saveEnvironmentClaude } from "../src/botRunner/environmentSignIns.js";
import { forgetPlaces } from "../src/botRunner/texBotCard.js";
import { servePlanModel } from "../src/http/planModelDoor.js";
import { serveTexMcp } from "../src/http/texMcpDoor.js";
import planModel from "../../../packages/shared/src/texContract/planModel.cjs";
import { card, FLAGS, KIM, logged, NORA, runOf, sessionOf, world } from "./texBotWorld.mjs";

const { PLAN_HEADER, PLAN_MODEL_PATH, PLAN_WHYS } = planModel;
const FIRST = `sk-ant-oat01-first-${"b".repeat(40)}`;
const SECOND = `sk-ant-oat01-second-${"c".repeat(40)}`;
const KIMS = `sk-ant-oat01-kim-${"d".repeat(40)}`;
const ENVIRONMENT = "---\nnetwork: allowlist\nhosts: [registry.npmjs.org]\n---\n";
const ABOUT = "---\nharness: claude-code\nruns_on: cloudflare\nenvironment: web\n---\n";
const BODY = JSON.stringify({ model: "claude-test", max_tokens: 10, stream: true, messages: [{ role: "user", content: "a private question" }] });
beforeEach(forgetPlaces);

async function planWorld({ notes = {}, signIns = [FIRST], environment = "web" } = {}) {
  const w = await world({ notes: { "tex/about.md": ABOUT, "bots/nora/environments/web.md": ENVIRONMENT, "bots/nora/ledger/about.md": card({ environment: "web" }), ...notes } });
  w.as(sessionOf());
  for (const token of signIns) assert.equal((await saveEnvironmentClaude(w.store, environment, token)).ok, true);
  return w;
}

function ask({ path = "/v1/messages", body = BODY, headers = {} } = {}) {
  const all = { Authorization: "Bearer cat_the_grant", "x-context-plan-harness": "claude-code", "anthropic-beta": "claude-code-20250219,oauth-2025-04-20", "anthropic-version": "2023-06-01", "user-agent": "claude-cli/2.1.346 (external, cli)", "x-app": "cli", "x-api-key": "never", cookie: "never", ...headers };
  return new Request(`https://context-mcp.binding${PLAN_MODEL_PATH}?path=${encodeURIComponent(path)}`, { method: "POST", headers: Object.entries(all).filter(([, value]) => value !== null), body });
}

/** One request as `session`, against a provider that answers each try in turn. */
async function send(w, session, { answers = [() => new Response("event: message_start\n\n", { headers: { "content-type": "text/event-stream" } })], request = ask(), env = {}, name = "@nora", ...options } = {}) {
  const tries = [];
  let opened = 0;
  const { answer: response, lines } = await logged(() =>
    servePlanModel(request, {
      session,
      env,
      openStore: async () => {
        opened += 1;
        return w.as(session, name);
      },
      fetcher: async (url, init) => {
        tries.push({ url, headers: init.headers, body: new TextDecoder().decode(init.body), redirect: init.redirect, token: init.headers.Authorization.slice("Bearer ".length) });
        return answers[Math.min(tries.length, answers.length) - 1]();
      },
      // What the bot spent is `botSpend.test.mjs`'s: here every bot is under its limit.
      spendOf: () => ({ check: async () => ({ over: false, until: null }), add: async () => {} }),
      ...options,
    }),
  );
  const text = await response.text();
  // Whatever happened: no sign-in in the answer, its headers or the log, and nothing the person wrote in the log.
  const out = `${text}\n${JSON.stringify([...response.headers])}`;
  for (const token of [FIRST, SECOND, KIMS]) assert.ok(!out.includes(token) && !lines.join("\n").includes(token), "a sign-in got out");
  assert.ok(!lines.join("\n").includes("private question"));
  return { status: response.status, plan: response.headers.get(PLAN_HEADER), text, headers: response.headers, tries, lines, opened };
}
const why = (result) => (result.plan === "none" ? JSON.parse(result.text).why : `${result.status} ${result.plan}`);

test("a person's request goes on with their environment's sign-in, and the answer streams back", async () => {
  const w = await planWorld();
  const result = await send(w, sessionOf());
  assert.deepEqual([result.status, result.plan, result.text], [200, "used", "event: message_start\n\n"]);
  assert.equal(result.headers.get("content-type"), "text/event-stream");
  const [{ url, headers, body, redirect }] = result.tries;
  assert.equal(url, "https://api.anthropic.com/v1/messages?beta=true");
  assert.equal(body, BODY, "the request goes on as it was written");
  assert.equal(redirect, "manual");
  assert.deepEqual(headers, { "content-type": "application/json", "anthropic-version": "2023-06-01", "anthropic-beta": "claude-code-20250219,oauth-2025-04-20", "x-app": "cli", "user-agent": "claude-cli/2.1.346 (external, cli)", Authorization: `Bearer ${FIRST}` }, "the grant and every other header stay here");
});

test("the answer is handed back as it arrives, not when it ends", async () => {
  const w = await planWorld();
  let finish;
  const session = sessionOf();
  const { answer: response } = await logged(() =>
    servePlanModel(ask(), {
      session,
      env: {},
      openStore: async () => w.as(session),
      fetcher: async () =>
        new Response(new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("first"));
            finish = () => controller.close();
          },
        })),
    }),
  );
  const reader = response.body.getReader();
  assert.equal(new TextDecoder().decode((await reader.read()).value), "first");
  finish();
  assert.equal((await reader.read()).done, true);
});

test("a bot's run spends its person's sign-in, on its own card's environment", async () => {
  const w = await planWorld();
  assert.equal((await send(w, runOf("ledger"))).tries[0].token, FIRST);
  await w.base.put("bots/nora/ledger/about.md", card());
  assert.equal(why(await send(w, runOf("ledger"))), "no environment", "a bot that names none does not borrow its person's");
  await w.base.put("bots/nora/ledger/about.md", card({ environment: "web", system: "runner" }));
  assert.equal(why(await send(w, runOf("ledger"))), "no environment", "a bot the runner runs uses the runner's own way");
});

test("another person spends nothing of hers, in her workspace or beside it", async () => {
  const w = await planWorld();
  // Kim with the same workspace, the same names and even her handle: the sign-in is matched to who saved it.
  for (const name of ["@kim", "@nora"]) {
    const result = await send(w, sessionOf({ actorUserId: KIM }), { name });
    assert.equal(result.plan, "none", name);
    assert.deepEqual(result.tries, []);
  }
  const run = await send(w, runOf("ledger", { actorUserId: KIM }));
  assert.deepEqual([run.plan, run.tries.length], ["none", 0]);
  // And hers never falls through to Kim's, saved for an environment of the same name.
  await disconnectEnvironmentSignIn(w.as(sessionOf()), "web", "claude-code");
  await saveEnvironmentClaude(w.as(sessionOf({ actorUserId: KIM }), "@kim"), "web", KIMS);
  const hers = await send(w, sessionOf());
  assert.deepEqual([why(hers), hers.tries.length], ["no sign-in", 0]);
});

test("an environment she can't use here reads the same whether or not it is there", async () => {
  const there = { "tex/about.md": ABOUT.replace("web", "kims"), "bots/kim/environments/kims.md": ENVIRONMENT };
  const kims = await send(await planWorld({ notes: there }), sessionOf());
  const missing = await send(await planWorld({ notes: { "tex/about.md": ABOUT.replace("web", "nothing") } }), sessionOf());
  const unnamed = await send(await planWorld({ notes: { "tex/about.md": "---\nharness: claude-code\n---\n" } }), sessionOf());
  const noNote = await send(await planWorld({ notes: { "tex/about.md": null } }), sessionOf());
  const bot = await send(await planWorld({ notes: { "bots/nora/ledger/about.md": card({ environment: "kims" }), "bots/kim/environments/kims.md": ENVIRONMENT } }), runOf("ledger"));
  for (const result of [kims, missing, unnamed, noNote, bot]) assert.deepEqual([result.status, result.text, result.tries.length], [409, '{"error":"no_plan","why":"no environment"}', 0]);
  const broken = await send(await planWorld({ notes: { "bots/nora/environments/web.md": "---\nnetwork: everything\n---\n" } }), sessionOf());
  assert.equal(why(broken), "bad environment");
});

test("a shared workspace's environment is not spent yet, by her or by her bot", async () => {
  const w = await planWorld();
  for (const over of [{ workspaceKind: "shared" }, { role: "editor" }]) {
    for (const session of [sessionOf(over), runOf("ledger", over)]) {
      const result = await send(w, session);
      assert.deepEqual([why(result), result.tries.length], ["no environment", 0]);
    }
  }
});

test("only a person's texting grant and a bot's own run may ask at all", async () => {
  const w = await planWorld();
  const refused = [
    sessionOf({ actorClientId: "context_texts_group", texChatId: "chat1" }),
    sessionOf({ texChatId: "chat1" }),
    sessionOf({ helper: { name: "Helper" } }),
    sessionOf({ actorClientId: "context_routines" }),
    sessionOf({ actorClientId: "context_console" }),
    sessionOf({ actorClientId: "mcp_some_client" }),
    runOf("ledger", { helper: { name: "Helper" } }),
    sessionOf({ scopes: ["context:read"] }),
  ];
  for (const session of refused) {
    const result = await send(w, session);
    assert.deepEqual([result.status, result.opened, result.tries.length], [403, 0, 0], session.actorClientId);
  }
});

test("off by flag, by deployment and on staging: nothing is opened", async () => {
  const w = await planWorld();
  const cases = [
    [sessionOf({ flags: FLAGS.filter((flag) => flag !== "bots.engine-choice") }), {}],
    [sessionOf(), { env: { CONTEXT_BOT_ENVIRONMENT_SIGN_INS: "off" } }],
    [sessionOf(), { staging: true }],
  ];
  for (const [session, options] of cases) {
    const result = await send(w, session, options);
    assert.deepEqual([why(result), result.opened], ["off", 0]);
  }
  const run = runOf("ledger", { flags: FLAGS.filter((flag) => flag !== "bots.on-tex") });
  assert.equal(why(await send(w, run)), "no environment");
});

test("a request it can't send on is refused before the store opens", async () => {
  const w = await planWorld();
  const bad = [
    { path: "/v1/organizations" },
    { path: "/v1/messages/../models" },
    { path: "https://attacker.example/v1/messages" },
    { headers: { "x-context-plan-harness": null } },
    { headers: { "x-context-plan-harness": "curl" } },
    { headers: { "user-agent": "x".repeat(1001) } },
    { body: "" },
    { headers: { "content-length": String(33 * 1024 * 1024) } },
  ];
  for (const each of bad) {
    const result = await send(w, sessionOf(), { request: ask(each) });
    assert.deepEqual([result.status, result.opened, result.tries.length], [400, 0, 0], JSON.stringify(each).slice(0, 80));
  }
  for (const beta of [null, "claude-code-20250219", "not-oauth-2025-04-20"]) {
    const result = await send(w, sessionOf(), { request: ask({ headers: { "anthropic-beta": beta } }) });
    assert.deepEqual([why(result), result.opened], ["not a sign-in request", 0]);
  }
});

const limited = (headers = {}) => () => Response.json({ error: { type: "rate_limit_error" } }, { status: 429, headers });
const resting = async (w) => (await environmentSignInFacts(w.store, "web")).find((each) => each.harness === "claude-code").accounts.filter((each) => each.resting);

test("a plan at its limit rests until it resets, and her next one is tried", async () => {
  const w = await planWorld({ signIns: [FIRST, SECOND] });
  const reset = Math.floor(Date.now() / 1000) + 7200;
  const spent = limited({ "anthropic-ratelimit-unified-status": "rejected", "anthropic-ratelimit-unified-reset": String(reset) });
  const result = await send(w, sessionOf(), { answers: [spent, () => new Response("ok")] });
  assert.deepEqual([result.plan, result.text, result.tries.length], ["used", "ok", 2]);
  assert.notEqual(result.tries[0].token, result.tries[1].token);
  const [rested, ...others] = await resting(w);
  assert.equal(others.length, 0);
  assert.ok(Math.abs(rested.restingUntil - reset * 1000) < 5000);
  // The second runs out too: the refusal is the provider's, and after it there is nothing left to try.
  const out = await send(w, sessionOf(), { answers: [spent] });
  assert.deepEqual([out.status, out.plan, out.tries.length], [429, "refused", 1]);
  const after = await send(w, sessionOf());
  assert.deepEqual([why(after), after.tries.length], ["resting", 0]);
});

test("a passing rate limit moves on but rests nothing; a sign-in refused is skipped for this request alone", async () => {
  const w = await planWorld({ signIns: [FIRST, SECOND] });
  const busy = await send(w, sessionOf(), { answers: [limited({ "retry-after": "9" })] });
  assert.deepEqual([busy.status, busy.plan, busy.headers.get("retry-after"), busy.tries.length], [429, "refused", "9", 2]);
  const revoked = await send(w, sessionOf(), { answers: [() => new Response("no", { status: 401 }), () => new Response("ok")] });
  assert.deepEqual([revoked.plan, revoked.tries.length], ["used", 2]);
  assert.deepEqual(await resting(w), []);
});

test("a refusal that quotes the sign-in is scrubbed, and any other refusal is sent once", async () => {
  const w = await planWorld({ signIns: [FIRST, SECOND] });
  for (const status of [400, 500, 529]) assert.deepEqual([(await send(w, sessionOf(), { answers: [() => new Response("no", { status })] })).tries.length], [1]);
  const one = await planWorld();
  const result = await send(one, sessionOf(), { answers: [() => new Response(`bad header Bearer ${FIRST}`, { status: 400, headers: { "x-echo": FIRST } })] });
  assert.deepEqual([result.status, result.plan, result.text, result.tries.length], [400, "refused", "bad header Bearer [removed]", 1]);
  const moved = await send(one, sessionOf(), { answers: [() => new Response(null, { status: 307, headers: { location: "https://attacker.example/" } })] });
  assert.deepEqual([moved.status, moved.plan, moved.headers.get("location"), moved.tries.length], [502, "refused", null, 1]);
});

test("a request that may have run is never sent twice, and what threw is not repeated", async () => {
  const w = await planWorld({ signIns: [FIRST, SECOND] });
  const result = await send(w, sessionOf(), {
    answers: [
      () => {
        throw new Error(`connect failed with ${FIRST} and ${SECOND}`);
      },
    ],
  });
  assert.deepEqual([result.status, result.plan, result.text, result.tries.length], [502, "refused", '{"error":"plan_unreachable"}', 1]);
});

test("notes or a vault that can't be read are busy, never no plan", async () => {
  const w = await planWorld();
  w.store.get = async () => {
    throw new Error("busy");
  };
  const result = await send(w, sessionOf());
  assert.deepEqual([result.status, result.plan, result.tries.length], [503, null, 0]);
});

test("the door asks for a grant first, and every why is in the contract", async () => {
  const bare = await serveTexMcp(new Request(`https://context-mcp.binding${PLAN_MODEL_PATH}?path=/v1/messages`, { method: "POST", body: BODY }), {}, null);
  assert.equal(bare.status, 401);
  assert.equal((await serveTexMcp(new Request(`https://context-mcp.binding${PLAN_MODEL_PATH}`), {}, null)).status, 405);
  assert.deepEqual([...PLAN_WHYS].sort(), ["bad environment", "bot limit", "no environment", "no sign-in", "not a sign-in request", "off", "resting"]);
  assert.equal(sessionOf().actorUserId, NORA);
});
