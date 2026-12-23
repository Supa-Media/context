// What others closed for the reader (`src/workspaceStore/mailRows/closedAsks.js`, SUPA-292), through the gateway's own
// route and a real workspace object: who closed what and why, what is new, what was opened again, and who may see it.
// Invented people, bots and mail only.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. A close whose note is held back kept in `add` → "attack: a close in a note the reader may not open" fails.
//  2. `ctx.sees` dropped from `threadsOnReader` → the same case fails, on the archive copy.
//  3. `judge.sees` dropped from `ruleOf` → the same case fails, on the rule.
//  4. The reader's own receipts kept, a `reply` counted as a close, or the members check dropped from `nameOf` → "an ask
//     on a page closed for the reader" fails, each in its own line.
//  5. The reader's own closes left out of what was opened again → "what the reader closed" fails.
//  6. The reader's own reopen listed at its new time, or counted as new → "opened again" fails.
//  7. `since` dropped from `threadsOnReader` → "only the last 30 days" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import mailFrames from "../../../packages/shared/src/mailFrames.cjs";
import { noteReopen, pruneReopens, reopensOfRule } from "../src/workspaceStore/asks/reopens.js";
import { obligationId, obligations } from "../src/workspaceStore/obligations.js";
import { actWorld } from "./mailActWorld.mjs";
import { line, note } from "./mailRowsFixture.mjs";

const NOW = Date.now();
const ago = (minutes) => NOW - minutes * 60_000;
const at = (minutes) => new Date(ago(minutes)).toISOString();
const CHAT = "inbox/mail/direct/pos-1--pos-2.md";
const HUSH = "inbox/mail/direct/bot-atlas--bot-hush.md";

/** An ask to `to`, closed `closed` minutes ago by `by`. */
const asked = (minutes, topic, { to = "role:pos-1", from = "atlas", by = "birch", closed = minutes - 1, why = "Not needed" } = {}) => [
  line(at(minutes), from, to, `[topic: ${topic}] ${topic}?`, { kind: "ask" }),
  ...(by === null ? [] : [line(at(closed), by, "everyone", why, { kind: "close", re: at(minutes) })]),
];
const closedOf = async (w, who, more = {}) => {
  const answer = await w.page(who, { ask: "closed", ...more });
  assert.equal(answer.status, 200, JSON.stringify(answer));
  return answer;
};
const countsOf = async (w, who) => (await w.page(who, { ask: "asks" })).counts;
const topics = (answer) => answer.closed.map((row) => row.topic);

/** An ask made on a page to position 1's holder, closed by `by` where one is named. */
function pageAsk(w, noteId, thread, { opened, by = null, closed = null, kind = "resolve" }) {
  const owed = obligations(w.team.sql);
  const id = owed.open({ source: "comment", noteId, thread, position: "pos-1", owedBy: "unora", at: opened });
  if (by !== null) owed.settle(id, { by, kind, at: closed });
  return id;
}

test("a thread closed by somebody else says whose ask it was, who closed it and why; the reader's own closes and answers are not here", async () => {
  const w = await actWorld();
  await w.put(CHAT, note([
    ...asked(90, "Paint", { by: "birch", why: "Grey is bought." }),
    ...asked(80, "Rope", { by: "atlas", why: "Found some." }),
    ...asked(70, "Mine", { by: "@nora" }),
    ...asked(60, "Answered", { by: null }),
    line(at(59), "@nora", "role:pos-2", "Yes.", { re: at(60) }),
    line(at(58), "atlas", "everyone", "Thanks.", { kind: "close", re: at(60) }),
    ...asked(50, "Still open", { by: null }),
    ...asked(40, "Not hers", { to: "role:pos-3", by: "atlas" }),
  ]));
  const answer = await closedOf(w, "nora");
  assert.deepEqual(topics(answer), ["Rope", "Paint"]);
  const [rope, paint] = answer.closed;
  assert.deepEqual([paint.from, paint.closed_by, paint.reason, paint.at, paint.rule, paint.reopened], ["atlas", "birch", "Grey is bought.", ago(89), null, null]);
  assert.deepEqual([rope.from, rope.closed_by], ["atlas", "atlas"]);
  assert.equal(paint.chat, "pos-1--pos-2");
  assert.equal(paint.thread, `${w.idAt(CHAT)}:${paint.thread.split(":")[1]}`);
  // Nobody's list but the one the ask was on: a colleague with no position, and a member who can only read.
  for (const who of ["kim", "lee"]) assert.deepEqual((await closedOf(w, who)).closed, [], who);
});

