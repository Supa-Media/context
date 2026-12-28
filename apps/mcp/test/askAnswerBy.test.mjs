// How soon one bot answers another (`src/workspaceStore/asks/answerBy.js`), through the gateway's own door and a real
// workspace object. Every person, bot and word is made up.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `Math.min` in `dueWithin` changed to take the named time → "a later time" fails.
//  2. the person check dropped from `answerBy` → "a person's ask" fails.
//  3. `sees` dropped from `lateAnswers` → the "attack" fails.
//  4. `blockerOf` not asked in `lateAnswers` → "late" fails on its last part.
//  5. `sentNeedingLook` back to `sentBy` in `serveBotCheck.js` → "late" fails.
//  6. `chased` always false → "the asker's to move" fails.
//  7. `disposition` back to `waiting` for every sent row (`orient/workList.js`) → "the asker's to move" fails.
//  8. `asked` not called in `positionMail.js`, and `askedBy` not kept on a newer ask in `obligations.js` → "whoever asked last" fails.
//  9. the fill left out of `obligations.js` → "asks from before" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { askPolicyOf } from "../src/asks/askPolicy.js";
import { dueWithin, lateAnswers } from "../src/workspaceStore/asks/answerBy.js";
import { obligations } from "../src/workspaceStore/obligations.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { actWorld, mailNote } from "./mailActWorld.mjs";

const PAIR = "inbox/mail/direct/pos-2--pos-3.md";
const PEOPLE = "inbox/mail/direct/pos-1--pos-3.md";
const POLICY = "organization/policies/company/asks.md";
const MINUTE = 60_000;
const ago = (minutes) => new Date(Date.now() - minutes * MINUTE).toISOString();
const policy = (more) => `---\npolicy: asks\n${more}\n---\n\n# Asks\n`;

async function office({ setting = "bots_answer_within_minutes: 30" } = {}) {
  const w = await actWorld();
  await w.put("areas/about.md", "---\nrole: areas\n---\n\n# Areas\n");
  await w.put(POLICY, policy(setting));
  await w.bind("nora", "atlas");
  await w.bind("kim", "birch");
  const ask = (text, more = {}) => w.tool("noraAi", "write", { action: "mail", path: "inbox/mail/direct", context: "@team", args: { to: "role:pos-3", kind: "ask", topic: "Tent size", text, used: 1, ...more } });
  const owed = () => w.team.sql.exec("SELECT * FROM ws_obligations WHERE source = 'mail' AND receipt IS NULL AND position IS NOT NULL ORDER BY rowid").toArray();
  // A check-in in the second the chart was made is answered with the whole chart in place of its list.
  const checkIn = async (who, bot, more = {}) => {
    for (let left = 20; ; left -= 1) {
      const { text } = await w.tool(who, "orient", { for: bot, check: true, context: "@team", ...more });
      if (left === 0 || !text.includes("## How this organization works")) return text;
      await new Promise((done) => setTimeout(done, 100));
    }
  };
  /** A mail note as it lands, with the bots its lines are for told. */
  const mailed = async (path, text) => {
    w.team.botMail.noted(`notes/${await w.put(path, text)}.md`, { changed: true });
    w.team.botMail.drain();
  };
  return { ...w, ask, owed, mailed, checkIn };
}

test("an ask from one bot to another is due in 30 minutes, and both are told when", async () => {
  const w = await office();
  const sent = await w.ask("Which one?");
  assert.equal(sent.isError, false, sent.text);
  assert.match(sent.text, /pos-3 owes you an answer by \w+ \d+:\d\d [AP]M ET\. Bots here answer each other within 30 minutes/);
  const [row] = w.owed();
  assert.equal(row.due_at - row.opened_at, 30 * MINUTE);
  assert.match(await w.checkIn("kimAi", "birch"), /mail for position pos-3 from atlas.*, due \w+ \d+:\d\d [AP]M ET/);
  const list = JSON.parse(await w.checkIn("kimAi", "birch", { work: true }));
  assert.equal(list.tasks.find((task) => task.position === "pos-3").due, row.due_at);
});

test("a later time in the ask's words does not move it, and a sooner one does", async () => {
  const w = await office();
  const sent = await w.ask("Please answer by tomorrow noon.");
  assert.match(sent.text, /not the later time you gave/);
  assert.equal(w.owed()[0].due_at - w.owed()[0].opened_at, 30 * MINUTE);
  const at = Date.parse("2026-12-24T15:00:00Z"); // 10 AM ET
  assert.equal(dueWithin(30, "by 10:15 AM", at), at + 15 * MINUTE);
  assert.equal(dueWithin(30, "by noon", at), at + 30 * MINUTE);
  assert.equal(dueWithin(null, "by noon", at), null);
});

