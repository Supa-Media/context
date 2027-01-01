/**
 * The app's move between a computer and the cloud (`src/http/moveAcrossRoute.js`): who may ask, which workspaces it
 * takes, and that it is the move an agent makes (`moveAcrossComputer.test.mjs` has that move itself).
 *
 * Sabotage, each confirmed to fail a case here: drop the client check; drop the check that a computer keeps one end;
 * try the next name after any refusal.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { moveNoteAcross } from "../../../packages/sdk/operations.js";
import { APP_ROUTES } from "../src/http/appRoutes.js";
import { MOVE_ACROSS_PATH, handleMoveAcross } from "../src/http/moveAcrossRoute.js";
import { localWorld } from "./localWorld.mjs";

const INPUT = { from: { workspaceId: "ws_cloud", path: "open/plan.md" }, to: { workspaceId: "ws_local", path: "work/plan.md" } };
const said = (text, isError) => ({ content: [{ type: "text", text }], ...(isError ? { isError } : {}) });

/** What the route answers, and what it asked the tools. `answers` are theirs, in order, the last one repeated. */
async function ask(body, { who = "owner", grant, method = "POST", answers = [said("moved: a → b")] } = {}) {
  const session = await localWorld().session(who, { grant, slug: who === "stranger" ? "stranger" : "cloud" });
  const calls = [];
  const call = async (params) => { calls.push(params); return answers[Math.min(calls.length, answers.length) - 1]; };
  const request = new Request(`https://gateway.test${MOVE_ACROSS_PATH}`, { method, ...(method === "POST" ? { body: JSON.stringify(body) } : {}) });
  const response = await handleMoveAcross(request, {}, session, MOVE_ACROSS_PATH, {}, undefined, call);
  return { status: response.status, body: await response.json(), calls };
}

test("the app's call and an agent's are one move of one tool", async () => {
  assert.equal(moveNoteAcross.path, MOVE_ACROSS_PATH);
  assert.ok(APP_ROUTES.has(MOVE_ACROSS_PATH));
  const { status, body, calls } = await moveNoteAcross.call((_path, sent) => ask(sent), INPUT);
  assert.deepEqual([status, body], [200, { ok: true, text: "moved: a → b" }]);
  const agent = moveNoteAcross.mcp({ from: { workspace: "@cloud", path: "open/plan.md" }, to: { workspace: "@studio", path: "work/plan.md" } });
  assert.deepEqual(calls, [{ name: moveNoteAcross.agent.tool, arguments: agent.arguments.args }]);
  assert.throws(() => moveNoteAcross.request({ from: INPUT.from, to: { workspaceId: "ws_local" } }), TypeError);
});

test("a name that is taken gets the next number, and no other refusal is asked again", async () => {
  const taken = said("conflict: destination already exists: @studio/work/plan.md. Nothing was moved.", true);
  const second = await ask(INPUT, { answers: [taken, said("moved: a → b")] });
  assert.equal(second.body.ok, true);
  assert.deepEqual(second.calls.map((call) => call.arguments.destination), ["work/plan.md", "work/plan 2.md"]);
  const all = await ask(INPUT, { answers: [taken] });
  assert.deepEqual([all.body.ok, all.calls.length], [false, 9]);
  const refused = await ask(INPUT, { answers: [said("not moved: the computer is asleep", true)] });
  assert.deepEqual([refused.status, refused.body, refused.calls.length], [200, { ok: false, text: "not moved: the computer is asleep" }, 1]);
});

test("only the app, only between workspaces the person is in, and only when a computer keeps one", async () => {
  const none = async (...args) => { const { status, calls } = await ask(...args); assert.equal(calls.length, 0); return status; };
  assert.equal(await none(INPUT, { grant: { clientId: "mcp_client" } }), 403);
  assert.equal(await none(INPUT, { who: "stranger" }), 403);
  assert.equal(await none(INPUT, { method: "GET" }), 405);
  assert.equal(await none({ from: INPUT.from, to: { workspaceId: "ws_owner", path: "a.md" } }), 400);
  assert.equal(await none({ from: INPUT.to, to: INPUT.to }), 400);
  for (const body of [null, {}, { from: INPUT.from }, { from: INPUT.from, to: { workspaceId: "ws_local", path: "" } }, { from: INPUT.from, to: { workspaceId: "ws_local", path: "a".repeat(3000) } }]) assert.equal(await none(body), 400);
});