test("an ask on a page closed for the reader is listed, an answer given for them is not, and no account id is said", async () => {
  const w = await actWorld();
  const noteId = await w.put("areas/ops/tide.md", "# Tide book\n");
  pageAsk(w, noteId, "assignee", { opened: ago(50), by: "birch", closed: ago(40) });
  pageAsk(w, noteId, "l0000000a", { opened: ago(50), by: "ukim", closed: ago(30) });
  pageAsk(w, noteId, "l0000000b", { opened: ago(50), by: "birch", closed: ago(20), kind: "reply" });
  pageAsk(w, noteId, "l0000000c", { opened: ago(50), by: "unora", closed: ago(10) });
  const answer = await closedOf(w, "nora");
  assert.deepEqual(answer.closed.map((row) => [row.key, row.topic, row.note, row.closed_by, row.at]), [["l0000000a", "Tide book", "areas/ops/tide.md", null, ago(30)], ["assignee", "Tide book", "areas/ops/tide.md", "birch", ago(40)]]);
  assert.match(answer.closed[0].ask, /^ob-\d+$/);
  assert.doesNotMatch(JSON.stringify(answer), /ukim|unora/);
});

test("opened again: who pushed back and why, in its new place; gone once it is answered; the reader's own reopen keeps its place", async () => {
  const w = await actWorld();
  const { sql } = w.team;
  const noteId = await w.put("areas/ops/tide.md", "# Tide book\n");
  const rule = await w.put("areas/ops/quiet.md", "---\ntitle: Weekly notes need no answer\n---\n");
  const [first, second, theirs] = ["l0000000a", "l0000000b", "l0000000c"].map((thread) => pageAsk(w, noteId, thread, { opened: ago(300) }));
  noteReopen(sql, { obligation: first, by: "atlas", reason: "I still need a yes.", at: ago(10), closed: { by: "birch", forWhom: "unora", at: ago(200), reason: "Stale", rule, ruleName: "Old name" } });
  noteReopen(sql, { obligation: second, by: "unora", at: ago(5), closed: { by: "birch", forWhom: "unora", at: ago(100) } });
  noteReopen(sql, { obligation: theirs, by: "unora", at: ago(4), closed: { by: "unora", at: ago(90) } });
  const rows = (await closedOf(w, "nora")).closed;
  assert.deepEqual(rows.map((row) => [row.key, row.at, row.reopened]), [["l0000000a", ago(10), { by: "atlas", reason: "I still need a yes." }], ["l0000000b", ago(100), { by: "@nora", reason: null }]]);
  assert.deepEqual(rows[0].rule, { name: "Weekly notes need no answer", path: "areas/ops/quiet.md" });
  assert.deepEqual([rows[0].closed_by, rows[0].reason], ["birch", "Stale"]);
  // Hers is not news to her: only the one somebody else opened is new.
  await w.page("nora", { seen: "closed", at: ago(50) });
  assert.equal((await countsOf(w, "nora")).closed_new, 1);
  // Closed again, it is a plain close; answered, it is off the list.
  obligations(sql).settle(first, { by: "birch", kind: "close", at: ago(3) });
  obligations(sql).settle(second, { by: "unora", kind: "reply", at: ago(2) });
  const after = (await closedOf(w, "nora")).closed;
  assert.deepEqual(after.map((row) => [row.key, row.at, row.reopened]), [["l0000000a", ago(3), null]]);
});

test("what the reader closed and somebody opened again is said to the reader who closed it, whoever it waits on", async () => {
  const w = await actWorld();
  const noteId = await w.put("areas/ops/tide.md", "# Tide book\n");
  const owed = obligations(w.team.sql);
  const id = owed.open({ source: "comment", noteId, thread: "l0000000a", position: "pos-3", owedBy: "birch", at: ago(300) });
  noteReopen(w.team.sql, { obligation: id, by: "atlas", reason: "Not yet.", at: ago(10), closed: { by: "unora", forWhom: "birch", at: ago(200) } });
  const [row] = (await closedOf(w, "nora")).closed;
  assert.deepEqual([row.closed_by, row.reopened], ["@nora", { by: "atlas", reason: "Not yet." }]);
  assert.deepEqual((await closedOf(w, "kim")).closed, []);
});

