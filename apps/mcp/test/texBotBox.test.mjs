/**
 * `tex_bot_box` (`src/tools/texBotBox.js`, SUPA-367): a helper in a bot's own box, asked for by that bot's own run. The
 * attacks: another bot's, another workspace's, a helper's, a group chat's, a person's or an AI client's grant; a call that
 * names a bot, workspace or owner; a box asked of the runner's gate for a bot that isn't on Tex; and a box that names a
 * pull request in a repository its environment does not list. Fake values throughout.
 *
 * Sabotage record (2026-12-24, temporary local edits, reverted): taking any session as a run's, or letting a helper or a
 * group chat pass, fails "nobody but a bot's own run"; letting an extra field through fails "another bot's or workspace's
 * grant"; ignoring the flags or the card's engine fails "a flag off"; a gate that skips the card fails "a box for helpers";
 * dropping the repository check, the read-only permissions or the workspace from the kept key fails its own test.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { before, beforeEach, test } from "node:test";

import { serveRunnerGate } from "../src/botRunner/gate.js";
import { forgetPulls, pullState } from "../src/botRunner/pullState.js";
import { forgetPlaces } from "../src/botRunner/texBotCard.js";
import { texMcpTestChatActionRefusal } from "../src/http/texMcpReadOnly.js";
import { callTexAction, callToolForSession } from "../src/tools/session.js";
import { texBotBoxAction } from "../src/tools/texBotBox.js";
import { ANYONE, card, logged, OURS, runOf, sessionOf, world, WS } from "./texBotWorld.mjs";

const RUN = `bx_${"a".repeat(32)}`;
const ASSIGN = { op: "assign", jobId: "job1", part: 1, brief: "Fix the page.", title: "Fix" };
const CARD = "bots/nora/ledger/about.md";
const onTex = (lines = {}) => ({ notes: { [CARD]: card({ harness: "pi", ...lines }) } });
beforeEach(() => (forgetPlaces(), forgetPulls()));

/** The runner, answering `answer` and keeping what it was sent. */
function runner(answer = { ok: true, runId: RUN, deadline: 5 }, status = 200) {
  const sent = [];
  return {
    sent,
    env: { BOT_RUNNER: { fetch: async (url, init) => (sent.push([new URL(url).pathname, JSON.parse(init.body)]), Response.json(answer, { status })) } },
  };
}
const ask = async (w, session, args, r = runner(), deps) => (await texBotBoxAction(w.as(session), session, args, { env: r.env }, deps)).structuredContent;

test("a bot's run starts, reads, tells and stops a helper; who it is for comes from its grant and card", async () => {
  const w = await world(onTex());
  const session = runOf("ledger");
  const r = runner();
  const { answer, lines } = await logged(() => ask(w, session, ASSIGN, r));
  assert.deepEqual(answer, { ok: true, runId: RUN, deadline: 5 });
  await ask(w, session, { op: "deliver", runId: RUN, messageId: "m1", text: "Go on." }, r);
  await ask(w, session, { op: "status", runId: RUN }, r);
  await ask(w, session, { op: "cancel", jobId: "job1", part: 1, reason: "stopped" }, r);
  const who = { workspaceId: WS, bot: "ledger" };
  assert.deepEqual(r.sent, [
    ["/tex/assign", { ...who, owner: "@nora", botName: "Ledger", jobId: "job1", part: 1, brief: "Fix the page.", title: "Fix" }],
    ["/tex/deliver", { ...who, runId: RUN, messageId: "m1", text: "Go on." }],
    ["/tex/status", { ...who, runId: RUN }],
    ["/tex/cancel", { ...who, jobId: "job1", part: 1 }],
  ]);
  assert.equal(lines.join().includes("Fix the page"), false, "the log has no words of it");
  assert.equal(JSON.stringify(r.sent).includes(session.accessToken), false);
});

test("nobody but a bot's own run is answered, and nothing is asked of a box for them", async () => {
  const w = await world(onTex());
  const refused = [
    sessionOf(), sessionOf({ actorClientId: "context_console" }), sessionOf({ actorClientId: "mcp_some_client" }), sessionOf({ actorClientId: "xcontext_bot_runner_ledger" }),
    runOf("ledger", { helper: { name: "Helper" } }), runOf("ledger", { texChatId: "chat1" }), runOf("ledger", { scopes: ["context:read"] }), null,
  ];
  for (const session of refused) for (const args of [ASSIGN, { op: "status", runId: RUN }, { op: "cancel", runId: RUN }, { op: "deliver", runId: RUN, messageId: "m", text: "x" }]) {
    const r = runner();
    const result = await texBotBoxAction(w.as(session ?? sessionOf()), session, args, { env: r.env });
    assert.deepEqual([result.isError, r.sent], [true, []], `${session?.actorClientId} ${args.op}`);
  }
});

