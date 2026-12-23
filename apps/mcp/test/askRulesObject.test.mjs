// A person's standing rules read off their notes and judged against their open asks (`src/workspaceStore/asks/rules.js`,
// SUPA-292), over a workspace object's own tables. Every person, bot and word is made up.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `judge.sees` dropped from `rulesOf` → "a rule the reader may not open" fails.
//  2. `reopened` always false in `factsOf` → "an ask put back" fails.
//  3. `ruleAllows` answering for any rule that matches → "only the rule that closes it" fails.
//  4. `kind === "human"` and the holder dropped from `heldBy` → "somebody else's rules" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { at, line, ms, note, workspace } from "./mailRowsFixture.mjs";
import { seedSeats } from "./orgSeats.mjs";
import { obligations } from "../src/workspaceStore/obligations.js";
import { ruleAllows, rulesFor, serveAskRules } from "../src/workspaceStore/asks/rules.js";

const SEATS = [
  { id: "pos-1", kind: "human", actor: "u-ada", parent: null, areas: [], path: "organization/positions/lead/about.md", aliases: ["lead"], title: "Lead" },
  { id: "pos-2", kind: "human", actor: "u-lin", parent: "pos-1", areas: [], path: "organization/positions/ops/about.md", aliases: ["ops"], title: "Ops" },
  { id: "pos-4", kind: "bot", actor: "fern", parent: "pos-1", areas: [], path: "organization/positions/reports/about.md", aliases: ["reports"], title: "Reports" },
];
const MAIL = "0199b000-0000-7000-8000-00000000c001";
const RULE = "0199b000-0000-7000-8000-00000000d001";
const HOME = "organization/positions/lead/ask-rules";
const everything = { sees: () => true };
const text = (over = {}, title = "Status updates need no answer") => {
  const said = { rule: "on", from: "fern", about: "weekly status", then: "close", say: "No reply needed.", ...over };
  return `---\n${Object.entries(said).filter(([, value]) => value !== null).map(([key, value]) => `${key}: ${value}`).join("\n")}\n---\n# ${title}\n`;
};

async function world({ rules = { [RULE]: [`${HOME}/status.md`, text()] }, words = "[topic: Weekly status] All green, anything to add?" } = {}) {
  const w = workspace();
  seedSeats(w.sql, SEATS);
  await w.make(MAIL, "inbox/mail/direct/pos-1--pos-4.md", note([line(at(0), "fern", "role:pos-1", words, { kind: "ask" })]));
  for (const [id, [path, body]] of Object.entries(rules)) await w.make(id, path, body);
  const store = { sql: w.sql, rows: w.rows, objects: w.objects, mailRows: w.mail };
  const thread = w.threads(MAIL)[0].id;
  const owed = obligations(w.sql);
  const id = owed.open({ source: "mail", noteId: MAIL, thread: thread.slice(MAIL.length + 1), position: "pos-1", owedBy: "u-ada", at: ms(0) });
  const ref = `ob-${w.all("SELECT rowid AS ref FROM ws_obligations WHERE id = ?", id)[0].ref}`;
  const ctx = (judge = everything) => ({ sql: w.sql, store, judge, now: w.clock.now });
  return { ...w, store, owed, id, thread, ref, ctx, said: (judge, person = "u-ada", ask = ref) => rulesFor(ctx(judge), { person, asks: [{ ask }] }).get(ask) ?? null };
}

test("the next ask of a shape is settled by the rule in the position's folder, named and linked", async () => {
  const w = await world();
  assert.deepEqual(w.said(), { then: "close", rule: { id: RULE, name: "Status updates need no answer", note: `${HOME}/status.md` }, say: "No reply needed." });
  assert.deepEqual(w.said(everything, "u-ada", `wait-${w.thread}`)?.rule.id, RULE, "a thread that waits with no obligation");
  // By position as well as by name.
  await w.put(RULE, text({ from: "reports" }));
  assert.equal(w.said().then, "close");
});

test("a rule changed, switched off or removed holds from the next read", async () => {
  const w = await world();
  await w.put(RULE, text({ about: "budget" }));
  assert.equal(w.said(), null);
  await w.put(RULE, text({ rule: "off" }));
  assert.equal(w.said(), null);
  await w.put(RULE, text());
  assert.equal(w.said().then, "close");
  w.erase(RULE);
  assert.equal(w.said(), null);
});

test("what stops a rule is read from the ask's own message, not from the caller", async () => {
  const w = await world({ rules: { [RULE]: [`${HOME}/status.md`, text({ unless: "blocked" })] }, words: "[topic: Weekly status] Green, but blocked on a key." });
  assert.equal(w.said(), null);
  assert.equal(ruleAllows(w.ctx(), { rule: RULE, person: "u-ada", ask: { ask: w.ref, topic: "Weekly status", from: "fern", words: "All green" } }).matches, false);
});

