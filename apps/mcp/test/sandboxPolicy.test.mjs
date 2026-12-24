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
 *  3. `asks` answered by `toolAnswer`'s last line ("Done."), or a close let through to run.
 *     → "asks sorted in a Lab test chat stay in it" fails.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { afterRead } from "../src/labSandbox/sandboxTools.js";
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

test("asks sorted in a Lab test chat stay in it, and its list shows them gone or left", async () => {
  const kept = new Map();
  const writes = [];
  const gate = { record: (write) => writes.push(write), call: async () => ({}), kvGet: async (obj, key) => kept.get(`${obj}/${key}`) ?? null, kvPut: async (obj, key, record) => void kept.set(`${obj}/${key}`, record) };
  const parsed = (answer) => JSON.parse(answer.content[0].text);
  assert.equal(await toolAnswer("asks", { op: "list" }, gate), null, "the list is read for real");
  assert.deepEqual(parsed(await toolAnswer("asks", { op: "close", asks: ["a"], reason: "Shipped" }, gate)).results, [{ ask: "a", outcome: "closed", told: true }]);
  assert.equal(parsed(await toolAnswer("asks", { op: "close", asks: ["a"], reason: "Shipped" }, gate)).results[0].outcome, "already");
  assert.equal(parsed(await toolAnswer("asks", { op: "leave", asks: ["b"], seen: 5, why: "Pick a room" }, gate)).results[0].outcome, "left");
  assert.equal(await toolAnswer("asks", { op: "rules" }, gate), null, "and so are the rules");
  assert.equal(parsed(await toolAnswer("asks", { op: "teach", name: "Status needs no answer", then: "close" }, gate)).saved, true);
  // Never null, which would run it for real.
  for (const args of [{ op: "close", asks: ["b"] }, { op: "close", asks: [], reason: "x" }, { op: "leave", asks: ["b"] }, { op: "new_op" }]) assert.equal((await toolAnswer("asks", args, gate)).isError, true);
  const real = { content: [{ type: "text", text: JSON.stringify({ you: [{ ask: "a" }, { ask: "b", looked: null }, { ask: "c" }], counts: { you: 3 }, at: 5 }) }] };
  const list = parsed(await afterRead("asks", { op: "list" }, real, gate));
  assert.deepEqual([list.you.map((each) => each.ask), list.counts.you, list.you[0].looked.why], [["b", "c"], 2, "Pick a room"]);
  assert.deepEqual(writes.map((write) => write.tool), ["asks", "asks", "asks", "asks"]);
  assert.equal(parsed(await toolAnswer("asks", { op: "reopen", asks: ["a"], reason: "Still open" }, gate)).results[0].outcome, "reopened");
  assert.ok(parsed(await afterRead("asks", { op: "list" }, real, gate)).you.some((each) => each.ask === "a"), "and one opened again is back in it");
});