test("with no setting, or one that can't be read as said, nothing changes", async () => {
  const w = await office({ setting: "enforced: true" });
  const sent = await w.ask("Which one, by tomorrow noon?");
  assert.doesNotMatch(sent.text, /owes you an answer/);
  assert.equal(w.owed()[0].due_at, null);
  const minutes = (value) => askPolicyOf({ policy: "asks", bots_answer_within_minutes: value }).answerMinutes;
  assert.deepEqual([30, "30", 5, 1440].map(minutes), [30, 30, 5, 1440]);
  for (const bad of [undefined, "", "half an hour", 0, 4, 1441, 2.5, true]) assert.equal(minutes(bad), null, String(bad));
});

test("a person's ask of a bot, and a bot's ask of a person, get no such time", async () => {
  const w = await office();
  await w.mailed(PEOPLE, mailNote("Founder and Reviewer", [{ at: ago(1), from: "@nora", to: "role:pos-3", text: "[topic: Lamps] Which?", mailKind: "ask" }]));
  const other = "inbox/mail/direct/pos-1--pos-2.md";
  await w.mailed(other, mailNote("Founder and Builder", [{ at: ago(1), from: "atlas", to: "role:pos-1", text: "[topic: Chairs] Which?", mailKind: "ask" }]));
  await w.checkIn("kimAi", "birch");
  const rows = w.team.sql.exec("SELECT note_id, due_at, power FROM ws_obligations WHERE receipt IS NULL AND note_id IN (?, ?)", w.idAt(PEOPLE), w.idAt(other)).toArray();
  assert.ok(rows.length > 0);
  for (const row of rows) assert.ok(row.due_at === null || row.power !== null, JSON.stringify(row));
});

test("a late ask is shown to the bot that asked until it is answered, and not while the other says what it waits on", async () => {
  const w = await office();
  await w.mailed(PAIR, mailNote("Builder and Reviewer", [{ at: ago(40), from: "atlas", to: "role:pos-3", text: "[topic: Tent size] Which?", mailKind: "ask" }]));
  const shown = /your ask to birch: unanswered, overdue since .*pos-2--pos-3\.md/;
  assert.match(await w.checkIn("noraAi", "atlas"), shown);
  assert.doesNotMatch(await w.checkIn("kimAi", "birch"), /your ask to/);
  const { tasks } = JSON.parse(await w.checkIn("noraAi", "atlas", { work: true }));
  assert.equal(tasks.filter((task) => task.kind === "sent" && task.overdue === true).length, 1);
  const task = JSON.parse(await w.checkIn("kimAi", "birch", { work: true })).tasks.find((each) => each.position === "pos-3");
  await w.checkIn("kimAi", "birch", { work: true, block: { id: task.id, version: task.version, on: "@nora", until: Date.now() + 60 * MINUTE } });
  assert.doesNotMatch(await w.checkIn("noraAi", "atlas"), shown);
});

test("a late ask is the asker's to move until it writes in that thread again", async () => {
  const w = await office();
  const first = { at: ago(40), from: "atlas", to: "role:pos-3", text: "[topic: Tent size] Which?", mailKind: "ask" };
  await w.mailed(PAIR, mailNote("Builder and Reviewer", [first]));
  const sent = async () => JSON.parse(await w.checkIn("noraAi", "atlas", { work: true })).tasks.filter((task) => task.kind === "sent").map(({ disposition, chased = false }) => [disposition, chased]);
  assert.deepEqual(await sent(), [["actionable", false]]);
  const said = await w.tool("noraAi", "write", { action: "mail", path: PAIR, context: "@team", args: { text: "Cedar has this one now.", reply_to: w.owed()[0].thread, kind: "note", used: 1 } });
  assert.equal(said.isError, false, said.text);
  assert.deepEqual(await sent(), [["waiting", true]]);
  assert.equal(w.owed().length > 0, true, "the other bot still owes its answer");
});

test("a late ask the other bot said it is on only waits", async () => {
  const w = await office();
  await w.mailed(PAIR, mailNote("Builder and Reviewer", [{ at: ago(40), from: "atlas", to: "role:pos-3", text: "[topic: Tent size] Which?", mailKind: "ask" }]));
  const ack = await w.tool("kimAi", "write", { action: "mail", path: PAIR, context: "@team", args: { text: "On it.", reply_to: w.owed()[0].thread, kind: "ack", used: 1 } });
  assert.equal(ack.isError, false, ack.text);
  const [late] = lateAnswers(w.team, "atlas", () => true, Date.now());
  assert.deepEqual([late.state, late.chase], ["accepted", undefined]);
});

