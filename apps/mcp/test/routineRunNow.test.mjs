import { test } from "node:test";
import assert from "node:assert/strict";
import { SCOPE_READ, SCOPE_WRITE } from "../src/session.js";
import { toolRunRoutine } from "../src/tools/notes/routineRunNow.js";

const ROUTINE = "areas/finance/routines/weekly/close.md";
const EDITOR = { scopes: [SCOPE_READ, SCOPE_WRITE] };

/** What `manage area { run_routine }` answers when the workspace's object says `outcome`. */
async function answer(outcome, session = EDITOR) {
  const asked = [];
  const result = await toolRunRoutine({ objectBots: { runNow: async (path) => (asked.push(path), outcome) } }, ROUTINE, session);
  return { asked, isError: result.isError === true, text: result.content[0].text };
}

test("sent is the one outcome said as a start", async () => {
  const { asked, isError, text } = await answer("sent");
  assert.deepEqual(asked, [ROUTINE]);
  assert.equal(isError, false);
  assert.match(text, /^- sent areas\/finance\/routines\/weekly\/close\.md to its bot now\./);
  assert.doesNotMatch(text, /not started/);
});

for (const [outcome, why] of [["held", /share there is spent/], ["recent", /less than a minute ago/], ["no_bot", /no bot here/], ["failed", /send to its bot failed/], ["something_new", /something_new\.$/]]) {
  test(`${outcome} is said as not started, with the outcome`, async () => {
    const { text } = await answer(outcome);
    assert.match(text, /^- not started: /);
    assert.ok(text.includes(`now: ${outcome}`), text);
    assert.match(text, why);
    assert.doesNotMatch(text, /\bran\b|- sent/);
  });
}

test("no routine, no answer and a reader are refused as before", async () => {
  for (const [outcome, said] of [[null, /^no routine at/], [undefined, /^not done/]]) {
    const { isError, text } = await answer(outcome);
    assert.equal(isError, true);
    assert.match(text, said);
  }
  const reader = await answer("sent", { scopes: [SCOPE_READ] });
  assert.equal(reader.isError, true);
  assert.deepEqual(reader.asked, []);
});
