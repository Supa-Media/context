// A standing rule for asks as a plain note, and which rule settles an ask (`src/asks/`, SUPA-292). Made-up names only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readRule, shapeOf, usable, writeRule } from "../src/asks/ruleNote.js";
import { fits, FOUGHT, settle } from "../src/asks/ruleMatch.js";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 20);
const PATH = "organization/positions/lead/ask-rules/status-updates.md";
const note = (lines, body = "# Status updates need no answer\n\nSaid by the person.\n") => `---\n${lines.join("\n")}\n---\n${body}`;
const GOOD = ["rule: on", "from: Fern, Moss", "about: weekly status, status report", "then: close", 'say: "No reply needed."'];
const read = (lines, body) => readRule(note(lines, body), PATH);
const swap = (from, to) => GOOD.map((line) => (line === from ? to : line));

let n = 0;
const rule = (over = {}) => ({ ...read(GOOD), note: `n-${(n += 1)}`, path: PATH, position: "pos-1", reopened: 0, ...over });
const ask = (over = {}) => ({ source: "mail", names: ["fern", "Fern", "pos-4"], topic: "Weekly status, Dec 18", words: "All green.", position: "pos-1", since: NOW - DAY, lastAt: NOW - DAY, overdue: false, reopened: false, fixed: false, ...over });

test("a rule note reads as it says, whatever Context wrote in it beside the settings", () => {
  const found = read([...GOOD, "source: mail", "quiet_days: 3", "overdue: yes", "unless: blocked", 'position: "pos-1"', 'written_by: "u for pos-1"', "created: 2026-12-20"]);
  assert.deepEqual(found, { name: "Status updates need no answer", on: true, from: ["Fern", "Moss"], about: ["weekly status", "status report"], source: "mail", quiet: 3, overdue: true, unless: ["blocked"], then: "close", say: "No reply needed.", problems: [] });
  assert.ok(usable(found));
  // The app may write a list as YAML does.
  assert.equal(shapeOf(read(["rule: on", "from:", "  - Moss", "  - Fern", "about: [status report, weekly status]", "then: close", "say: No reply needed."])), shapeOf(read(GOOD)));
});

