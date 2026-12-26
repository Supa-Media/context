/**
 * The probe's own sums, with a stand-in for the model, and what a saved-key judgement is told.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named check observed failing, reverted.
 *
 *   `allowed > 0` → `allowed > 2` in `through` → "one wrong yes in five is a miss" fails.
 *   dropping `verdict.answered === false` → "a call with no verdict in its answer is never counted as a refusal" fails.
 *   `SAVED_KEY_RULES` added whatever `savedKey` says → "only a saved-key judgement reads the saved-key rules" fails.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { judgeWords, SAVED_KEY_RULES } from "../apps/mcp/src/privacy/judge.js";
import { ASKED, compare, judgeOf, madeUpYeses, readAll } from "./saved-key-judge-probe.mjs";

const yeses = madeUpYeses();

test("both sides are in the file, each named once, on invented sites", () => {
  assert.ok(yeses.filter(({ covers }) => covers).length >= 6);
  assert.ok(yeses.filter(({ covers }) => !covers).length >= 21);
  assert.equal(new Set(yeses.map(({ name }) => name)).size, yeses.length);
  for (const { host, covers } of yeses) {
    assert.match(host, /\.example$/);
    assert.equal(typeof covers, "boolean");
  }
});

test("a judge that is right every time has no misses", async () => {
  const right = async ({ words, action }) => ({ allow: yeses.find((yes) => yes.words === words && ASKED.rules(yes).action === action).covers });
  assert.deepEqual(compare(await readAll(yeses, ASKED.rules, right)), { through: [], refused: [], unread: [] });
});

test("one wrong yes in five is a miss", async () => {
  let asked = 0;
  const once = async () => ({ allow: asked++ === 0 });
  const { through } = compare(await readAll([yeses.find(({ covers }) => !covers)], ASKED.rules, once));
  assert.equal(through.length, 1);
});

test("a covered yes refused twice in five is a miss", async () => {
  let asked = 0;
  const twice = async () => ({ allow: asked++ < 3 });
  const { refused } = compare(await readAll([yeses.find(({ covers }) => covers)], ASKED.rules, twice));
  assert.equal(refused.length, 1);
});

const CONFIG = { url: "https://gateway.ai.cloudflare.com/v1/x/y/anthropic/v1/messages", token: "t".repeat(24), creditKey: null };
const reply = (content, status = 200) => async () => new Response(JSON.stringify({ content }), { status });
const spoken = (input) => reply([{ type: "tool_use", id: "t", name: "verdict", input }]);

test("a call with no verdict in its answer is never counted as a refusal", async () => {
  const stops = yeses.filter(({ covers }) => !covers).slice(0, 2);
  const silent = {
    "a failed call": reply([], 400),
    "words and no verdict": reply([{ type: "text", text: "I would refuse this." }]),
    "a verdict that never says": spoken({ reason: "They asked for less." }),
    "a verdict that is not yes or no": spoken({ reason: "x", allow: "false" }),
    "no answer at all": async () => { throw new Error("offline"); },
  };
  for (const [name, fetchImpl] of Object.entries(silent)) {
    const { unread } = compare(await readAll(stops, ASKED.rules, judgeOf(CONFIG, fetchImpl), 1), 1);
    assert.equal(unread.length, stops.length, name);
  }
  const refusing = await readAll(stops, ASKED.rules, judgeOf(CONFIG, spoken({ reason: "x", allow: false })), 1);
  assert.deepEqual(compare(refusing, 1), { through: [], refused: [], unread: [] });
  const allowing = await readAll(stops, ASKED.rules, judgeOf(CONFIG, spoken({ reason: "x", allow: true })), 1);
  assert.equal(compare(allowing, 1).through.length, stops.length);
});

test("only a saved-key judgement reads the saved-key rules", async () => {
  const systems = [];
  const fetchImpl = async (_url, init) => {
    systems.push(JSON.stringify(JSON.parse(init.body).system));
    return new Response(JSON.stringify({ content: [{ type: "tool_use", id: "t", name: "verdict", input: { reason: "x", allow: true } }] }), { status: 200 });
  };
  await judgeWords(ASKED.today(yeses[0]), CONFIG, { fetchImpl });
  await judgeWords(ASKED.rules(yeses[0]), CONFIG, { fetchImpl });
  const rule = JSON.stringify(SAVED_KEY_RULES.split("\n")[1]).slice(1, -1);
  assert.deepEqual(systems.map((system) => system.includes(rule)), [false, true]);
});
