// Asks nobody answers closing by themselves (`src/workspaceStore/asks/unanswered.js`, SUPA-307), through the gateway's
// own routes and a real workspace object. Every person, bot and word is made up.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `keepsOpen` not asked → "never by age" fails.
//  2. the reopens not asked → "opened again" fails.
//  3. `peopleNamed` given the bots' positions too → "between two bots" fails.
//  4. `on` ignored in `rulesFor`, or in `unansweredFrom` → "preview" fails.
//  5. the unseen rules not asked in `byAge` → "keeps an ask of theirs" fails.
//  6. `judge.sees` dropped from `unansweredAsks` → "attack: an ask in a note" fails.
//  7. `wakeAsker` not read in `closeAsks.js` → "a managed bot" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import threads from "../../../packages/shared/src/texShared/mailThreads.cjs";
import { askPolicyOf } from "../src/asks/askPolicy.js";
import { keepsOpen } from "../src/asks/keepOpen.js";
import { actWorld, mailNote } from "./mailActWorld.mjs";

const PAIR = "inbox/mail/direct/pos-1--pos-2.md";
const BOTS = "inbox/mail/direct/pos-2--pos-3.md";
const HUSH = "inbox/mail/direct/bot-atlas--bot-hush.md";
const POLICY = "organization/policies/company/asks.md";
const DAY = 24 * 60;
const ago = (minutes) => new Date(Math.floor(Date.now() / 60_000) * 60_000 - minutes * 60_000).toISOString();
const policy = (more = "closes_unanswered_after_days: 3") => `---\npolicy: asks\nenforced: true\n${more}\n---\n\n# Who can close an ask\n`;
const NAME = "No reply for 3 days";
const SAY = "No reply for 3 days. Reopen it if you still need an answer.";
const ask = (topic, { days = 4, text = "Which one?", from = "atlas", to = "role:pos-1", ...more } = {}) => ({ at: ago(days * DAY + topic.length), from, to, text: `[topic: ${topic}] ${text}`, mailKind: "ask", ...more });

async function office(asks, { setting = policy(), notes = {} } = {}) {
  const w = await actWorld();
  await w.put("areas/about.md", "---\nrole: areas\n---\n\n# Areas\n");
  if (setting !== null) await w.put(POLICY, setting);
  if (asks.length > 0) await w.put(PAIR, mailNote("Founder and Builder", asks));
  for (const [path, words] of Object.entries(notes)) await w.put(path, words);
  const woken = [];
  const wake = w.team.botMail.wake;
  w.team.botMail.wake = (bot, message) => (woken.push({ bot, from: message.from }), wake(bot, message));
  const states = (path = PAIR) => Object.fromEntries(threads.threadsOf(mail.parseMail(w.textAt(path)).events).map((each) => [each.topic, each.state]));
  const receipts = () => w.team.sql.exec("SELECT r.* FROM ws_obligations o JOIN ws_obligation_receipts r ON r.id = o.receipt ORDER BY o.rowid").toArray();
  const opened = async (who = "nora") => await w.page(who, { ask: "asks" });
  const closed = async (who = "nora") => (await w.page(who, { ask: "closed" })).closed;
  const rules = async (who = "noraAi") => JSON.parse((await w.tool(who, "manage", { action: "asks", args: { op: "rules" }, context: "@team" })).text.split("\n")[0]);
  const checkIn = async (who, bot, more = {}) => await w.tool(who, "orient", { for: bot, check: true, context: "@team", ...more });
  return { ...w, woken, states, receipts, opened, closed, rules, checkIn };
}

test("an ask nobody answered for three days closes behind their page: the asker is told why, and it is in Closed for you", async () => {
  const w = await office([ask("Stall colours"), ask("Tent", { days: 2 })]);
  await w.opened();
  assert.deepEqual(w.states(), { "Stall colours": "closed", Tent: "waiting" });
  assert.equal(w.lines(PAIR).at(-1).text, SAY);
  assert.deepEqual(w.woken, [{ bot: "atlas", from: "@nora" }]);
  assert.deepEqual(w.receipts().map((each) => [each.reason, each.rule_name]), [[SAY, NAME]]);
  const [row] = await w.closed();
  assert.deepEqual([row.topic, row.reason, row.rule], ["Stall colours", SAY, { name: NAME, path: POLICY, company: true }]);
});