test("another bot's or workspace's grant reaches only its own box, whatever the call says", async () => {
  const w = await world({ notes: { ...onTex().notes, "bots/nora/other/about.md": card({ name: "other", holder: "Other", harness: "pi" }) } });
  for (const [session, bot, workspaceId] of [[runOf("other"), "other", WS], [runOf("ledger", { workspaceId: "ws_kim" }), "ledger", "ws_kim"]]) {
    const r = runner({ ok: false, error: "gone" });
    assert.deepEqual(await ask(w, session, { op: "status", runId: RUN }, r), { ok: false, error: "gone" });
    assert.deepEqual(r.sent, [["/tex/status", { workspaceId, bot, runId: RUN }]]);
  }
  for (const extra of [{ bot: "ledger" }, { workspaceId: WS }, { owner: "@kim" }, { botName: "x" }]) {
    const r = runner();
    const result = await texBotBoxAction(w.as(runOf("other")), runOf("other"), { ...ASSIGN, ...extra }, { env: r.env });
    assert.deepEqual([result.isError, r.sent], [true, []], JSON.stringify(extra));
  }
  // A run whose bot belongs to somebody else in the workspace has no card of its person's.
  const r = runner();
  assert.deepEqual([await ask(w, runOf("money"), ASSIGN, r), r.sent], [{ ok: false, error: "no_such_bot" }, []]);
});

test("somebody else's bot, one not on Tex, one with its own engine and a paused one start nothing; what runs can still be stopped", async () => {
  for (const [lines, workspaces, error] of [
    // Our cloud's box is for our own bots: not for a member there who only reads, nor by a workspace with a name like it.
    [{}, ANYONE, "off"], [{}, [...ANYONE, { ...OURS[1], role: "member" }], "off"], [{}, [...ANYONE, { ...OURS[1], slug: "context-1c" }], "off"], [{}, [], "off"],
    [{ system: null }, OURS, "not_on_tex"], [{ harness: "claude-code" }, OURS, "not_on_tex"], [{ paused: "true" }, OURS, "paused"],
  ]) {
    forgetPlaces();
    const w = await world(onTex(lines));
    const session = runOf("ledger", { workspaces });
    const r = runner();
    assert.deepEqual([await ask(w, session, ASSIGN, r), r.sent], [{ ok: false, error }, []]);
    assert.equal((await ask(w, session, { op: "deliver", runId: RUN, messageId: "m", text: "x" }, r)).error, error);
    await ask(w, session, { op: "status", runId: RUN }, r);
    await ask(w, session, { op: "cancel", runId: RUN }, r);
    assert.deepEqual(r.sent.map(([path]) => path), ["/tex/status", "/tex/cancel"]);
  }
});

test("a runner that is not there, doesn't answer or refuses the shape is each told apart", async () => {
  const w = await world(onTex());
  const session = runOf("ledger");
  assert.deepEqual(await ask(w, session, ASSIGN, { env: {} }), { ok: false, error: "offline" });
  assert.deepEqual(await ask(w, session, ASSIGN, { env: { BOT_RUNNER: { fetch: async () => { throw new Error("down"); } } } }), { ok: false, error: "no_answer" });
  assert.deepEqual(await ask(w, session, ASSIGN, runner({ error: "not_found" }, 404)), { ok: false, error: "no_answer" });
  assert.equal(await ask(w, session, ASSIGN, runner({ error: "invalid_request" }, 400)), undefined);
  w.store.get = async () => { throw new Error("busy"); };
  assert.deepEqual(await ask(w, session, ASSIGN), { ok: false, error: "busy" });
});

test("no tool reaches it, and a Lab test chat can't", async () => {
  const w = await world(onTex());
  const session = runOf("ledger");
  assert.equal((await callToolForSession({ name: "tex_bot_box", arguments: ASSIGN }, w.as(session), session)).isError, true);
  assert.ok(texMcpTestChatActionRefusal({ name: "tex_bot_box", arguments: ASSIGN }, { testChat: true }, session));
  const r = runner();
  assert.equal((await callTexAction({ name: "tex_bot_box", arguments: ASSIGN }, w.as(session), session, { env: r.env })).structuredContent.ok, true);
});

