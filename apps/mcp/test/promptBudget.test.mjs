import test from "node:test";
import assert from "node:assert/strict";

import { EARLIER, estimateBodyTokens, fitHaikuBody, HAIKU_INPUT_BUDGET, LEFT_OUT, PREFIX_CAP, TRIM_STEP } from "../../../packages/shared/src/models/promptBudget.cjs";

// The prompt budget fits a Haiku body under HAIKU_INPUT_BUDGET. The three scenarios below are copied from
// packages/tex's replay case prompt-under-cliff, another repository's test of this same module, with the same assertions.

test("a system prompt over the cut keeps the newest earlier turns", () => {
  const messages = [
    { role: "user", content: "h".repeat(30_000) },
    ...Array.from({ length: 6 }, (_, i) => ({
      role: i % 2 === 0 ? "user" : "assistant",
      content: [{ type: "text", text: `earlier turn ${i + 1} ${"w".repeat(180)}` }],
    })),
    { role: "user", content: [{ type: "text", text: "what did we agree?" }] },
  ];
  const body = {
    model: "claude-haiku-5-5",
    system: [{ type: "text", text: "s".repeat(250_000) }],
    tools: [{ name: "small", description: "Small tool.", input_schema: { type: "object" } }],
    messages,
  };
  const original = JSON.parse(JSON.stringify(body));
  const fit = fitHaikuBody(body, { turnFrom: messages.length - 1 });

  assert.ok(fit.after <= HAIKU_INPUT_BUDGET);
  assert.equal(fit.body.messages.at(-1).content[0].text, "what did we agree?");
  for (let i = 1; i <= 6; i += 1) {
    const message = fit.body.messages[i];
    assert.notEqual(message.content[0].text, EARLIER);
    assert.deepEqual(message, original.messages[i]);
  }
  const history = fit.body.messages[0].content;
  assert.notEqual(history, EARLIER);
  assert.ok(history.endsWith(original.messages[0].content.slice(-1_000)));
  assert.ok(fit.body.system[0].text.length < 250_000);
});

test("the fitted messages keep their cache when a newer turn is appended", () => {
  const messages = [
    { role: "user", content: "h".repeat(30_000) },
    ...Array.from({ length: 6 }, (_, i) => ({
      role: i % 2 === 0 ? "user" : "assistant",
      content: [{ type: "text", text: `earlier turn ${i + 1} ${"w".repeat(180)}` }],
    })),
    { role: "user", content: [{ type: "text", text: "what did we agree?" }] },
  ];
  const body = {
    model: "claude-haiku-5-5",
    system: [{ type: "text", text: "s".repeat(250_000) }],
    tools: [{ name: "small", description: "Small tool.", input_schema: { type: "object" } }],
    messages,
  };
  const first = fitHaikuBody(body, { turnFrom: messages.length - 1 });
  const grown = {
    ...body,
    messages: [
      ...messages,
      { role: "assistant", content: [{ type: "text", text: "We agreed on one month." }] },
      { role: "user", content: [{ type: "text", text: "and the pet fee?" }] },
    ],
  };
  const second = fitHaikuBody(grown, { turnFrom: grown.messages.length - 1 });

  assert.ok(second.after <= HAIKU_INPUT_BUDGET);
  assert.equal(JSON.stringify(second.body.messages.slice(0, messages.length)), JSON.stringify(first.body.messages));
  assert.equal(JSON.stringify(second.body.system), JSON.stringify(first.body.system));
});

test("a small body under the budget comes back as the same object", () => {
  const body = {
    model: "claude-haiku-5-5",
    system: [{ type: "text", text: "You are Tex." }],
    tools: [],
    messages: [{ role: "user", content: [{ type: "text", text: "hello" }] }],
  };
  const fit = fitHaikuBody(body);
  assert.equal(fit.body, body);
  assert.equal(fit.shed, 0);
});

