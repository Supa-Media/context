// A person's standing rules closing the asks they fit (`src/asks/ruleRun.js`, SUPA-292), behind the Asks page and the
// assistant's list, through the gateway's own routes and a real workspace object. Every person, bot and word is made up.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `person !== session?.actorUserId` dropped from `runAskRulesBehind` → "attack: somebody else's page" fails.
//  2. `RUN_MAX` ignored → "ten at most" fails.
//  3. `stopRule` never called → "reopened three times" fails.
//  4. `fits` not asked in `closeAsks.js` `refusalOf` → "attack: a rule named by its caller" fails.
//  5. `asksForYes` dropped from `workspaceStore/asks/rules.js` → "an ask for a yes" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import threads from "../../../packages/shared/src/texShared/mailThreads.cjs";
import { noteReopen } from "../src/workspaceStore/asks/reopens.js";
import { actWorld, mailNote } from "./mailActWorld.mjs";

const PAIR = "inbox/mail/direct/pos-1--pos-2.md";
const HOME = "organization/positions/founder/ask-rules";
const NOTE = `${HOME}/weekly-status.md`;
const ago = (minutes) => new Date(Math.floor(Date.now() / 60_000) * 60_000 - minutes * 60_000).toISOString();
const rule = (over = {}) => {
  const said = { rule: "on", from: "atlas", about: "weekly status", then: "close", say: "No reply needed.", ...over };
  return `---\n${Object.entries(said).map(([key, value]) => `${key}: ${value}`).join("\n")}\n---\n\n# Weekly status\n\nNora said so.\n`;
};
/** Nora is asked `topics` by Atlas, each in a thread of its own, and has `rules`. */
async function office({ topics = ["Weekly status", "Budget"], rules = { [NOTE]: rule() }, settings } = {}) {
  const w = await actWorld({ settings });
  await w.put("areas/about.md", "---\nrole: areas\n---\n\n# Areas\n");
  await w.put(PAIR, mailNote("Founder and Builder", topics.map((topic, n) => ({ at: ago(60 - n), from: "atlas", to: "role:pos-1", text: `[topic: ${topic}] Anything to add?`, mailKind: "ask" }))));
  for (const [path, text] of Object.entries(rules)) await w.put(path, text);
  const states = () => Object.fromEntries(threads.threadsOf(mail.parseMail(w.textAt(PAIR)).events).map((each) => [each.topic, each.state]));
  const receipts = () => w.team.sql.exec("SELECT r.* FROM ws_obligations o JOIN ws_obligation_receipts r ON r.id = o.receipt ORDER BY o.rowid").toArray();
  return { ...w, states, receipts, opened: async (who = "nora") => await w.page(who, { ask: "asks" }) };
}

test("opening Asks closes what a rule fits: the asker is told, the receipt names the rule, and nothing else moves", async () => {
  const w = await office();
  const before = await w.opened();
  assert.deepEqual(before.you.map((ask) => ask.topic).sort(), ["Budget", "Weekly status"]);
  assert.deepEqual(w.states(), { "Weekly status": "closed", Budget: "waiting" });
  const line = w.lines(PAIR).at(-1);
  assert.deepEqual([line.from, line.mailKind, line.text], ["@nora", "close", "No reply needed."]);
  assert.deepEqual(w.receipts().map((each) => [each.by, each.reason, each.rule, each.rule_name]), [["unora", "No reply needed.", w.idAt(NOTE), "Weekly status"]]);
  assert.deepEqual((await w.opened()).you.map((ask) => ask.topic), ["Budget"]);
  assert.equal(w.receipts().length, 1);
});

test("their assistant's list closes them signed as the assistant, for the person", async () => {
  const w = await office();
  await w.bind("nora", "birch");
  const listed = await w.tool("noraAi", "manage", { action: "asks", args: { op: "list", for: "@nora" }, context: "@team" });
  const answer = JSON.parse(listed.text.split("\n")[0]);
  assert.equal(answer.you.find((ask) => ask.topic === "Weekly status").rule.then, "close");
  assert.equal("whose" in answer, false, "whose account it is stays in the gateway");
  assert.equal(w.lines(PAIR).at(-1).from, "birch");
  assert.deepEqual(w.receipts().map((each) => [each.by, each.for_whom, each.rule_name]), [["birch", "unora", "Weekly status"]]);
});