test("an answer takes it off the list", async () => {
  const w = await office();
  await w.mailed(PAIR, mailNote("Builder and Reviewer", [{ at: ago(40), from: "atlas", to: "role:pos-3", text: "[topic: Tent size] Which?", mailKind: "ask" }]));
  const thread = w.owed()[0].thread;
  const answered = await w.tool("kimAi", "write", { action: "mail", path: PAIR, context: "@team", args: { text: "The big one.", reply_to: thread, to: "role:pos-2", used: 1 } });
  assert.equal(answered.isError, false, answered.text);
  assert.doesNotMatch(await w.checkIn("noraAi", "atlas"), /your ask to birch/);
});

test("attack: a late ask in a note the asker's reader can't open is not named", async () => {
  const w = await office();
  await w.mailed(PAIR, mailNote("Builder and Reviewer", [{ at: ago(40), from: "atlas", to: "role:pos-3", text: "[topic: Tent size] Which?", mailKind: "ask" }]));
  await w.checkIn("noraAi", "atlas");
  assert.equal(lateAnswers(w.team, "atlas", () => true, Date.now()).length, 1);
  assert.deepEqual(lateAnswers(w.team, "atlas", () => false, Date.now()), []);
  assert.deepEqual(lateAnswers(w.team, "birch", () => true, Date.now()), []);
});

test("a late ask is whoever's asked last in its thread, and only the asker's rows are read", async () => {
  const w = await office();
  const lines = [{ at: ago(50), from: "cedar", to: "role:pos-3", text: "[topic: Tent size] Which?", mailKind: "ask" }];
  await w.mailed(PAIR, mailNote("Builder and Reviewer", lines));
  const askers = () => w.owed().map((row) => row.asked_by);
  assert.deepEqual(askers(), ["cedar"]);
  const late = (asker) => lateAnswers(w.team, asker, () => true, Date.now()).length;
  assert.deepEqual([late("cedar"), late("atlas")], [1, 0]);
  // The same note, saved again with another bot's ask in that thread.
  const key = `notes/${w.idAt(PAIR)}.md`;
  await w.team.objects.put(key, mailNote("Builder and Reviewer", [...lines, { at: ago(40), from: "atlas", to: "role:pos-3", text: "Still which?", mailKind: "ask", replyTo: lines[0].at }]));
  w.team.botMail.noted(key, { changed: true });
  w.team.botMail.drain();
  assert.deepEqual(askers(), ["atlas"]);
  assert.deepEqual([late("cedar"), late("atlas")], [0, 1]);
});

test("asks from before the row said who asked are filled once, and one nobody can tell is looked up", () => {
  const { sql } = durableSqlite();
  sql.exec("CREATE TABLE ws_obligations (id TEXT PRIMARY KEY, source TEXT NOT NULL, note_id TEXT NOT NULL, thread TEXT NOT NULL, position TEXT, owed_by TEXT NOT NULL, handled_by TEXT NOT NULL, power TEXT, via TEXT, opened_at INTEGER NOT NULL, due_at INTEGER, receipt TEXT)");
  sql.exec("CREATE TABLE ws_position_mail (position TEXT, note_id TEXT, thread TEXT, sender TEXT)");
  sql.exec("CREATE TABLE ws_bot_asks (bot TEXT, note_key TEXT, thread_key TEXT, sender TEXT)");
  const owed = (id, position, receipt = null) => sql.exec("INSERT INTO ws_obligations (id, source, note_id, thread, position, owed_by, handled_by, via, opened_at, due_at, receipt) VALUES (?, 'mail', 'n1', ?, ?, 'birch', 'birch', 'holder', 1, 2, ?)", id, id, position, receipt);
  owed("seat", "pos-3");
  owed("bot", null);
  owed("lost", null);
  owed("over", "pos-3", "r1");
  for (const thread of ["seat", "over"]) sql.exec("INSERT INTO ws_position_mail VALUES ('pos-3', 'n1', ?, 'atlas')", thread);
  sql.exec("INSERT INTO ws_bot_asks VALUES ('birch', 'n1', 'bot', 'cedar')");
  obligations(sql);
  const askers = () => Object.fromEntries(sql.exec("SELECT id, asked_by FROM ws_obligations").toArray().map((row) => [row.id, row.asked_by]));
  assert.deepEqual(askers(), { seat: "atlas", bot: "cedar", lost: null, over: null });
  // Found late, once the queue says who asked.
  sql.exec("INSERT INTO ws_bot_asks VALUES ('birch', 'n1', 'lost', 'atlas')");
  const store = { sql, rows: { byNoteId: () => ({ path: "a/mail/b.md" }) } };
  assert.deepEqual(lateAnswers(store, "atlas", () => true, 10).map(({ thread }) => thread), ["lost", "seat"]);
  assert.deepEqual(lateAnswers(store, "cedar", () => true, 10).map(({ thread }) => thread), ["bot"]);
});