test("scenario: a lookup that fits on its own is the tool result, stubbed, and the ask is kept", async () => {
  const page = "The lease says the deposit is one month. ".repeat(12_000);
  const body = {
    model: "claude-haiku-5-5",
    system: [{ type: "text", text: "You are Tex." }],
    tools: [{ name: "fetch", description: "Read.", input_schema: { type: "object" } }],
    messages: [
      { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_old", content: page }] },
      { role: "user", content: [{ type: "text", text: "what is the deposit" }] },
    ],
  };
  assert.ok(estimateBodyTokens(body) > 100_000);
  const fit = fitHaikuBody(body);
  assert.ok(fit.after <= HAIKU_INPUT_BUDGET);
  assert.equal(fit.body.messages[0].content[0].content, LEFT_OUT);
  assert.equal(fit.body.messages[1].content[0].text, "what is the deposit");
});

test("scenario: the week's history yields before this round's own tool result, and the cut holds for the next text", () => {
  // The week's history yields before this round's own tool result. Stubbing that result first left the history
  // in place, the model called the tool again, and the next round was just as long.
  const history = "Monday. ".repeat(20_000);
  // 200,000 characters: a page that fits on its own at the measured 2.68 characters a token.
  const keptPage = "The lease says the deposit is one month. ".repeat(5_000);
  const round = {
    model: "claude-haiku-5-5",
    system: [{ type: "text", text: "You are Tex." }],
    tools: [{ name: "fetch", description: "Read.", input_schema: { type: "object" } }],
    messages: [
      { role: "user", content: [{ type: "text", text: history }] },
      { role: "assistant", content: [{ type: "tool_use", id: "toolu_now", name: "fetch", input: { id: "lease" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_now", content: keptPage }] },
    ],
  };
  assert.ok(estimateBodyTokens(round) > 100_000);
  const kept = fitHaikuBody(round);
  assert.ok(kept.after <= HAIKU_INPUT_BUDGET);
  assert.equal(kept.body.messages[0].content[0].text, EARLIER);
  assert.equal(kept.body.messages[2].content[0].content, keptPage);

  // The next text in the chat finds the same cut, so the cache reads the whole round it just wrote.
  const next = { ...round, messages: [...round.messages, { role: "assistant", content: [{ type: "text", text: "One month." }] }, { role: "user", content: [{ type: "text", text: "and the pet fee?" }] }] };
  const again = fitHaikuBody(next);
  assert.ok(again.after <= HAIKU_INPUT_BUDGET);
  assert.equal(JSON.stringify(again.body.messages.slice(0, 3)), JSON.stringify(kept.body.messages));
  assert.ok(kept.after <= HAIKU_INPUT_BUDGET - TRIM_STEP + (kept.before - HAIKU_INPUT_BUDGET) % TRIM_STEP, "cut a step under the budget");
});

test("scenario: a tool round that took the body into the next step keeps the person's ask and this round's answers", () => {
  // 2026-11-26, Lab test chats: a tool round that took the body into the next step cut the person's ask (its
  // preamble and their words) and this round's answers as older history, before a clip of the system prompt
  // that was the real overflow; the front door answered "I only see placeholders". The turn is never older history.
  const ask = "never mind that. what's on my calendar tomorrow, and what did I last write about Togather?";
  const sent = {
    model: "claude-haiku-5-5",
    system: [{ type: "text", text: "s".repeat(215_706) }, { type: "text", text: "c".repeat(30_313) }],
    tools: [{ name: "fetch", description: "d".repeat(96_614), input_schema: { type: "object" } }],
    messages: [
      { role: "user", content: [{ type: "text", text: "Thu 9:06 AM: yeah that was me" }] },
      { role: "assistant", content: [{ type: "text", text: "got it" }] },
      { role: "user", content: [{ type: "text", text: "p".repeat(37_890) }, { type: "text", text: ask }] },
      { role: "assistant", content: [{ type: "tool_use", id: "toolu_cal", name: "read_calendar", input: {} }, { type: "tool_use", id: "toolu_find", name: "search_notes", input: {} }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_cal", content: "c".repeat(3_834) }, { type: "tool_result", tool_use_id: "toolu_find", content: "t".repeat(3_800) }] },
    ],
  };
  const turn = fitHaikuBody(sent, { turnFrom: 2 }); // the ask, just past the cached history (`aiGateway.js`)
  assert.ok(turn.after <= HAIKU_INPUT_BUDGET);
  assert.equal(turn.body.messages[2].content[0].text.length, 37_890, "the preamble is sent whole");
  assert.equal(turn.body.messages[2].content[1].text, ask, "the person's words are sent");
  for (const block of turn.body.messages[4].content) assert.notEqual(block.content, LEFT_OUT, "this round's answers are sent");
});

test("a turn whose tool rounds cross step after step clips its system prompt and tools once, so each round reads their cache", () => {
  // Production 2026-11-27 (app 1:1 turns 447ed548, ecb7d8b9): every round on one model and payer, yet each time a tool
  // round took the body into a new step the stable block was clipped again, its bytes changed and the round read 0
  // from the cache and wrote 84,000 to 92,000 tokens again (6.4 s for one round). Who Tex is and its rules come first
  // in the setup, then module after module.
  //
  // Sabotage record (2026-11-30): without the cap (main's per-step clip of the system prompt and tools) this fails
  // "stable: N different clips across one turn"; the cap keeping each text's end fails "the setup's start is kept".
  const persona = "You are Tex. Rules: never guess anyone's pronouns.\n";
  const stable = persona + `${"s".repeat(99)}\n`.repeat(2_157);
  const context = "c".repeat(30_313);
  const description = "d".repeat(96_614);
  const ask = "send this folder to the pablo bot";
  const history = [
    { role: "user", content: [{ type: "text", text: `Thu 9:06 AM: ${"h".repeat(20_000)}` }] },
    { role: "assistant", content: [{ type: "text", text: "got it" }] },
  ];
  const messages = [...history, { role: "user", content: [{ type: "text", text: "p".repeat(37_890) }, { type: "text", text: ask }] }];
  const versions = { stable: new Set(), context: new Set(), tools: new Set() };
  const steps = new Set();
  for (let round = 1; round <= 8; round += 1) {
    const sent = { model: "claude-haiku-5-5", system: [{ type: "text", text: stable }, { type: "text", text: context }], tools: [{ name: "fetch", description, input_schema: { type: "object" } }], messages: JSON.parse(JSON.stringify(messages)) };
    const fit = fitHaikuBody(sent, { turnFrom: history.length, capPrefix: true });
    assert.ok(fit.after <= HAIKU_INPUT_BUDGET, `round ${round}: still ${fit.after}`);
    assert.equal(fit.body.messages[history.length].content[1].text, ask, `round ${round}: the person's words are sent`);
    assert.ok(estimateBodyTokens({ system: fit.body.system, tools: fit.body.tools, messages: [] }) <= PREFIX_CAP, `round ${round}: the prefix is under its cap`);
    steps.add(Math.ceil((fit.before - HAIKU_INPUT_BUDGET) / TRIM_STEP));
    if (fit.body.system[0].text !== stable) versions.stable.add(fit.body.system[0].text);
    assert.ok(fit.body.system[0].text.startsWith(persona), `round ${round}: the setup's start is kept`);
    assert.ok(stable.startsWith(fit.body.system[0].text), `round ${round}: the stable block is cut from its end`);
    if (fit.body.system[1].text !== context) versions.context.add(fit.body.system[1].text);
    if (fit.body.tools[0].description !== description) versions.tools.add(fit.body.tools[0].description);
    // The next round: one lookup of about half a step.
    messages.push(
      { role: "assistant", content: [{ type: "tool_use", id: `toolu_${round}`, name: "fetch", input: { id: `n${round}` } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: `toolu_${round}`, content: "r".repeat(22_000) }] },
    );
  }
  assert.ok(steps.size >= 3, `the fixture crosses steps: ${[...steps]}`);
  for (const [part, seen] of Object.entries(versions)) assert.ok(seen.size <= 1, `${part}: ${seen.size} different clips across one turn, each a full cache rewrite`);
});

test("without capPrefix the trim is as before, so Context's own client is unchanged until it opts in", () => {
  const persona = "You are Tex. Rules: never guess anyone's pronouns.\n";
  const stable = persona + `${"s".repeat(99)}\n`.repeat(2_157);
  const sent = {
    model: "claude-haiku-5-5",
    system: [{ type: "text", text: stable }, { type: "text", text: "c".repeat(30_313) }],
    tools: [{ name: "fetch", description: "d".repeat(96_614), input_schema: { type: "object" } }],
    messages: [{ role: "user", content: [{ type: "text", text: "p".repeat(37_890) }, { type: "text", text: "hi" }] }],
  };
  const plain = fitHaikuBody(JSON.parse(JSON.stringify(sent)));
  const capped = fitHaikuBody(JSON.parse(JSON.stringify(sent)), { capPrefix: true });
  assert.ok(plain.after <= HAIKU_INPUT_BUDGET);
  assert.ok(!plain.body.system[0].text.startsWith(persona), "the default keeps each text's end, as on main");
  assert.ok(capped.body.system[0].text.startsWith(persona), "opted in, the cap keeps the setup's start");
});

/**
 * A Tex 1:1 text in a heavy chat (production, Dec 7-9 2026, round-1 cache misses): the system prompt and tools are at
 * `PREFIX_CAP`, the week's history is one long message, and the chat's stretch follows it as short messages. The week's
 * history is the message across the reserve's edge, so it keeps its newest part (step c), and each new text took the
 * reserve's share it had kept: the clip moved by about one text a text, so the history's first message, and the cache
 * after it, was written again on 25 of 34 texts within the hour in the two chats that hit it.
 */
function heavyChatText(texts) {
  const lines = (tokens, tag) => Array.from({ length: Math.ceil((tokens * 2.68) / 80) }, (_, i) => `${tag} ${i} `.padEnd(79, "x")).join("\n");
  const history = [{ role: "user", content: [{ type: "text", text: lines(25_000, "week") }] }];
  for (let k = 0; k < texts; k += 1) {
    history.push({ role: "user", content: [{ type: "text", text: lines(300, `ask${k}`) }] });
    history.push({ role: "assistant", content: [{ type: "text", text: lines(900, `answer${k}`) }] });
  }
  const ask = { role: "user", content: [{ type: "text", text: lines(2_500 + (texts % 3) * 400, `now${texts}`) }] };
  return {
    body: { model: "claude-haiku-5-5", system: [{ type: "text", text: lines(40_000, "stable") }, { type: "text", text: lines(18_000, "context") }], tools: [{ name: "fetch", description: lines(16_000, "tools"), input_schema: { type: "object" } }], messages: [...history, ask] },
    turnFrom: history.length,
  };
}

const firstHistory = (texts, options) => {
  const { body, turnFrom } = heavyChatText(texts);
  const fit = fitHaikuBody(body, { turnFrom, capPrefix: true, ...options });
  assert.ok(fit.after <= HAIKU_INPUT_BUDGET);
  return fit.body.messages[0].content[0].text;
};

test("a heavy chat's week history keeps the same cut from text to text with stepClip, so its cache is read", () => {
  const firsts = [8, 9, 10, 11, 12, 13].map((texts) => firstHistory(texts, { stepClip: true }));
  assert.ok(firsts.every((text) => text.startsWith(`${EARLIER}\n`)), "the week's history is clipped, not stubbed");
  // Each kept part starts on a whole line.
  for (const text of firsts) assert.match(text.slice(EARLIER.length + 1), /^week \d+ /);
  const moved = firsts.slice(1).filter((text, i) => text !== firsts[i]).length;
  assert.equal(moved, 0, `the clip moved on ${moved} of 5 texts`);
});

test("without stepClip the week history's clip moves with the stretch, as before (Context's own client unchanged)", () => {
  const firsts = [8, 9, 10].map((texts) => firstHistory(texts, {}));
  assert.notEqual(firsts[0], firsts[1]);
  assert.notEqual(firsts[1], firsts[2]);
});