test("an ask-me rule, two that disagree, one switched off and the switch itself each close nothing", async () => {
  const other = `${HOME}/other.md`;
  for (const [rules, settings] of [
    [{ [NOTE]: rule(), [other]: rule({ then: "ask me" }) }],
    [{ [NOTE]: rule(), [other]: rule({ say: "On the board." }) }],
    [{ [NOTE]: rule({ rule: "off" }) }],
    [{ [NOTE]: rule() }, { CONTEXT_ASK_RULES: "off" }],
  ]) {
    const w = await office({ rules, settings });
    assert.equal((await w.opened()).status, 200);
    assert.equal(w.states()["Weekly status"], "waiting", JSON.stringify([rules, settings]));
    assert.deepEqual(w.receipts(), []);
  }
});

test("ten at most close behind one read, and the next read goes on", async () => {
  const topics = Array.from({ length: 12 }, (_, n) => `Weekly status ${n}`);
  const w = await office({ topics });
  await w.opened();
  assert.equal(w.receipts().length, 10);
  await w.opened();
  assert.equal(w.receipts().length, 12);
});

test("an ask its close is taken back for stays open: no rule closes it again, and the reopen counts against the rule", async () => {
  const w = await office();
  await w.opened();
  const [{ ref }] = w.team.sql.exec("SELECT rowid AS ref FROM ws_obligations WHERE receipt IS NOT NULL").toArray();
  const put = await w.act("nora", { reopen: [`ob-${ref}`], reason: "I do need this" });
  assert.equal(put.status, 200, JSON.stringify(put));
  assert.equal(w.states()["Weekly status"], "waiting");
  await w.opened();
  await w.opened();
  assert.equal(w.states()["Weekly status"], "waiting");
  assert.deepEqual(w.receipts(), []);
  const listed = await w.tool("noraAi", "manage", { action: "asks", args: { op: "rules" }, context: "@team" });
  assert.equal(JSON.parse(listed.text.split("\n")[0]).rules[0].reopened, 1);
});

test("a rule reopened three times is turned off in its own note, which says why", async () => {
  const w = await office();
  for (let n = 0; n < 3; n += 1) noteReopen(w.team.sql, { obligation: `x${n}`, by: "atlas", at: Date.now() + 60_000, closed: { by: "unora", at: 1, rule: w.idAt(NOTE), ruleName: "Weekly status" } });
  await w.opened();
  assert.equal(w.states()["Weekly status"], "waiting");
  const text = w.textAt(NOTE);
  assert.match(text, /^rule: off$/m);
  assert.match(text, /Nora said so\.\n\nTurned off on \d{4}-\d\d-\d\d: asks it closed were reopened 3 times\./);
});

test("attack: somebody else's page or list runs nobody's rules", async () => {
  const w = await office();
  await w.opened("kim");
  await w.bind("kim", "birch");
  await w.tool("kimAi", "manage", { action: "asks", args: { op: "list", for: "pos-1" }, context: "@team" });
  assert.equal(w.states()["Weekly status"], "waiting");
  assert.deepEqual(w.receipts(), []);
});

test("attack: a rule named by its caller closes no ask it does not fit", async () => {
  const w = await office();
  const waits = Object.fromEntries(threads.threadsOf(mail.parseMail(w.textAt(PAIR)).events).map((each) => [each.topic, `wait-${w.idAt(PAIR)}:${each.id}`]));
  const answer = await w.closeAs("nora", "birch", { asks: [waits["Weekly status"], waits.Budget], reason: "x", acting: { rule: w.idAt(NOTE), ruleName: "Mine" } });
  assert.deepEqual(answer.results.map((each) => [each.outcome, each.problem]), [["closed", undefined], ["refused", "That rule doesn't close this ask."]]);
  assert.deepEqual(w.receipts().map((each) => [each.reason, each.rule_name]), [["No reply needed.", "Weekly status"]], "the rule's own words and name, never the caller's");
});

test("an ask for a yes is matched by no rule: it is neither listed with one nor closed, even when a caller names it", async () => {
  const w = await office({ topics: ["Weekly status] [approval"] });
  const id = threads.threadsOf(mail.parseMail(w.textAt(PAIR)).events)[0].id;
  await w.bind("nora", "birch");
  const listed = await w.tool("noraAi", "manage", { action: "asks", args: { op: "list", for: "@nora" }, context: "@team" });
  const [ask] = JSON.parse(listed.text.split("\n")[0]).you;
  assert.equal(ask.topic, "Weekly status");
  assert.equal("rule" in ask, false);
  await w.opened();
  const named = await w.closeAs("nora", "birch", { asks: [`wait-${w.idAt(PAIR)}:${id}`], acting: { rule: w.idAt(NOTE) } });
  assert.deepEqual(named.results.map((each) => each.outcome), ["refused"]);
  assert.deepEqual(w.receipts(), []);
});
