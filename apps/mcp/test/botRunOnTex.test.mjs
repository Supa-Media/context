/**
 * A bot's own run on Tex, over Context's door (SUPA-367): it learns its own session (`tex_session`), spends model rounds
 * counted on its person (`tex_model` purpose `bot-run`), and reaches `tex_bot` and the plan door by the paths Tex's
 * Worker sends. The attacks: a bot's grant with the flags off, another purpose, another client under the new purpose, a
 * helper or a group chat behind the same client, and a call that names whose spend it is.
 *
 * Sabotage record (2026-12-24, temporary local edits, reverted): letting a helper or a group chat pass as a bot's run
 * fails "nobody but a bot's own run" and "a bot's run learns its own session".
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { serveTexMcp } from "../src/http/texMcpDoor.js";
import { texModelAction } from "../src/tools/texModel.js";
import { texSessionAction } from "../src/tools/texSession.js";
import { BOT_OVER_LIMIT } from "../../../packages/shared/src/texContract/botDoor.cjs";
import { PLAN_MODEL_PATH } from "../../../packages/shared/src/texContract/planModel.cjs";
import { CONTROL_PLANE_ORIGIN, createControlPlaneStub, createS3Backend, GATEWAY_SECRET } from "./controlPlaneStub.mjs";
import { doorCall, DoorError } from "./recordedDoor.mjs";
import { FLAGS, runOf, sessionOf, WS } from "./texBotWorld.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";

const AI = { AI_GATEWAY_ACCOUNT_ID: "0123456789abcdef0123456789abcdef", AI_GATEWAY_ID: "context-gw", AI_GATEWAY_TOKEN: `gw-token-${"a".repeat(20)}` };
const BODY = { model: "claude-test-5", max_tokens: 100, messages: [{ role: "user", content: [{ type: "text", text: "hello" }] }] };
const USAGE = { input: 5, output: 2, cacheRead: 0, cacheWrite: 0 };

/** The meter, answering as the control plane does and keeping what it was asked. */
function meter({ start = { allowed: true, remaining: 5 }, recorded = true } = {}) {
  const calls = [];
  return {
    calls,
    controlPlane: {
      startBuiltinTurn: async (token, workspaceId, options) => (calls.push(["start", token, workspaceId, options]), start),
      recordBuiltinUsage: async (token, workspaceId, usage) => (calls.push(["meter", token, workspaceId, usage]), recorded),
      builtinSpendShare: async (token, workspaceId) => (calls.push(["share", token, workspaceId]), { used: 3 }),
    },
  };
}
/** What the bot spent is `botSpend.test.mjs`'s: here every bot is under its limit. */
const UNDER = { check: async () => ({ over: false, until: null }), add: async () => {} };
const served = { status: 200, text: JSON.stringify({ usage: { input_tokens: 5, output_tokens: 2 } }) };
async function model(session, args, m = meter()) {
  const sent = [];
  const result = await texModelAction({ purpose: "bot-run", ...args }, session, { env: AI, controlPlane: m.controlPlane, spend: UNDER, send: async (body) => (sent.push(body), served) });
  return { result, sent, calls: m.calls };
}

test("a bot's run starts, rounds, meters and shares on its own grant, never on what the call names", async () => {
  const session = runOf("ledger");
  const start = await model(session, { op: "start", workspaceId: "ws_other", background: true });
  assert.deepEqual(start.result.structuredContent, { allowed: true, reason: null });
  assert.deepEqual(start.calls, [["start", session.accessToken, WS, {}]], "counted on the cap, never as background");
  const round = await model(session, { op: "round", body: BODY, workspaceId: "ws_other" });
  assert.equal(round.result.structuredContent.status, 200);
  assert.deepEqual(round.calls.map(([kind, token, workspace]) => [kind, token, workspace]), [["start", session.accessToken, WS], ["meter", session.accessToken, WS]]);
  assert.deepEqual([round.calls[0][3].round, round.calls[0][3].background], [true, false]);
  assert.equal((await model(session, { op: "meter", model: "anthropic/claude-test-5", usage: USAGE, failed: false, ms: 5 })).calls[0][0], "meter");
  assert.equal((await model(session, { op: "share", usage: [{ model: "anthropic/claude-test-5", ...USAGE }] })).result.structuredContent.used, 3);
});