// ── Its pull request ──

let pem;
before(async () => {
  const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const label = ["PRIVATE", "KEY"].join(" ");
  pem = `-----BEGIN ${label}-----\n${Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64").replace(/(.{64})/g, "$1\n")}\n-----END ${label}-----\n`;
});
const HEAD = "d".repeat(40);
const TOKEN = `ghs_${"T".repeat(36)}`;
/** GitHub, with one open pull request whose checks are `runs`, and what it was asked. */
function github({ pull = { state: "open", merged: false, head: { sha: HEAD } }, runs = [], status = { total_count: 0, state: "pending" }, code = 200, named = [WS, "ws_kim"].map((id) => createHash("sha256").update(id).digest("hex")).join(",") } = {}) {
  const calls = [];
  const fetcher = async (url, init) => {
    const path = new URL(url).pathname;
    calls.push({ path, init });
    if (path.endsWith("/access_tokens")) return Response.json({ token: TOKEN, repositories: [{ full_name: "acme/app" }] }, { status: 201 });
    if (code !== 200) return Response.json({}, { status: code });
    return Response.json(path.endsWith("/check-runs") ? { check_runs: runs } : path.endsWith("/status") ? status : pull);
  };
  return { calls, read: (over = {}) => pullState({ BOT_GITHUB_APP_ID: "1", BOT_GITHUB_INSTALLATION_ID: "2", BOT_GITHUB_APP_KEY: pem, BOT_GITHUB_WORKSPACES: named }, { workspaceId: WS, pull: "acme/app#12", repos: ["acme/app"], fetcher, ...over }) };
}
const did = (conclusion) => ({ status: "completed", conclusion });

test("a pull request is open with its checks, merged or closed, and read on a token that can only read", async () => {
  const url = "https://github.com/acme/app/pull/12";
  for (const [runs, status, checks] of [
    [[], undefined, "none"], [[did("success"), did("skipped")], undefined, "green"], [[did("success"), { status: "in_progress", conclusion: null }], undefined, "running"],
    [[did("failure"), { status: "queued", conclusion: null }], undefined, "red"], [[did("success")], { total_count: 1, state: "failure" }, "red"], [[], { total_count: 1, state: "pending" }, "running"],
  ]) {
    forgetPulls();
    assert.deepEqual(await github({ runs, status }).read(), { url, state: "open", checks, head: HEAD });
  }
  for (const [merged, state] of [[true, "merged"], [false, "closed"]]) {
    forgetPulls();
    const hub = github({ pull: { state: "closed", merged, head: { sha: HEAD } } });
    assert.deepEqual(await hub.read(), { url, state, checks: null, head: null });
    assert.deepEqual(JSON.parse(hub.calls[0].init.body), { permissions: { pull_requests: "read", checks: "read", statuses: "read" }, repositories: ["app"] });
    assert.equal(hub.calls[1].init.headers.authorization, `token ${TOKEN}`);
  }
});

test("it is read once a minute for each workspace, and one that can't be read is asked for again", async () => {
  const hub = github();
  const now = Date.now();
  await hub.read({ now });
  const calls = hub.calls.length;
  await hub.read({ now: now + 59_000 });
  assert.equal(hub.calls.length, calls);
  await hub.read({ now, workspaceId: "ws_kim" });
  await hub.read({ now: now + 61_000 });
  assert.equal(hub.calls.length, calls * 3);
  forgetPulls();
  assert.equal(await github({ code: 500 }).read(), null);
  assert.equal(await github({ pull: {} }).read(), null);
  assert.notEqual(await github().read(), null);
});

test("a repository the environment does not list, or a name that is no pull request, is never asked about", async () => {
  await github().read();
  for (const over of [{ repos: ["acme/other"] }, { repos: undefined }, { repos: [] }, { pull: "evil/app#12" }, { pull: "acme/app/../x#1" }, { pull: "acme/app#0" }, { pull: null }]) {
    const hub = github();
    assert.deepEqual([await hub.read(over), hub.calls], [null, []], JSON.stringify(over));
  }
});

test("a pull request is read for the workspaces the App is set up for", async () => {
  for (const workspaceId of ["ws_other", "", undefined]) {
    const hub = github();
    assert.deepEqual([await hub.read({ workspaceId }), hub.calls], [null, []], String(workspaceId));
  }
  // One already read is not answered from what was kept once its workspace is off the list.
  assert.notEqual(await github().read(), null);
  assert.equal(await github({ named: "" }).read(), null);
});