test("a new message starts the days again", async () => {
  const w = await office([ask("Stall colours"), { at: ago(DAY), from: "atlas", to: "role:pos-1", text: "Any thoughts?", replyTo: ask("Stall colours").at }]);
  await w.opened();
  assert.equal(w.states()["Stall colours"], "waiting");
});

test("never by age: an approval, money, safety, access, held or failed work, whether marked or only said", async () => {
  const kept = [
    ask("Marked", { approval: true }),
    ask("Go", { text: "Do I have your go-ahead?" }),
    ask("Flyer", { text: "Is it ok to print?" }),
    ask("Poster", { text: "Ready for your review." }),
    ask("Booth", { text: "It is $40, ok?" }),
    ask("Tables", { text: "Can I buy two more?" }),
    ask("Ladder", { text: "Is it unsafe?" }),
    ask("Shared drive", { text: "Can you give me access?" }),
    ask("Printer", { text: "The test failed, what now?" }),
  ];
  const w = await office([...kept, ask("Stall colours")]);
  await w.opened();
  assert.equal((await w.rules()).unanswered.count, 0, "and none is listed as about to");
  const { "Stall colours": plain, ...others } = w.states();
  assert.equal(plain, "closed");
  assert.deepEqual(new Set(Object.values(others)), new Set(["waiting"]), JSON.stringify(others));
  assert.equal(keepsOpen("Which day works for the picnic?"), false);
});

test("what keeps an ask open is said in everyday words too, and a plain pick still closes", () => {
  const kept = `Good to go?|Ready to ship. Yes or no?|Please confirm I should send the letter.|Do you want me to publish the page?|Is it fine if I delete the old list?|Please sign the lease.|Send Rowan 40 bucks for the paint.|The deposit is due Friday.|Should Rowan wire the 400?|Our card was declined.|The rent is due.|Someone got hurt on the ladder.|There is a gas smell in the shed.|Fern said they want to hurt themselves.|We were hacked.|Can you add me to the shared drive?|I need the login for the shop.|Send me the 2FA code.|I am locked out.|The deploy is broken, what now?|The import errored out.|The site is down.|I am blocked until you pick.|Is that okay?|I can't open it.|I can’t open it.`.split("|");
  assert.deepEqual(kept.filter((text) => !keepsOpen(text)), []);
  const closes = ["Which day works for the picnic?", "What colour should the banner be?", "Who is bringing the tables?", "Which of the two logos do you prefer?", "Any thoughts on the draft agenda?", "How many chairs were there last year?"];
  assert.deepEqual(closes.filter(keepsOpen), []);
});

test("opened again it never closes by age, whoever opened it", async () => {
  const w = await office([ask("Stall colours")]);
  await w.opened();
  const [row] = await w.closed();
  assert.equal((await w.act("nora", { reopen: [row.ask] })).status, 200);
  // As if the reopen itself were days ago.
  w.team.sql.exec("UPDATE ws_mail_threads SET last_at = last_at - ?, since = since - ?", 5 * 86_400_000, 5 * 86_400_000);
  assert.equal((await w.rules()).unanswered.count, 0);
  await w.opened();
  assert.equal(w.receipts().length, 0);
});

test("an ask between two bots is left alone", async () => {
  const w = await office([], { notes: { [BOTS]: mailNote("Builder and Reviewer", [ask("Paint", { to: "role:pos-3" })]) } });
  await w.bind("kim", "atlas");
  await w.checkIn("kimAi", "atlas");
  await w.opened();
  assert.equal(w.states(BOTS).Paint, "waiting");
  assert.equal((await w.rules()).unanswered.count, 0);
});