test("a round is not run past the cap, for a dead grant or with no meter, and an unmetered answer is kept back", async () => {
  const session = runOf("ledger");
  for (const start of [{ allowed: false, reason: "daily_cap" }, { allowed: false, reason: "not_texts" }, null]) {
    const { result, sent } = await model(session, { op: "round", body: BODY }, meter({ start }));
    assert.deepEqual([result.isError, sent.length], [true, 0], JSON.stringify(start));
  }
  const lost = await model(session, { op: "round", body: BODY }, meter({ recorded: false }));
  assert.deepEqual([lost.result.isError, lost.result.structuredContent], [true, undefined]);
});

test("over the day's allowance, a bot's start and round say so in one shape, and nothing else reads as it", async () => {
  const session = runOf("ledger");
  const now = () => Date.UTC(2026, 11, 24, 23, 59, 59, 999);
  const until = Date.UTC(2026, 11, 25);
  const ask = async (start, args, as = session) => {
    const m = meter({ start });
    if (start === "unreachable") m.controlPlane.startBuiltinTurn = async () => { throw new Error("gone"); };
    return await texModelAction({ purpose: "bot-run", ...args }, as, { env: AI, controlPlane: m.controlPlane, spend: UNDER, send: async () => served, now });
  };
  const capped = { allowed: false, reason: "daily_cap" };
  assert.deepEqual((await ask(capped, { op: "start" })).structuredContent, { allowed: false, reason: BOT_OVER_LIMIT, until });
  const round = await ask(capped, { op: "round", body: BODY });
  assert.deepEqual([round.isError, round.structuredContent], [true, { refused: BOT_OVER_LIMIT, until }]);
  for (const start of [{ allowed: false, reason: "not_texts" }, { allowed: false, reason: "switched_off" }, null]) {
    assert.deepEqual((await ask(start, { op: "start" })).structuredContent, { allowed: false, reason: null });
    assert.equal((await ask(start, { op: "round", body: BODY })).structuredContent, undefined);
  }
  for (const args of [{ op: "start" }, { op: "round", body: BODY }]) {
    const lost = await ask("unreachable", args);
    assert.deepEqual([lost.isError, lost.structuredContent], [true, undefined]);
  }
  const texted = await ask(capped, { op: "start", purpose: "self-review" }, sessionOf());
  assert.deepEqual(texted.structuredContent, { allowed: false, reason: "daily_cap" }, "every other purpose answers as before");
});

test("nobody but a bot's own run, with both flags on, uses the purpose; and a bot's run uses no other", async () => {
  const refused = [
    runOf("ledger", { flags: [] }),
    runOf("ledger", { flags: FLAGS.filter((flag) => flag !== "bots.on-tex") }),
    runOf("ledger", { flags: FLAGS.filter((flag) => flag !== "bots.grant-per-run") }),
    runOf("ledger", { helper: { name: "Helper" } }),
    runOf("ledger", { texChatId: "chat1" }),
    runOf("ledger", { scopes: ["context:read"] }),
    runOf("ledger", { actorClientId: "context_bot_runner_" }),
    runOf("ledger", { actorClientId: "x_context_bot_runner_ledger" }),
    sessionOf(),
    sessionOf({ actorClientId: "context_console" }),
    sessionOf({ actorClientId: "mcp_client" }),
  ];
  for (const session of refused) {
    for (const args of [{ op: "start" }, { op: "round", body: BODY }, { op: "share", usage: [{ model: "m", ...USAGE }] }]) {
      const { result, sent, calls } = await model(session, args);
      assert.deepEqual([result.isError, sent.length, calls.length], [true, 0, 0], `${session.actorClientId} ${args.op}`);
    }
  }
  for (const purpose of ["texted-turn", "mail-run", "self-review", "nightly", "note-run", "job-check"]) {
    const { result, calls } = await model(runOf("ledger"), { op: "start", purpose });
    assert.deepEqual([result.isError, calls.length], [true, 0], purpose);
  }
  const asked = await model(runOf("ledger"), { op: "ask", model: "anthropic/claude-test-5", messages: [{ role: "user", text: "hi" }] });
  assert.deepEqual([asked.result.isError, asked.sent.length, asked.calls.length], [true, 0, 0]);
});