test("status carries it, from the repositories of the bot's own environment, paused or not", async () => {
  const w = await world({ notes: { [CARD]: card({ harness: "pi", environment: "web", paused: "true" }), "bots/nora/environments/web.md": "---\nkind: environment\nrepos: [acme/app]\n---\n" } });
  const session = runOf("ledger", { flags: [] });
  const r = runner({ ok: true, state: "ended", run: { state: "ended", pr: "acme/app#12" } });
  const asked = [];
  const pull = async (_env, about) => (asked.push(about), { url: "u", state: "merged", checks: null, head: null });
  const said = await ask(w, session, { op: "status", runId: RUN }, r, { pull });
  assert.deepEqual([asked, said.run], [[{ workspaceId: WS, pull: "acme/app#12", repos: ["acme/app"] }], { state: "ended", pr: "acme/app#12", pull: { url: "u", state: "merged", checks: null, head: null } }]);
  assert.equal((await ask(w, session, { op: "status", runId: RUN }, r, { pull: async () => { throw new Error("x"); } })).run.pull, null);
  assert.equal("pull" in (await ask(w, session, { op: "status", runId: RUN }, runner({ ok: true, state: "running", run: { pr: null } }), { pull })).run, false);
});

// ── The box itself, as the runner asks the gate for one ──

async function gate(lines, { helper = true, marked = helper, env = {}, workspaces = OURS, onTex = 0, limitOnTex = 10, spentUsd = 0, raisedUsd = 0 } = {}) {
  const ends = [];
  const tried = [];
  const asked = [];
  const deps = {
    controlPlane: { botRunGrant: async (_workspace, ask) => (asked.push(ask.helper), { grant: { accessToken: `cat_${"1".repeat(64)}`, grantId: "g1", expiresAt: 1 } }), botRunEnd: async (_workspace, { grants }) => (ends.push(grants), { status: "ended" }) },
    resolve: async () => ({ workspaceId: WS, workspaces, actorClientId: `context_bot_runner_ledger${marked ? ".helper" : ""}` }),
    openStore: async () => ({}),
    attach: (store) => { store.treeFacts = async () => ({ served: true, props: [] }); },
    findCard: async () => ({ path: CARD, props: { runs_on: "cloudflare", billing: "subscription", daily_limit: "10", ...lines }, name: "Ledger", owner: "@nora", mine: true }),
    openKey: async (...args) => (tried.push(args), { billing: "subscription", token: `sk-ant-oat01-${"b".repeat(40)}` }),
    bind: async () => ({ ok: true }),
    callTool: async () => ({ content: [] }),
    extraSecrets: async () => [],
    wait: async () => undefined,
    botSpent: async (_env, workspaceId, who) => {
      assert.deepEqual([workspaceId, who], [WS, { owner: "@nora", bot: "ledger" }]);
      if (onTex === null) throw new Error("not counted");
      return { usd: onTex, limitUsd: limitOnTex, over: onTex >= limitOnTex, until: 1 };
    },
  };
  const body = { workspaceId: WS, bot: "ledger", owner: "@nora", botName: "Ledger", spentUsd, raisedUsd, pausedMailed: true, inject: true, ...(helper ? { helper: true } : {}) };
  const response = await serveRunnerGate(new Request("https://gate/runner/start", { method: "POST", body: JSON.stringify(body) }), { CONTEXT_BOT_RUNNER: "on", PUBLIC_ORIGIN: "https://mcp.example.invalid", ...env }, deps);
  return { ...(await response.json()), ends, asked, tried: tried.length };
}

test("a box for helpers opens on Claude Code for a bot on Tex, and for no other bot", async () => {
  const { run } = await gate({ system: "tex", harness: "pi" });
  assert.equal(run.harness, "claude-code");
  for (const [lines, options] of [
    [{ harness: "claude-code" }], [{ harness: "pi" }], [{ system: "tex", harness: "claude-code" }],
    [{ system: "tex", harness: "pi" }, { workspaces: ANYONE }], [{ system: "tex", harness: "pi" }, { workspaces: [] }],
  ]) {
    const said = await gate(lines, options);
    assert.deepEqual([said.skip, said.run, said.tried, said.ends.length, said.ends[0]?.length], ["not on tex", undefined, 0, 1, 1], JSON.stringify(lines));
  }
  assert.equal((await gate({ system: "tex", harness: "pi", paused: "true" })).skip, "paused");
});