test("the bot that asked closes its own on its check-in and is told there, though the person never opens the app", async () => {
  const w = await office([ask("Stall colours")]);
  await w.bind("kim", "atlas");
  const { text } = await w.checkIn("kimAi", "atlas");
  assert.match(text, /Asks of yours closing now: nobody replied for 3 days \(1\):\n- \S+ "Stall colours": inbox\/mail\/direct\/pos-1--pos-2\.md/);
  assert.doesNotMatch(text, /unora/);
  assert.equal(w.states()["Stall colours"], "closed");
  assert.deepEqual(w.receipts().map((each) => [each.by, each.for_whom, each.rule_name]), [["atlas", "unora", NAME]]);
  assert.deepEqual(w.woken, [], "it was told in the answer");
  assert.equal((await w.closed())[0].rule.company, true, "and Nora finds it in Closed for you");
  assert.doesNotMatch((await w.checkIn("kimAi", "atlas")).text, /closing now/);
});

test("a managed bot, whose work list has no such lines, is woken for it instead", async () => {
  const w = await office([ask("Stall colours")]);
  await w.bind("kim", "atlas");
  await w.checkIn("kimAi", "atlas", { work: true });
  assert.equal(w.states()["Stall colours"], "closed");
  assert.deepEqual(w.woken, [{ bot: "atlas", from: "context" }]);
});

test("a rule of the person's that keeps an ask of theirs keeps it, even from a bot that can't open the rule", async () => {
  const rule = "---\nrule: on\nfrom: atlas\nabout: stall colours\nthen: ask me\n---\n\n# Mine to pick\n";
  for (const path of ["mine.md", "hush.md"].map((name) => `organization/positions/founder/ask-rules/${name}`)) {
    const w = await office([ask("Stall colours")], { notes: { [path]: rule } });
    await w.bind("kim", "atlas");
    await w.checkIn("kimAi", "atlas");
    assert.equal(w.states()["Stall colours"], "waiting", path);
    await w.opened();
    assert.equal(w.states()["Stall colours"], "waiting", path);
  }
});

test("preview lists what would close and closes nothing; off, unset or misspelled does neither", async () => {
  const w = await office([ask("Stall colours"), ask("Tent", { days: 1 })], { setting: policy("closes_unanswered_after_days: 3\ncloses_unanswered: preview") });
  await w.bind("kim", "atlas");
  // A rule of Nora's that says nothing of it, so her asks are run past her rules.
  await w.put("organization/positions/founder/ask-rules/other.md", "---\nrule: on\nfrom: atlas\nabout: parking\nthen: close\nreason: Settled.\n---\n\n# Parking\n");
  await w.opened();
  assert.doesNotMatch((await w.checkIn("kimAi", "atlas")).text, /closing now/);
  assert.equal(w.states()["Stall colours"], "waiting");
  const { unanswered } = await w.rules();
  assert.deepEqual([unanswered.after_days, unanswered.on, unanswered.count], [3, false, 1]);
  assert.deepEqual(unanswered.asks.map((each) => [each.from, each.waiting_on, each.topic]), [["atlas", "pos-1", "Stall colours"]]);
  assert.doesNotMatch(JSON.stringify(unanswered), /unora/);
  for (const setting of [null, policy("reason_required: true"), policy("closes_unanswered_after_days: 3\ncloses_unanswered: off"), policy("closes_unanswered_after_days: soon"), policy("closes_unanswered_after_days: 3\ncloses_unanswered: perview")]) {
    const none = await office([ask("Stall colours")], { setting });
    await none.opened();
    assert.equal(none.states()["Stall colours"], "waiting", String(setting));
    assert.equal("unanswered" in (await none.rules()), false, String(setting));
  }
  for (const days of [0, 366, 1.5, true, "", -3]) assert.equal(askPolicyOf({ policy: "asks", closes_unanswered_after_days: days }).unanswered, null, String(days));
});

test("attack: an ask in a note the reader may not open is not listed, and a reader who may not write closes nothing", async () => {
  const w = await office([], { notes: { [HUSH]: mailNote("Hush", [ask("Hush")]) } });
  assert.equal((await w.rules("kimAi")).unanswered.count, 0);
  const lee = await office([ask("Stall colours")]);
  await lee.opened("lee");
  await lee.opened("kim");
  assert.equal(lee.states()["Stall colours"], "waiting");
});
