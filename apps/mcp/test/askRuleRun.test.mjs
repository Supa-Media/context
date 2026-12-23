// A person's standing rules closing the asks they fit (`src/asks/ruleRun.js`, SUPA-292), behind the Asks page and the
// assistant's list, through the gateway's own routes and a real workspace object. Every person, bot and word is made up.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `person !== session?.actorUserId` dropped from `runAskRulesBehind` → "attack: somebody else's page" fails.
//  2. `RUN_MAX` ignored → "ten at most" fails.
//  3. `stopRule` never called → "reopened three times" fails.
//  4. `fits` not asked in `closeAsks.js` `refusalOf` → "attack: a rule named by its caller" fails.
//  5. `isApproval` dropped from `asks/rules.js` `factsOf` → "a rule never closes an approval" fails at the list.
//  6. `ruleApproval` dropped from `closeAsks.js` → the same case fails on the reason it says.
//  7. `runAskRulesForPeople` never called by the check-in → "their assistant's own check-in" fails.
//  9. The rule dropped from `closedByHand` in `mailRows/closedAsks.js`, for a close or for one opened again → "what a rule
//     closed behind their own page" fails, each in its own line.
// 10. `fought` read from the asks a rule fits, not from the rules → the same case fails on the note.
//  8. The test-chat line dropped from `runAskRulesBehind` → "a Lab test chat" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import threads from "../../../packages/shared/src/texShared/mailThreads.cjs";
import { LAB_SANDBOX_KEY } from "../src/labSandbox/policy.js";
import { runAskRulesBehind } from "../src/asks/ruleRun.js";
import { commentPings } from "../src/workspaceStore/commentPings.js";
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
async function office({ topics = ["Weekly status", "Budget"], rules = { [NOTE]: rule() }, settings, approval = false } = {}) {
  const w = await actWorld({ settings });
  await w.put("areas/about.md", "---\nrole: areas\n---\n\n# Areas\n");
  await w.put(PAIR, mailNote("Founder and Builder", topics.map((topic, n) => ({ at: ago(60 - n), from: "atlas", to: "role:pos-1", text: `[topic: ${topic}] Anything to add?`, mailKind: "ask", approval }))));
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

test("what a rule closed behind their own page is in Closed for you, new to them, and three reopens from there stop the rule", async () => {
  const w = await office({ topics: ["Weekly status 0", "Weekly status 1", "Weekly status 2", "Budget"] });
  await w.page("nora", { seen: "closed", at: Date.now() - 60_000 });
  await w.opened();
  const closed = async () => (await w.page("nora", { ask: "closed" })).closed;
  const rows = await closed();
  assert.deepEqual(rows.map((row) => row.topic).sort(), ["Weekly status 0", "Weekly status 1", "Weekly status 2"]);
  for (const row of rows) assert.deepEqual([row.closed_by, row.reason, row.rule, row.reopened], ["@nora", "No reply needed.", { name: "Weekly status", path: NOTE }, null]);
  assert.equal((await w.opened()).counts.closed_new, 3);
  for (const row of rows) assert.equal((await w.act("nora", { reopen: [row.ask] })).status, 200);
  assert.deepEqual((await closed()).map((row) => row.reopened?.by), ["@nora", "@nora", "@nora"], "opened again by her, each stays with its rule");
  await w.opened();
  assert.match(w.textAt(NOTE), /^rule: off$/m);
  // One she closes by hand is her own, and not here.
  const budget = (await w.opened()).you.find((ask) => ask.topic === "Budget");
  await w.act("nora", { closeAsks: { asks: [budget.ask], reason: "Done" } });
  assert.equal(w.states().Budget, "closed");
  assert.equal((await closed()).some((row) => row.topic === "Budget"), false);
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

/** Nora's person card names `delegate` as her assistant, and she is known here by her handle. */
async function assists(w, delegate) {
  await w.put("areas/people/nora.md", `---\nkind: person\nholder: "@nora"\ndelegate: ${delegate}\n---\n\n# Nora\n`);
  commentPings(w.team.sql).learn("@nora", "unora");
}
const checkIn = async (w, who, bot) => await w.tool(who, "orient", { for: bot, check: true, context: "@team" });

test("their assistant's own check-in closes them too, signed as the assistant, and the next one no longer lists them", async () => {
  const w = await office();
  await assists(w, "birch");
  await w.bind("nora", "birch");
  const first = await checkIn(w, "noraAi", "birch");
  assert.match(first.text, /Asks on @nora, not on you \(2\)/);
  assert.doesNotMatch(first.text, /unora/, "whose account it is stays in the gateway");
  assert.deepEqual(w.states(), { "Weekly status": "closed", Budget: "waiting" });
  assert.equal(w.lines(PAIR).at(-1).from, "birch");
  assert.deepEqual(w.receipts().map((each) => [each.by, each.for_whom, each.rule_name]), [["birch", "unora", "Weekly status"]]);
  const next = await checkIn(w, "noraAi", "birch");
  assert.match(next.text, /Asks on @nora, not on you \(1\)/);
});

test("attack: a check-in on somebody else's account runs nobody's rules, though it lists the ask", async () => {
  const w = await office();
  await assists(w, "birch");
  await w.bind("kim", "birch");
  assert.match((await checkIn(w, "kimAi", "birch")).text, /Asks on @nora, not on you \(2\)/);
  assert.equal(w.states()["Weekly status"], "waiting");
  assert.deepEqual(w.receipts(), []);
});

test("a Lab test chat reads the list and no rule closes anything behind it", async () => {
  const w = await office();
  const ran = [];
  const asks = [{ ask: "ob-1", from: "atlas", topic: "Weekly status" }];
  const run = async (env, session = {}) =>
    await w.closeDirect("nora", {}, async (store, own) => {
      const before = ran.length;
      runAskRulesBehind({ ...store, env: { ...store.env, ...env }, defer: (work) => ran.push(work) }, { ...own, ...session }, { person: own.actorUserId, asks });
      await Promise.all(ran);
      return ran.length - before;
    });
  assert.equal(await run({ [LAB_SANDBOX_KEY]: { record() {} } }), 0);
  assert.equal(await run({}, { labSandbox: { record() {} } }), 0);
  assert.equal(await run({}), 1, "and the same read outside one does run");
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

test("attack: a rule never closes an approval, with no asks policy in place, whoever runs it", async () => {
  const w = await office({ topics: ["Weekly status"], approval: true });
  const [ask] = (await w.opened()).you;
  assert.equal(ask.approval, true);
  await w.bind("nora", "birch");
  const listed = await w.tool("noraAi", "manage", { action: "asks", args: { op: "list", for: "@nora" }, context: "@team" });
  const [said] = JSON.parse(listed.text.split("\n")[0]).you;
  assert.deepEqual([said.approval, "rule" in said], [true, false], "their assistant is told of no rule for it");
  const named = await w.closeAs("nora", "birch", { asks: [ask.ask], acting: { rule: w.idAt(NOTE) } });
  assert.deepEqual(named.results.map((each) => [each.outcome, each.problem]), [["refused", "This ask is an approval, so a standing rule can't close it. Leave it for the person it's on."]]);
  assert.equal(w.states()["Weekly status"], "waiting");
  assert.deepEqual(w.receipts(), []);
});

test("an empty list names the other shared workspaces to look in, and one with asks doesn't", async () => {
  const w = await office();
  const list = async (args) => JSON.parse((await w.tool("noraAi", "manage", { action: "asks", args: { op: "list" }, ...args })).text.split("\n")[0]);
  const own = await list({});
  assert.deepEqual([own.counts, own.elsewhere], [{ you: 0, directs: 0, team: 0 }, ["@team"]]);
  assert.equal("elsewhere" in (await list({ context: "@team" })), false);
});