test("the box holds a grant marked a helper's, and one that comes back unmarked is ended, never handed over", async () => {
  const opened = await gate({ system: "tex", harness: "pi" });
  assert.deepEqual([opened.asked, typeof opened.run.grant], [[true], "string"]);
  const unmarked = await gate({ system: "tex", harness: "pi" }, { marked: false });
  assert.deepEqual([unmarked.skip, unmarked.run, unmarked.ends.length, unmarked.ends[0].length], ["not marked", undefined, 1, 1]);
  assert.deepEqual((await gate({ harness: "claude-code" }, { helper: false })).asked, [undefined], "a bot's own run is not marked");
});

test("where Tex answers the bot, its helpers' box still opens and any other start of the box is held", async () => {
  const env = { TEXTING: { runWired: async () => ({ on: true }) } };
  assert.equal((await gate({ system: "tex", harness: "pi" }, { env })).run.harness, "claude-code");
  assert.equal((await gate({ system: "tex", harness: "pi" }, { env, helper: false })).skip, "on tex");
});

test("a start that doesn't ask for helpers is what it was, for our own bots and anybody's", async () => {
  for (const workspaces of [ANYONE, OURS]) {
    assert.equal((await gate({ harness: "claude-code" }, { helper: false, workspaces })).run.harness, "claude-code");
    assert.equal((await gate({ system: "tex", harness: "pi" }, { helper: false, workspaces })).skip, "self-hosted");
  }
});

test("a helper's box counts what the bot spent on Tex against the same daily limit, and Raise lifts it", async () => {
  const card = { system: "tex", harness: "pi" };
  for (const [counts, open] of [
    [{ onTex: 9.99 }, true], [{ onTex: 10 }, false], [{ spentUsd: 10 }, false], [{ onTex: 10, raisedUsd: 5 }, true], [{ onTex: 12, limitOnTex: 15 }, true], [{ spentUsd: 12, limitOnTex: 15 }, true], [{ onTex: 15, limitOnTex: 15 }, false], [{ onTex: 6, spentUsd: 6 }, true],
  ]) {
    const said = await gate(card, counts);
    assert.deepEqual([said.run !== undefined, said.paused === true, said.tried], [open, !open, open ? 1 : 0], JSON.stringify(counts));
  }
  const unread = await gate(card, { onTex: null });
  assert.deepEqual([unread.skip, unread.tried, unread.ends.length], ["workspace busy", 0, 1], "never read as nothing spent");
  assert.equal((await gate({ harness: "claude-code" }, { helper: false, onTex: null })).run.harness, "claude-code");
});

test("what a box spent is counted on the bot it names and its person, and one not counted says so", async () => {
  const told = [];
  const ask = async (fields, countSpend) => (await serveRunnerGate(new Request("https://gate/runner/spend", { method: "POST", body: JSON.stringify({ workspaceId: WS, bot: "ledger", owner: "Nora", usd: 0.5, key: "b1:1", ...fields }) }), {}, { controlPlane: {}, countSpend })).json();
  assert.deepEqual(await ask({}, async (_env, ...rest) => { told.push(rest); return { usd: 0.5 }; }), { ok: true });
  assert.deepEqual(told, [[WS, { owner: "@nora", bot: "ledger", usd: 0.5, key: "b1:1" }]]);
  assert.deepEqual(await ask({}, async () => { throw new Error("not counted"); }), { ok: false });
  for (const bad of [{ usd: -1 }, { usd: "5" }, { key: "" }, { key: undefined }]) assert.deepEqual(await ask(bad), { ok: false }, JSON.stringify(bad));
});

test("what one answer in a box used is handed on as it is said, for the bot it names, and one not counted says so", async () => {
  const told = [];
  const use = { part: "helper", run: "r:t-1", named: ["card-lookup"], fresh: 1, cacheWrite: 0, cacheRead: 0, output: 1, microUsd: 5 };
  const ask = async (countUse) => (await serveRunnerGate(new Request("https://gate/runner/use", { method: "POST", body: JSON.stringify({ workspaceId: WS, bot: "ledger", owner: "Nora", key: "use:1", use }) }), {}, { controlPlane: {}, countUse })).json();
  assert.deepEqual(await ask(async (_env, ...rest) => { told.push(rest); }), { ok: true });
  assert.deepEqual(told, [[WS, { owner: "@nora", bot: "ledger", key: "use:1", use }]]);
  assert.deepEqual(await ask(async () => { throw new Error("not counted"); }), { ok: false });
});
