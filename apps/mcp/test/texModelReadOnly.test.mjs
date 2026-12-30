/**
 * A READ-ONLY TEXTING GRANT'S TURN IS STARTED AND METERED, AS IN-PROCESS (`tools/texModel.js` `readOnlyTurnSpend`).
 *
 * A group member's chat grant can be `context:read` only (the chat's turn writes nothing for them). In-process the
 * turn never asked for write scope to spend its model (`turn.js` `openProvider`): the control plane decided and
 * counted the turn on that grant. In Tex's Worker the turn asks `tex_model` purpose `texted-turn` for `start` and
 * `meter`, which asked for write scope, so such a turn answered `model_unavailable` (`agentGroupTurn.test.mjs`).
 *
 * Now a texting grant (a person's, a group chat's) may `start` and `meter` a texted turn whatever its scope, counted
 * on its own person. Everything else still needs write: a read-only grant's `round` or `ask` (its rounds are Tex's
 * own keys'), every other purpose, and every other client (the console, an AI client, a routine).
 *
 * Sabotage: with `readOnlyTurnSpend` true for any purpose, "every other purpose" fails; true for any client, "the
 * console's, an AI client's or a routine's" fails; false, the first test fails.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { texModelAction } from "../src/tools/texModel.js";

const MODEL = "anthropic/claude-test-5";
const AI = { AI_GATEWAY_ACCOUNT_ID: "0123456789abcdef0123456789abcdef", AI_GATEWAY_ID: "context-gw", AI_GATEWAY_TOKEN: `gw-token-${"a".repeat(20)}` };

/** A session as the door resolves one, its token unlisted. */
function sessionOf(clientId, scopes, token = `cat_${clientId}_${scopes.length}_000000`) {
  const session = { actorClientId: clientId, actorUserId: "user_reader", workspaceId: "ws_band", grantId: "grant_reader", scopes, grantScopes: scopes };
  Object.defineProperty(session, "accessToken", { value: token, enumerable: false });
  return session;
}

/** A door whose control plane records each start and meter, and whose payers record anything sent. */
function doorOf() {
  const starts = [];
  const usage = [];
  const sent = [];
  const controlPlane = {
    startBuiltinTurn: async (token, workspaceId, flags) => (starts.push({ token, workspaceId, ...(flags ?? {}) }), { allowed: true, remaining: 9 }),
    recordBuiltinUsage: async (token, workspaceId, fields) => (usage.push({ token, workspaceId, ...fields }), true),
  };
  const ask = async (call) => (sent.push(call), { text: "ok", usage: { input: 1, output: 1 } });
  const send = async (body) => (sent.push(body), { status: 200, text: "{}", refusal: null });
  return { starts, usage, sent, door: { env: AI, controlPlane, ask, send } };
}

const READ = ["context:read"];
const METER = { op: "meter", purpose: "texted-turn", model: MODEL, usage: { input: 7, output: 2 }, failed: false, ms: 40 };

test("a read-only group chat grant, or a person's, starts and meters its texted turn on its own person", async () => {
  for (const client of ["context_texts_group", "context_texts"]) {
    const { starts, usage, door } = doorOf();
    const session = sessionOf(client, READ);
    const started = await texModelAction({ op: "start", purpose: "texted-turn" }, session, door);
    assert.equal(started.isError, undefined, `${client}: ${JSON.stringify(started)}`);
    assert.deepEqual(started.structuredContent, { allowed: true, reason: null });
    const metered = await texModelAction({ ...METER, workspaceId: "ws_other" }, session, door);
    assert.equal(metered.isError, undefined);
    assert.equal(starts.length, 1);
    assert.equal(starts[0].token, session.accessToken, "counted on the grant's own person");
    assert.equal(starts[0].workspaceId, "ws_band");
    assert.equal(usage.length, 1);
    assert.equal(usage[0].token, session.accessToken);
    assert.equal(usage[0].workspaceId, "ws_band", "never the workspace the arguments name");
  }
});

test("a read-only texting grant runs no round and no ask here: its rounds are Tex's own keys'", async () => {
  const { sent, usage, door } = doorOf();
  const session = sessionOf("context_texts_group", READ);
  const body = { model: "claude-test-5", max_tokens: 10, messages: [{ role: "user", content: "hi" }] };
  assert.equal((await texModelAction({ op: "round", purpose: "texted-turn", body }, session, door)).isError, true);
  assert.equal((await texModelAction({ op: "ask", purpose: "texted-turn", model: MODEL, messages: [{ role: "user", text: "hi" }] }, session, door)).isError, true);
  assert.equal(sent.length, 0);
  assert.equal(usage.length, 0);
});

test("a read-only texting grant asks for nothing else: every other purpose still needs write", async () => {
  const { starts, usage, sent, door } = doorOf();
  for (const client of ["context_texts", "context_texts_group"]) {
    const session = sessionOf(client, READ);
    for (const purpose of ["job-check", "mail-run", "self-review"]) {
      assert.equal((await texModelAction({ op: "meter", purpose, model: MODEL, usage: { input: 1 } }, session, door)).isError, true, `${client} ${purpose} meter`);
      assert.equal((await texModelAction({ op: "start", purpose }, session, door)).isError, true, `${client} ${purpose} start`);
    }
  }
  assert.deepEqual([starts.length, usage.length, sent.length], [0, 0, 0]);
});

test("the console's, an AI client's or a routine's read-only grant is still refused a texted turn's spend", async () => {
  const { starts, usage, door } = doorOf();
  for (const client of ["context_console", "claude_desktop", "context_routines", "context_dreams"]) {
    const session = sessionOf(client, READ);
    assert.equal((await texModelAction({ op: "start", purpose: "texted-turn" }, session, door)).isError, true, `${client} start`);
    assert.equal((await texModelAction(METER, session, door)).isError, true, `${client} meter`);
  }
  assert.deepEqual([starts.length, usage.length], [0, 0]);
});

test("Tex can report OpenRouter Flash usage only as a text meter", async () => {
  const { usage, door, sent } = doorOf();
  const session = sessionOf("context_texts", [...READ, "context:write"]);
  const report = { op: "meter", purpose: "texted-turn", model: "deepseek/deepseek-v4.1-flash-1214", usage: { input: 11, cacheRead: 89, output: 10 } };
  assert.equal((await texModelAction(report, session, door)).isError, undefined);
  assert.equal((await texModelAction({ ...report, purpose: "job-check" }, session, door)).isError, true);
  assert.equal((await texModelAction({ ...report, model: "deepseek/other" }, session, door)).isError, true);
  assert.equal(sent.length, 0);
  assert.equal(usage.length, 1);
  assert.equal(usage[0].cacheRead, 89);
  assert.equal(usage[0].model, report.model);
});
