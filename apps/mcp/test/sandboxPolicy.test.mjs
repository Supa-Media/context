/**
 * A LAB TEST CHAT'S SANDBOX POLICY (`../src/labSandbox/policy.js`): the Context side of the Lab's test chats, which
 * stays in the gateway until Tex's Worker runs them. Moved here from the Tex tests that left for Supa-Media/tex
 * (texComputerSandbox, tapbackEnding); what Tex's turn does with these answers is tested there.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named test observed failing, reverted.
 *
 *  1. `sandboxComputer` passing the model's `owner` through unchanged.
 *     → "a Lab test chat gets a computer of its own, never the person's or the chat's" fails.
 *  2. `sandboxEnvOf` keeping the real `TEX_COMPUTER` binding.
 *     → "a Lab test chat gets a computer of its own, never the person's or the chat's" fails.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { LAB_SANDBOX_KEY, sandboxComputer, sandboxEnvOf, sandboxedTool, toolAnswer } from "../src/labSandbox/policy.js";

const TAG = "a".repeat(64);

test("a Lab test chat gets a computer of its own, never the person's or the chat's", async () => {
  const seen = [];
  const real = { fetch: async (url, init) => (seen.push(JSON.parse(init.body)), new Response(JSON.stringify({ ok: true }), { status: 200 })) };
  const one = sandboxComputer(real, "box-one");
  const two = sandboxComputer(real, "box-two");
  await one.fetch("https://tex-computer/computer/run", { method: "POST", body: JSON.stringify({ owner: TAG, command: "ls" }) });
  await one.fetch("https://tex-computer/computer/run", { method: "POST", body: JSON.stringify({ owner: TAG, command: "ls" }) });
  await two.fetch("https://tex-computer/computer/run", { method: "POST", body: JSON.stringify({ owner: TAG, command: "ls" }) });
  assert.match(seen[0].owner, /^[0-9a-f]{64}$/);
  assert.notEqual(seen[0].owner, TAG, "never the real tag");
  assert.equal(seen[0].owner, seen[1].owner, "the same test chat keeps its computer");
  assert.notEqual(seen[0].owner, seen[2].owner, "another test chat gets another");
  assert.equal(seen[0].command, "ls");
  const refused = await sandboxComputer(real, "").fetch("https://tex-computer/computer/run", { method: "POST", body: JSON.stringify({ owner: TAG }) });
  assert.equal(refused.status, 400);
  assert.equal(seen.length, 3, "no test chat id, no call");
  const env = sandboxEnvOf({ TEX_COMPUTER: real }, { gate: { about: { sandboxId: "box-one" } } });
  assert.notEqual(env.TEX_COMPUTER, real, "the test env never holds the real binding");
  assert.equal(sandboxEnvOf({ TEX_COMPUTER: real }, { gate: { about: {} } }).TEX_COMPUTER, undefined);
});

test("a Lab test chat runs tex_computer for real on its own computer, and still refuses a browser", async () => {
  const kept = [];
  const gate = { record: (write) => kept.push(write) };
  assert.equal(await toolAnswer("tex_computer", { op: "run", command: "ls" }, gate), null, "null runs it for real");
  assert.deepEqual(kept, [], "never listed as refused");
  const refused = await toolAnswer("browse", { url: "https://example.com" }, gate);
  assert.equal(refused.isError, true, "a browser is still refused");
});

test("in a Lab test chat the tapback runs for real (2026-11-17: answered as a write, Tex texted \"Heart sent.\")", async () => {
  const gate = { record() {}, async kvGet() { return null; }, async kvPut() {} };
  // "tapback" is the tool name Tex's Worker uses for a tapback.
  assert.equal(await sandboxedTool({ [LAB_SANDBOX_KEY]: gate }, { name: "tapback", args: { emoji: "❤️" } }), null, "not answered by the sandbox: the turn's own tool runs");
});