test("attack: a close in a note the reader may not open is not listed, and nothing hints that it is there", async () => {
  const w = await actWorld();
  await w.put("organization/positions/keeper/about.md", "---\nkind: human\npos: 4\nactor: ukim\ntitle: Keeper\n---\n\n# Keeper\n");
  const hidden = await w.put(HUSH, note(asked(60, "Hush", { to: "role:pos-4" })));
  await w.put("inbox/mail/open.md", note(asked(50, "Plain", { to: "role:pos-4" })));
  obligations(w.team.sql).settle(obligations(w.team.sql).open({ source: "comment", noteId: hidden, thread: "l0000000a", position: "pos-4", owedBy: "ukim", at: ago(40) }), { by: "birch", kind: "resolve", at: ago(30) });
  const other = await w.put("areas/ops/tide.md", "# Tide book\n");
  const again = obligations(w.team.sql).open({ source: "comment", noteId: other, thread: "l0000000b", position: "pos-4", owedBy: "ukim", at: ago(40) });
  noteReopen(w.team.sql, { obligation: again, by: "atlas", at: ago(20), closed: { by: "birch", at: ago(25), rule: hidden, ruleName: "A rule" } });
  // Its live note is open to her, and the archive copy its words moved to is not.
  const moved = await w.put("inbox/mail/moved.md", note(asked(45, "Moved", { to: "role:pos-4" })));
  await w.page("kim", { ask: "closed" });
  w.team.sql.exec("UPDATE ws_mail_threads SET archived = ? WHERE note_id = ?", hidden, moved);
  await w.page("kim", { seen: "closed", at: ago(55) });
  const answer = await closedOf(w, "kim");
  assert.deepEqual(topics(answer), ["Tide book", "Plain"]);
  // The rule's own note is held back too: the name kept with the close is said, and never where it is.
  assert.deepEqual(answer.closed[0].rule, { name: "A rule", path: null });
  assert.doesNotMatch(JSON.stringify(answer), /Hush|hush|Moved/);
  assert.equal((await countsOf(w, "kim")).closed_new, 2);
});

test("what is new is counted from the reader's own last look, and nothing is new to someone who never looked", async () => {
  const w = await actWorld();
  await w.put(CHAT, note([...asked(90, "Paint"), ...asked(30, "Rope")]));
  assert.equal((await countsOf(w, "nora")).closed_new, undefined);
  assert.equal((await w.page("nora", { seen: "closed", at: ago(60) })).ok, true);
  assert.equal((await countsOf(w, "nora")).closed_new, 1);
  // Somebody else's look changes nothing for her.
  await w.page("kim", { seen: "closed", at: NOW });
  assert.equal((await countsOf(w, "nora")).closed_new, 1);
  await w.page("nora", { seen: "closed", at: ago(29) });
  assert.equal((await countsOf(w, "nora")).closed_new, undefined);
  const frame = (counts) => mailFrames.decodeMailServerFrame(mailFrames.mailAsksFrame(counts)).counts;
  assert.deepEqual(frame({ you: 1, directs: 0, team: 0, closed_new: 2 }), { you: 1, directs: 0, team: 0, closed_new: 2 });
  assert.deepEqual(frame({ you: 1, directs: 0, team: 0, closed_new: "many" }), { you: 1, directs: 0, team: 0 });
});

test("50 a page with every row once, and only the last 30 days", async () => {
  const w = await actWorld();
  await w.put(CHAT, note([...asked(60 * 24 * 40, "Long ago", { closed: 60 * 24 * 31 }), ...Array.from({ length: 70 }, (_, i) => asked(1000 - i * 10, `Ask ${i}`)).flat()]));
  const old = await w.put("areas/ops/tide.md", "# Tide book\n");
  pageAsk(w, old, "l0000000a", { opened: ago(60 * 24 * 40), by: "birch", closed: ago(60 * 24 * 31) });
  const first = await closedOf(w, "nora");
  const rest = await closedOf(w, "nora", { next: first.next });
  assert.deepEqual([first.closed.length, rest.closed.length, rest.next], [50, 20, null]);
  assert.deepEqual([...topics(first), ...topics(rest)], Array.from({ length: 70 }, (_, i) => `Ask ${69 - i}`));
  assert.equal((await w.page("nora", { ask: "closed", next: "{}" })).status, 400);
});

test("a rule's reopens are counted since a time, and an old one is forgotten", async () => {
  const w = await actWorld();
  const { sql } = w.team;
  const id = obligationId("comment", "n", "l0000000a", "unora");
  for (const minutes of [50, 40, 30]) noteReopen(sql, { obligation: id, by: "atlas", at: ago(minutes), closed: { by: "birch", at: ago(60), rule: "rule-1" } });
  assert.deepEqual([reopensOfRule(sql, "rule-1"), reopensOfRule(sql, "rule-1", ago(45)), reopensOfRule(sql, "rule-2")], [3, 2, 0]);
  pruneReopens(sql, ago(35));
  assert.equal(reopensOfRule(sql, "rule-1"), 1);
});