test("a line that can't be read turns the rule off and is named; it never widens the match", () => {
  const cases = [
    [swap("from: Fern, Moss", "form: Fern, Moss"), /"form" is not a setting/],
    [swap("about: weekly status, status report", "abuot: weekly status"), /"abuot" is not a setting/],
    [GOOD.filter((line) => !line.startsWith("from")), /from is missing/],
    [GOOD.filter((line) => !line.startsWith("say")), /say is missing/],
    [swap("then: close", "then: approve"), /then is/],
    [swap("rule: on", "rule: maybe"), /rule is/],
    [[...GOOD, "quiet_days: soon"], /quiet_days/],
    [[...GOOD, "quiet_days: 0"], /quiet_days/],
    [[...GOOD, "about: other"], /about is there twice/],
    [[...GOOD, "source: letters"], /source is/],
    [[...GOOD, "nonsense here"], /can't be read/],
    [swap('say: "No reply needed."', `say: ${"x".repeat(201)}`), /say is one line/],
  ];
  for (const [lines, says] of cases) {
    const found = read(lines);
    assert.match(found.problems.join("; "), says);
    assert.equal(usable(found), false);
    assert.equal(fits({ ...rule(), ...found }, ask(), NOW), false);
  }
  assert.equal(usable(readRule("# Just words\n", PATH)), false);
});

test("a rule that would match nearly everything is refused, unless all it does is keep asks for the person", () => {
  const wide = ["rule: on", "from: anyone", "then: close", "say: Done."];
  assert.match(read(wide).problems.join(), /match every ask/);
  for (const about of ["the", "re", "please update", "a"]) assert.match(read([...wide, `about: ${about}`]).problems.join(), /nearly any ask/, about);
  assert.match(read(swap("from: Fern, Moss", "from: anyone, Fern")).problems.join(), /either anyone or a list/);
  assert.deepEqual(read([...wide, "about: weekly status"]).problems, []);
  assert.deepEqual(read(["rule: on", "from: anyone", "then: ask me"]).problems, []);
});

test("an ask matches by who asks, whole words of its subject, its source and its state", () => {
  const yes = (r, a) => assert.equal(fits(rule(r), ask(a), NOW), true, JSON.stringify([r, a]));
  const no = (r, a) => assert.equal(fits(rule(r), ask(a), NOW), false, JSON.stringify([r, a]));
  yes({}, {});
  yes({}, { topic: "WEEKLY   status: done" });
  no({}, { topic: "Biweekly statuses" });
  no({}, { topic: null });
  no({}, { names: ["fernanda"] });
  no({}, { names: [] });
  yes({ from: ["pos-4"] }, {});
  yes({ from: null }, { names: [] });
  no({ source: "comment" }, {});
  no({ overdue: true }, {});
  yes({ overdue: true }, { overdue: true });
  no({ quiet: 3 }, {});
  no({ quiet: 3 }, { since: NOW - 9 * DAY });
  yes({ quiet: 3 }, { since: NOW - 9 * DAY, lastAt: NOW - 3 * DAY });
  // Another position's ask, one put back, one no rule may settle, and a rule switched off.
  no({}, { position: "pos-2" });
  yes({}, { position: null });
  no({}, { reopened: true });
  no({}, { fixed: true });
  no({ on: false }, {});
});

test("what stops a rule is looked for in the ask's own words, and words nobody could read stop it too", () => {
  const stops = rule({ unless: ["blocked"] });
  assert.equal(settle([stops], ask(), NOW).then, "close");
  assert.equal(settle([stops], ask({ words: "Green, but I am BLOCKED on a key." }), NOW), null);
  assert.equal(settle([stops], ask({ topic: "Weekly status: blocked" }), NOW), null);
  assert.equal(settle([stops], ask({ words: null }), NOW), null);
  assert.equal(settle([rule({ unless: ["blocked"], then: "ask_me" })], ask({ words: null }), NOW).then, "ask_me");
});

test("two rules: `ask me` wins, the same answer is one answer, and two answers settle nothing", () => {
  const first = rule();
  const keep = rule({ then: "ask_me", say: "" });
  assert.deepEqual(settle([first, keep], ask(), NOW), { then: "ask_me", rule: keep });
  assert.deepEqual(settle([rule({ note: "z" }), { ...first, note: "a" }], ask(), NOW).rule.note, "a");
  const other = rule({ say: "Go ahead." });
  const clash = settle([first, other], ask(), NOW);
  assert.equal(clash.then, "ask_me");
  assert.deepEqual(clash.conflict.map((each) => each.say).sort(), ["Go ahead.", "No reply needed."]);
  // One that is off, or unreadable, has no say.
  assert.equal(settle([first, { ...other, on: false }], ask(), NOW).then, "close");
  assert.equal(settle([first, { ...keep, problems: ["x"] }], ask(), NOW).then, "close");
});

test("a rule that keeps being fought stops closing and says so", () => {
  assert.equal(settle([rule({ reopened: FOUGHT - 1 })], ask(), NOW).then, "close");
  const stopped = settle([rule({ reopened: FOUGHT })], ask(), NOW);
  assert.equal(stopped.then, "ask_me");
  assert.equal(stopped.fought, true);
});

test("a rule written from what was said reads back the same, and keeps the note's own words and dates", () => {
  const said = { name: "Status updates need no answer", rule: "on", from: ["Fern"], about: ["weekly status"], then: "close", say: 'No reply needed: "thanks" # really', unless: ["blocked"], quiet_days: 2, said: 'Said by the person: "skip these"' };
  const made = writeRule(said, { path: PATH });
  assert.equal(made.problems, undefined);
  const back = readRule(made.text, PATH);
  assert.equal(back.say, said.say);
  assert.equal(shapeOf(back), shapeOf(made.rule));
  const kept = made.text.replace("then: close", "then: close\ncreated: 2026-12-20");
  const changed = writeRule({ ...said, rule: "off", said: undefined }, { kept, path: PATH });
  assert.match(changed.text, /^rule: off$/m);
  assert.match(changed.text, /^created: 2026-12-20$/m);
  assert.match(changed.text, /skip these/);
  assert.equal(changed.text.match(/^# /gm).length, 1);
  for (const bad of [{ ...said, name: "" }, { ...said, say: "two\nlines" }, { ...said, from: ["anyone"], about: [] }, { ...said, from: ["Fern\nthen: ask me"] }, { ...said, about: ["weekly, status"] }]) assert.ok(writeRule(bad, { path: PATH }).problems.length > 0, JSON.stringify(bad));
});