test("a bot's run learns its own session once bots run on Tex, with no seals and no texts", async () => {
  const session = runOf("ledger", { workspaces: [{ workspaceId: WS, slug: "nora", kind: "personal", role: "owner" }] });
  const { structuredContent: facts } = await texSessionAction({}, session, {}, { env: { GATEWAY_SECRET: "x".repeat(32) } });
  assert.deepEqual([facts.session.workspaceId, facts.session.actorClientId, facts.seals, facts.textsCleared], [WS, "context_bot_runner_ledger", null, false]);
  assert.ok(!JSON.stringify(facts).includes(session.accessToken));
  for (const other of [runOf("ledger", { flags: [] }), runOf("ledger", { helper: { name: "Helper" } }), runOf("ledger", { texChatId: "c" })]) {
    const result = await texSessionAction({}, other, {}, {});
    assert.deepEqual([result.isError, result.structuredContent], [true, undefined]);
  }
});

// ── Over the door itself, as Tex's Worker sends it ──

const S3 = "https://s3.example-bot-on-tex.test";
const RUN = `cat_botontex_run_${"0".repeat(24)}`;
const TEXTS = `cat_botontex_text_${"1".repeat(23)}`;
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };
const restore = [];
/** The door, its sessions resolved by the control plane and carrying `flags` as a staff member's do. */
const doorWith = (flags = FLAGS) => ({
  async fetch(request) {
    const { ctx, settle } = createWorkerCtx();
    const response = await serveTexMcp(request, env, ctx, { sessions: { session: async (_token, resolve) => ({ ...(await resolve()), flags: [...flags] }) } });
    await settle();
    return response;
  },
});

before(async () => {
  const s3 = createS3Backend(S3);
  restore.push(s3.install());
  const controlPlane = createControlPlaneStub();
  restore.push(controlPlane.install());
  controlPlane.serveTreesFrom(null, { s3 });
  controlPlane.addWorkspace("ws_botontex", "botontex", { provider: "s3", endpoint: S3, region: "auto", bucket: "bot-on-tex", accessKeyId: "AKIAEXAMPLEEXAMPLEBT", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEBT", forcePathStyle: true, capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" }, status: "active" });
  s3.bucketFor("bot-on-tex").set("index.md", { body: "# Home", etag: "i0" });
  const who = { workspaceId: "ws_botontex", role: "owner", userId: "user_botontex" };
  await controlPlane.addGrant({ ...who, accessToken: RUN, scopes: ["context:read", "context:write"], clientId: "context_bot_runner_ledger" });
  await controlPlane.addGrant({ ...who, accessToken: TEXTS, scopes: ["context:read", "context:write", "context:private"], clientId: "context_texts" });
});
after(() => {
  for (const undo of restore.reverse()) undo?.();
});

test("over the door, tex_session and tex_bot answer the grant that came with the call", async () => {
  const call = (flags, token, name, args = {}) => doorCall(doorWith(flags), token, { name, arguments: args }, { action: true });
  assert.equal((await call(FLAGS, RUN, "tex_session")).structuredContent.session.actorClientId, "context_bot_runner_ledger");
  assert.equal((await call([], RUN, "tex_session")).isError, true, "off, a bot's run is refused as before");
  assert.deepEqual((await call(FLAGS, TEXTS, "tex_bot", { op: "settings", bot: "ledger" })).structuredContent, { why: "no such bot" });
  assert.equal((await call(FLAGS, TEXTS, "tex_bot", { op: "settings" })).structuredContent.choice, null);
  assert.equal((await call(FLAGS, RUN, "tex_bot", { op: "settings", bot: "other" })).isError, true);
  await assert.rejects(call(FLAGS, `cat_nobody_${"9".repeat(30)}`, "tex_bot", { op: "settings" }), (error) => error instanceof DoorError && error.status === 401);
});

test("over the door, a plan request opens the person's own store and says there is no plan", async () => {
  const ask = (token, flags) =>
    doorWith(flags).fetch(new Request(`https://context-mcp.binding${PLAN_MODEL_PATH}?path=/v1/messages`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "x-context-plan-harness": "claude-code", "anthropic-beta": "oauth-2025-04-20" }, body: "{}" }));
  const on = await ask(TEXTS);
  assert.deepEqual([on.status, on.headers.get("x-context-plan"), await on.json()], [409, "none", { error: "no_plan", why: "no environment" }]);
  assert.equal((await (await ask(TEXTS, [])).json()).why, "off");
  assert.equal((await ask(`cat_nobody_${"9".repeat(30)}`)).status, 401);
});
