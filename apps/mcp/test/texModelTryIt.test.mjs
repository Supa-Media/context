/**
 * `tex_model` purpose `try-it` (`src/tools/texModel.js`): the AI tab's Try it, run in Tex's own Worker since
 * 2026-11-29 (Tex's Worker, behind `src/http/tryItDoor.js`), asks Context for its start, its
 * rounds and its meter on the console grant's own token. Who may is checked on every call from the session the token
 * resolved to: the console's own client, a person who edits `@context-lc`, and, at the start, the control plane again
 * with `tryIt` (it decides from the grant). Every spend is metered as a try, on that session's person, never on
 * anything the call names, with the router's decision tokens as the gateway metered them in-process.
 *
 * Sabotage (run, seen failing, reverted, 2026-11-29): `texModelAction` without the per-call `editsPinnedContext` check
 * → "a console grant whose person does not edit @context-lc is refused every op" fails; `meterAs` without `tryIt`
 * → "a try's spend is metered as a try" fails; `tryStart` asking `startBuiltinTurn` without `tryIt` → "a try's start
 * asks the control plane with tryIt" fails.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { texModelAction } from "../src/tools/texModel.js";
import { AI_GATEWAY_ENV } from "./agentModelFixture.mjs";

const EDITOR = {
  actorUserId: "user_try",
  actorClientId: "context_console",
  accessToken: "cat_try_console",
  workspaceId: "ws_try_mine",
  scopes: ["context:read", "context:write", "context:private"],
  grantScopes: ["context:read", "context:write", "context:private"],
  workspaces: [
    { workspaceId: "ws_try_mine", slug: "tryer", kind: "personal", role: "owner" },
    { workspaceId: "ws_try_pinned", slug: "context-lc", kind: "shared", role: "editor" },
  ],
};
const MEMBER = { ...EDITOR, actorUserId: "user_member", accessToken: "cat_try_member", workspaceId: "ws_member", workspaces: [{ workspaceId: "ws_member", slug: "member", kind: "personal", role: "owner" }, { workspaceId: "ws_try_pinned", slug: "context-lc", kind: "shared", role: "member" }] };
const TEXTS = { ...EDITOR, actorClientId: "context_texts" };
const AI_CLIENT = { ...EDITOR, actorClientId: "some_mcp_client" };

const ROUND = { model: "claude-haiku-5-5", max_tokens: 100, messages: [{ role: "user", content: "hi" }] };
const ROUND_ANSWER = JSON.stringify({ content: [{ type: "text", text: "Hi." }], usage: { input_tokens: 7, output_tokens: 3 } });

function plane(verdict = { allowed: true, remaining: 4 }) {
  const seen = { starts: [], reports: [] };
  return {
    seen,
    startBuiltinTurn: async (token, workspaceId, options) => (seen.starts.push({ token, workspaceId, options }), verdict),
    recordBuiltinUsage: async (token, workspaceId, report) => (seen.reports.push({ token, workspaceId, report }), true),
  };
}

const send = async () => ({ status: 200, text: ROUND_ANSWER });
const run = (args, session, controlPlane) => texModelAction(args, session, { env: { ...AI_GATEWAY_ENV }, controlPlane, send, ask: async () => ({ text: "ok", usage: { input: 1, output: 1 } }) });
const data = (result) => result?.structuredContent;

test("a try's start asks the control plane with tryIt, on the session's own token, and answers its code", async () => {
  const cp = plane({ allowed: false, reason: "not_texts" });
  assert.deepEqual(data(await run({ purpose: "try-it", op: "start", workspaceId: "ws_other" }, EDITOR, cp)), { allowed: false, reason: "not_texts" });
  assert.deepEqual(cp.seen.starts, [{ token: "cat_try_console", workspaceId: "ws_try_mine", options: { tryIt: true } }]);
  assert.deepEqual(data(await run({ purpose: "try-it", op: "start" }, EDITOR, plane({ allowed: true }))), { allowed: true, reason: null });
  assert.deepEqual(data(await run({ purpose: "try-it", op: "start" }, EDITOR, plane({ allowed: false, reason: "daily_cap" }))), { allowed: false, reason: "daily_cap" });
  // A reason that is not a code is never passed on.
  assert.deepEqual(data(await run({ purpose: "try-it", op: "start" }, EDITOR, plane({ allowed: false, reason: "Some words here" }))), { allowed: false, reason: null });
  const down = { ...plane(), startBuiltinTurn: async () => { throw new Error("down"); } };
  assert.equal((await run({ purpose: "try-it", op: "start" }, EDITOR, down)).isError, true, "a control plane that cannot be reached is no yes");
});

test("a try's spend is metered as a try, on the session's person, with its decision tokens", async () => {
  const cp = plane();
  const metered = await run({ purpose: "try-it", op: "meter", model: "anthropic/claude-haiku-5-5", usage: { input: 5, output: 2 }, decision: 40, failed: false, ms: 12, workspaceId: "ws_other" }, EDITOR, cp);
  assert.equal(metered.isError, undefined, JSON.stringify(metered));
  const workersAi = await run({ purpose: "try-it", op: "meter", model: "@cf/meta/llama-3.1-8b-instruct", usage: { input: 1, output: 1 }, failed: false, ms: 1 }, EDITOR, cp);
  assert.equal(workersAi.isError, undefined, "a Workers AI model the try ran on is metered by its name");
  const round = await run({ purpose: "try-it", op: "round", body: ROUND }, EDITOR, cp);
  assert.equal(data(round).status, 200);
  assert.deepEqual(cp.seen.reports.map((entry) => [entry.token, entry.workspaceId, entry.report.tryIt, entry.report.decision, entry.report.noteRun]), [
    ["cat_try_console", "ws_try_mine", true, 40, undefined],
    ["cat_try_console", "ws_try_mine", true, 0, undefined],
    ["cat_try_console", "ws_try_mine", true, 0, undefined],
  ]);
  assert.deepEqual([cp.seen.reports[2].report.input, cp.seen.reports[2].report.output], [7, 3], "a round is metered as it ran");
});

test("a console grant whose person does not edit @context-lc is refused every op, and nothing is sent or metered", async () => {
  const cp = plane();
  for (const op of [{ op: "start" }, { op: "round", body: ROUND }, { op: "meter", model: "anthropic/claude-haiku-5-5", usage: {} }, { op: "ask", model: "anthropic/claude-haiku-5-5", messages: [{ role: "user", text: "hi" }] }]) {
    const refused = await run({ purpose: "try-it", ...op }, MEMBER, cp);
    assert.equal(refused.isError, true, op.op);
  }
  assert.deepEqual(cp.seen, { starts: [], reports: [] });
});

test("try-it is the console's: a texting grant or an AI client's, even its person an editor, is refused", async () => {
  const cp = plane();
  for (const session of [TEXTS, AI_CLIENT, { ...EDITOR, scopes: ["context:read"] }, { ...EDITOR, accessToken: "" }]) {
    assert.equal((await run({ purpose: "try-it", op: "start" }, session, cp)).isError, true, session.actorClientId);
    assert.equal((await run({ purpose: "try-it", op: "round", body: ROUND }, session, cp)).isError, true, session.actorClientId);
  }
  assert.deepEqual(cp.seen, { starts: [], reports: [] });
});