test("somebody else's rules, a rule outside the folder and one in a folder below settle nothing", async () => {
  const w = await world({ rules: { [RULE]: ["organization/positions/ops/ask-rules/status.md", text()], a: ["projects/ask-rules/status.md", text()], b: [`${HOME}/old/status.md`, text()], c: ["organization/positions/reports/ask-rules/status.md", text()] } });
  assert.equal(w.said(), null);
  assert.equal(w.said(everything, "u-lin"), null, "lin's rule, but the ask is on another position");
  assert.equal(w.said(everything, "fern"), null, "a bot's position");
  w.sql.exec("UPDATE ws_obligations SET position = NULL");
  assert.equal(w.said(), null, "an ask to ada by name takes no rule of lin's");
});

test("a rule the reader may not open is not used, named or counted", async () => {
  const w = await world();
  const hidden = { sees: (row) => !row.path.startsWith(HOME) };
  assert.equal(w.said(hidden), null);
  assert.deepEqual(serveAskRules(w.store, { person: "u-ada" }, hidden).rules, []);
});

test("an ask put back, one already answered, a review and an assignment are left alone", async () => {
  const w = await world({ rules: { [RULE]: [`${HOME}/all.md`, text({ about: null })] } });
  assert.equal(w.said().then, "close");
  w.sql.exec("ALTER TABLE ws_obligations ADD COLUMN reopened_at INTEGER");
  w.sql.exec("UPDATE ws_obligations SET reopened_at = 5");
  assert.equal(w.said(), null);
  w.sql.exec("UPDATE ws_obligations SET reopened_at = NULL, source = 'review'");
  assert.equal(w.said(), null);
  w.sql.exec("UPDATE ws_obligations SET source = 'comment', thread = 'assignee'");
  assert.equal(rulesFor(w.ctx(), { person: "u-ada", asks: [{ ask: w.ref, from: "fern" }] }).size, 0);
  w.sql.exec("UPDATE ws_obligations SET thread = 'c12345678'");
  assert.equal(rulesFor(w.ctx(), { person: "u-ada", asks: [{ ask: w.ref, from: "fern" }] }).size, 1);
  w.sql.exec("UPDATE ws_obligations SET receipt = 'done'");
  assert.equal(rulesFor(w.ctx(), { person: "u-ada", asks: [{ ask: w.ref, from: "fern" }] }).size, 0);
});

test("a close is allowed only by the rule that closes it, in the rule's own words", async () => {
  const other = "0199b000-0000-7000-8000-00000000d002";
  const w = await world({ rules: { [RULE]: [`${HOME}/a.md`, text()], [other]: [`${HOME}/b.md`, text()] } });
  const allows = (rule) => ruleAllows(w.ctx(), { rule, person: "u-ada", ask: { ask: w.ref } });
  assert.deepEqual(allows(RULE), { matches: true, name: "Status updates need no answer", say: "No reply needed." });
  assert.equal(allows(other).matches, false);
  await w.put(other, text({ say: "Go ahead." }));
  assert.equal(allows(RULE).matches, false, "two answers settle nothing");
  assert.equal(w.said().conflict.length, 2);
});

test("reopens since the rule last changed are counted on it, and three stop it", async () => {
  const w = await world();
  w.sql.exec("CREATE TABLE ws_ask_reopens (obligation TEXT, by TEXT, reason TEXT, at INTEGER, closed_by TEXT, closed_for TEXT, closed_at INTEGER, close_reason TEXT, rule TEXT, rule_name TEXT)");
  const later = Date.now() + 60_000;
  for (const when of [1, later, later, later]) w.sql.exec("INSERT INTO ws_ask_reopens (obligation, by, at, rule) VALUES ('x', 'fern', ?, ?)", when, RULE);
  assert.equal(serveAskRules(w.store, { person: "u-ada" }, everything).rules[0].reopened, 3);
  assert.equal(w.said().fought, true);
});

test("the list says where a new rule goes and what is wrong with one that can't be read", async () => {
  const w = await world({ rules: { [RULE]: [`${HOME}/status.md`, text({ about: null, abuot: "weekly status" })] } });
  const answer = serveAskRules(w.store, { person: "u-ada", asks: [{ ask: w.ref }] }, everything);
  assert.deepEqual(answer.folders, [{ position: "pos-1", folder: HOME }]);
  assert.match(answer.rules[0].problems.join(), /"abuot" is not a setting/);
  assert.deepEqual(answer.said, {});
  assert.equal(serveAskRules(w.store, { asks: [] }, everything).error, "nobody", "a caller who is no person has no rules");
  assert.equal(serveAskRules(w.store, { person: "u-ada", asks: Array(51).fill({}) }, everything).error, "invalid_request");
});
