/**
 * Closing and answering asks from the Asks list (`src/asks/closeAsks.js`, `src/workspaceStore/askCloses.js`, SUPA-292),
 * against real workspace objects and the gateway's own session, store and mail tool (`mailActWorld.mjs`). Invented
 * people, bots and mail only.
 *
 * ## Sabotage record
 *
 * Each was applied, run, seen to fail the named case, and reverted:
 *  1. `mayEdit` not asked in `refusalOf` → "a line of a page is closed by its receipt alone, and only by someone who may edit";
 *  2. `for_whom` left null in `settleOne` → "someone who may edit the note but never owed the ask closes it";
 *  3. nobody woken in `settleAsks` → "a person closes an ask of theirs";
 *  4. `sees` not asked in `find` → "an ask in a note they may not see answers as one that is not there";
 *  5. a shared thread closed whole in `closeAsks` → "where somebody else still owes an answer in the thread";
 *  6. the bot's name not checked in `open` → "a bot closes its own ask and anybody else's, signed as itself";
 *  7. a review let through `refusalOf` → "a review and a project's pinned step are refused";
 *  8. `fits` not asked in `refusalOf` → "a rule closes nothing on its caller's word";
 *  9. `MORE` not read in `mail.js`, two lines given one time in `moreLines.js`, or a wake for each thread in `wakesOf` →
 *     "thirty old asks from one sender in one note close together";
 *  10. `MORE` not read in `comment.js` → "a bot closing several in a note it shares with another bot saves it once";
 *  11. `askerGone` not asked in `settleAll` → "nobody is said to have been told".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import mail from "../../../packages/shared/src/mail.cjs";
import comments from "../../../packages/shared/src/comments.cjs";
import threads from "../../../packages/shared/src/texShared/mailThreads.cjs";
import { obligations } from "../src/workspaceStore/obligations.js";
import { moreMail } from "../src/tools/notes/moreLines.js";
import { actWorld, mailNote } from "./mailActWorld.mjs";

const PAIR = "inbox/mail/direct/pos-1--pos-2.md";
const BOTS = "inbox/mail/direct/bot-atlas--bot-birch.md";
const HUSH = "inbox/mail/direct/bot-atlas--bot-hush.md";
const PAGE = "areas/launch/plan.md";
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const threadOf = (w, path, index = 0) => threads.threadsOf(mail.parseMail(w.textAt(path)).events)[index];
const waitOf = (w, path, index = 0) => `wait-${w.idAt(path)}:${threadOf(w, path, index).id}`;
const receipts = (w) =>
  w.team.sql.exec("SELECT 'ob-' || o.rowid AS ask, o.owed_by, o.position, o.via, o.opened_at, r.* FROM ws_obligations o JOIN ws_obligation_receipts r ON r.id = o.receipt ORDER BY o.rowid").toArray();
const refAt = (w, id) => `ob-${w.team.sql.exec("SELECT rowid AS ref FROM ws_obligations WHERE id = ?", id).toArray()[0].ref}`;
/** The world with its Areas folder named, which is where the object finds the bots' cards from. */
async function world() {
  const w = await actWorld();
  await w.put("areas/about.md", "---\nrole: areas\n---\n\n# Areas\n");
  return w;
}
/** Who the object wakes from now on. */
function wakes(w) {
  const woken = [];
  const wake = w.team.botMail.wake;
  w.team.botMail.wake = (bot, message) => (woken.push({ bot, ...message }), wake(bot, message));
  return woken;
}
/** An ask from Atlas to Nora's position, waiting on her, with the obligation role mail opens for a person. */
async function askNora(w, { topic = "Budget", minutes = 20 } = {}) {
  const at = ago(minutes);
  const before = w.textAt(PAIR);
  const line = { at, from: "atlas", to: "role:pos-1", text: `[topic: ${topic}] Can I spend it?`, mailKind: "ask" };
  if (before === null) await w.put(PAIR, mailNote("Founder and Builder", [line]));
  else await w.team.objects.put(`notes/${w.idAt(PAIR)}.md`, comments.applyChanges(before, mail.appendMail(before, { kind: "mail", ...line }).changes));
  return Date.parse(at);
}
const close = (w, who, asks, reason = "Not needed now") => w.act(who, { closeAsks: { asks, reason } });

test("a person closes an ask of theirs: the reason is in the thread, the receipt says why, and the bot that asked is woken once", async () => {
  const w = await world();
  await askNora(w);
  const ask = waitOf(w, PAIR);
  const since = threadOf(w, PAIR).since;
  const woken = wakes(w);
  const answer = await close(w, "nora", [ask]);
  assert.equal(answer.status, 200, JSON.stringify(answer));
  const [receipt] = receipts(w);
  assert.deepEqual(answer.results, [{ ask, outcome: "closed", ref: receipt.ask, told: true }]);
  const line = w.lines(PAIR).at(-1);
  assert.deepEqual([line.from, line.mailKind, line.text], ["@nora", "close", "Not needed now"]);
  assert.equal(threadOf(w, PAIR).state, "closed");
  assert.equal(receipt.signed, "@nora", "a name that may be shown, beside the account id that may not");
  assert.deepEqual(
    [receipt.kind, receipt.by, receipt.for_whom, receipt.reason, receipt.rule, receipt.power, receipt.line_at, receipt.owed_by, receipt.position, receipt.opened_at],
    ["close", "unora", null, "Not needed now", null, null, Date.parse(line.at), "unora", "pos-1", Date.parse(since)],
  );
  assert.deepEqual(woken.map(({ bot, note, from, thread, topic }) => ({ bot, note, from, thread, topic })), [{ bot: "atlas", note: PAIR, from: "@nora", thread: threadOf(w, PAIR).id, topic: "Budget" }]);
});

test("someone who may edit the note but never owed the ask closes it: the receipt says for whom, and the asker is told", async () => {
  const w = await world();
  await askNora(w);
  const ask = waitOf(w, PAIR);
  const woken = wakes(w);
  const answer = await close(w, "kim", [ask], "I sorted it");
  assert.deepEqual(answer.results.map((each) => [each.outcome, each.told]), [["closed", true]]);
  const [receipt] = receipts(w);
  assert.deepEqual([receipt.by, receipt.for_whom, receipt.reason], ["ukim", "unora", "I sorted it"]);
  assert.deepEqual(woken.map((each) => each.bot), ["atlas"]);
  // No answer to a person names anybody's account.
  assert.doesNotMatch(JSON.stringify(answer), /unora|ukim/);
});

test("nobody is said to have been told where whoever asked is no longer here, or has left that mail", async () => {
  const w = await world();
  const asked = (from, topic, minutes) => ({ at: ago(minutes), from, to: "role:pos-1", text: `[topic: ${topic}] Ok?`, mailKind: "ask" });
  const text = mailNote("Founder and Builder", [asked("bramble", "Moss", 30), asked("atlas", "Budget", 20)]);
  await w.put(PAIR, text);
  const [gone, here] = [waitOf(w, PAIR, 0), waitOf(w, PAIR, 1)];
  const answer = await close(w, "nora", [gone, here]);
  assert.deepEqual(answer.results.map((each) => [each.ask, each.outcome, each.told]), [[gone, "closed", false], [here, "closed", true]]);
  const left = await world();
  const lines = mailNote("Founder and Builder", [asked("atlas", "Budget", 20)]);
  await left.put(PAIR, comments.applyChanges(lines, mail.appendMail(lines, { kind: "left", from: "atlas", at: ago(5) }).changes));
  assert.deepEqual((await close(left, "nora", [waitOf(left, PAIR)])).results.map((each) => [each.outcome, each.told]), [["closed", false]]);
});

test("someone who may only read the note closes nothing, and no line is written", async () => {
  const w = await world();
  await askNora(w);
  const before = w.textAt(PAIR);
  const answer = await close(w, "lee", [waitOf(w, PAIR)]);
  assert.equal(answer.status, 403);
  assert.equal(w.textAt(PAIR), before);
  assert.deepEqual(receipts(w), []);
});

test("an ask between two bots is closed by a person who may edit the note", async () => {
  const w = await world();
  const at = Date.now();
  const id = obligations(w.team.sql).open({ source: "mail", noteId: w.idAt(BOTS), thread: threadOf(w, BOTS).id, owedBy: "birch", at: at - 1000 });
  const ask = refAt(w, id);
  const answer = await close(w, "nora", [ask]);
  assert.deepEqual(answer.results, [{ ask, outcome: "closed", ref: ask, told: true }]);
  assert.deepEqual(receipts(w).map((each) => [each.by, each.for_whom, each.kind, each.reason]), [["unora", "birch", "close", "Not needed now"]]);
  assert.equal(threadOf(w, BOTS).state, "closed");
});

test("many at once: each is answered for itself, and a bad one never fails the rest", async () => {
  const w = await world();
  await askNora(w, { topic: "Budget", minutes: 30 });
  await askNora(w, { topic: "Hiring", minutes: 20 });
  const [one, two] = [waitOf(w, PAIR, 0), waitOf(w, PAIR, 1)];
  const answer = await close(w, "nora", [one, "ob-999", "wait-nowhere:t_aaaa", "junk", two, one], "Old");
  assert.deepEqual(answer.results.map((each) => [each.ask, each.outcome]), [[one, "closed"], ["ob-999", "refused"], ["wait-nowhere:t_aaaa", "refused"], ["junk", "refused"], [two, "closed"]]);
  assert.equal(new Set(answer.results.filter((each) => each.problem).map((each) => each.problem)).size, 1);
  assert.deepEqual(receipts(w).map((each) => each.reason), ["Old", "Old"]);
  // Again: nothing is written twice.
  const lines = w.lines(PAIR).length;
  assert.deepEqual((await close(w, "nora", [one, two])).results.map((each) => [each.outcome, each.told]), [["already", false], ["already", false]]);
  assert.equal(w.lines(PAIR).length, lines);
});

/** How many times each note is saved from now on, by path. */
function saves(w, ...paths) {
  const kept = new Map(paths.map((path) => [`notes/${w.idAt(path)}.md`, 0]));
  const put = w.team.objects.put.bind(w.team.objects);
  w.team.objects.put = (key, ...rest) => (kept.has(key) && kept.set(key, kept.get(key) + 1), put(key, ...rest));
  return () => [...kept.values()];
}

test("thirty old asks from one sender in one note close together: one save, a receipt and a line for each, and the asker woken once", async () => {
  const w = await world();
  const lines = Array.from({ length: 30 }, (_, index) => ({ at: ago(100 - index), from: "atlas", to: "role:pos-1", text: `[topic: Item ${index}] Ok?`, mailKind: "ask" }));
  await w.put(PAIR, mailNote("Founder and Builder", lines));
  const [woken, saved] = [wakes(w), saves(w, PAIR)];
  const answer = await close(w, "nora", lines.map((_, index) => waitOf(w, PAIR, index)));
  assert.deepEqual([...new Set(answer.results.map((each) => `${each.outcome} ${each.told}`))], ["closed true"], JSON.stringify(answer.results.find((each) => each.problem)));
  assert.deepEqual(saved(), [1]);
  assert.deepEqual([...new Set(threads.threadsOf(mail.parseMail(w.textAt(PAIR)).events).map((each) => each.state))], ["closed"]);
  // Each receipt names its own line, so each can be told apart and opened again.
  const said = w.lines(PAIR).filter((line) => line.mailKind === "close").map((line) => Date.parse(line.at));
  assert.deepEqual(receipts(w).map((each) => each.line_at).sort(), said);
  assert.equal(new Set(said).size, 30);
  assert.deepEqual(woken.map(({ bot, note, thread }) => ({ bot, note, thread })), [{ bot: "atlas", note: PAIR, thread: null }]);
});

test("a bot closing several in a note it shares with another bot saves it once, and so does a person with a page's comments", async () => {
  const w = await world();
  const old = ["Deploy", "Rollback", "Freeze"].map((topic, index) => ({ at: ago(60 - index), from: "atlas", to: "birch", text: `[topic: ${topic}] Ship it?`, mailKind: "ask" }));
  await w.team.objects.put(`notes/${w.idAt(BOTS)}.md`, mailNote("Mail between atlas and birch", old));
  let text = "# Plan\n\nShip the page.\n\nPick a day.\n";
  for (const quote of ["Ship the page.", "Pick a day."]) text = comments.applyChanges(text, comments.addThread(text, { quote, author: "@kim", body: "@atlas check this by tomorrow 3 PM", at: ago(10) }).changes);
  const noteId = await w.put(PAGE, text);
  w.team.onTreeChange({ paths: [PAGE] });
  await new Promise((resolve) => setTimeout(resolve, 5));
  const onPage = w.team.sql.exec("SELECT rowid AS ref FROM ws_obligations WHERE note_id = ?", noteId).toArray().map((row) => `ob-${row.ref}`);
  assert.equal(onPage.length, 2);
  const saved = saves(w, BOTS, PAGE);
  const answer = await w.closeAs("nora", "birch", { asks: old.map((_, index) => waitOf(w, BOTS, index)), reason: "Done elsewhere" });
  assert.deepEqual(answer.results.map((each) => each.outcome), ["closed", "closed", "closed"], JSON.stringify(answer));
  assert.deepEqual((await close(w, "nora", onPage)).results.map((each) => each.outcome), ["closed", "closed"]);
  assert.deepEqual(saved(), [1, 1]);
  assert.deepEqual(comments.parseComments(w.textAt(PAGE)).threads.map((each) => each.events.at(-1).text), ["Closed this ask: Not needed now", "Closed this ask: Not needed now"]);
});

test("a line that cannot go with the others says so, and only a close or an ack rides along", async () => {
  const text = mailNote("Founder and Builder", [{ at: ago(9), from: "atlas", to: "role:pos-1", text: "[topic: Budget] Ok?", mailKind: "ask" }]);
  const { events } = mail.parseMail(text);
  const id = threads.threadsOf(events)[0].id;
  const asked = [{ close: id, reason: "Old" }, { close: "t_zzzz", reason: "Old" }, { text: "Hello", to: "atlas" }, { text: "Fine", reply_to: id, kind: "ack" }];
  const more = await moreMail(text, asked, { events, path: PAIR, entry: { kind: "mail", from: "@nora", to: "everyone" }, at: new Date().toISOString(), bot: false, tex: false, subjects: true });
  assert.deepEqual(more.at.map((at) => at !== null), [true, false, false, true]);
  assert.deepEqual(more.entries.map((each) => each.mailKind), ["close", "ack"]);
});

test("where somebody else still owes an answer in the thread, theirs stays open", async () => {
  const w = await world();
  await askNora(w);
  const thread = threadOf(w, PAIR);
  const id = obligations(w.team.sql).open({ source: "mail", noteId: w.idAt(PAIR), thread: thread.id, owedBy: "birch", at: Date.parse(thread.at) });
  const theirs = refAt(w, id);
  const answer = await close(w, "nora", [theirs], "Birch is off this");
  assert.deepEqual(answer.results.map((each) => each.outcome), ["closed"]);
  const line = w.lines(PAIR).at(-1);
  assert.deepEqual([line.mailKind, line.text], ["ack", "Closed one ask here: Birch is off this"]);
  assert.deepEqual([threadOf(w, PAIR).state, threadOf(w, PAIR).waitingOn], ["waiting", "role:pos-1"]);
  assert.deepEqual(receipts(w).map((each) => [each.owed_by, each.kind]), [["birch", "close"]]);
  // Both of a thread's asks closed together close the thread.
  const both = await world();
  await askNora(both);
  const other = obligations(both.team.sql).open({ source: "mail", noteId: both.idAt(PAIR), thread: threadOf(both, PAIR).id, owedBy: "birch", at: Date.parse(threadOf(both, PAIR).at) });
  await close(both, "nora", [waitOf(both, PAIR), refAt(both, other)]);
  assert.equal(threadOf(both, PAIR).state, "closed");
  assert.equal(both.lines(PAIR).length, 2);
  assert.deepEqual(receipts(both).map((each) => each.reason), ["Not needed now", "Not needed now"]);
});

/** A page with a comment asking Atlas for something by a day, and the ask the object made of it. */
async function askOnPage(w) {
  const text = "# Plan\n\nShip the page.\n";
  const added = comments.addThread(text, { quote: "Ship the page.", author: "@kim", body: "@atlas check this by tomorrow 3 PM", at: ago(10) });
  const noteId = await w.put(PAGE, comments.applyChanges(text, added.changes));
  w.team.onTreeChange({ paths: [PAGE] });
  await new Promise((resolve) => setTimeout(resolve, 5));
  const [row] = w.team.sql.exec("SELECT rowid AS ref, thread FROM ws_obligations WHERE note_id = ?", noteId).toArray();
  return { ask: `ob-${row.ref}`, key: row.thread, thread: added.id };
}
const queued = (w, key) => w.team.sql.exec("SELECT 1 AS n FROM ws_bot_asks WHERE thread_key = ?", key).toArray().length;

test("an ask in a page's comment is answered in that comment thread, which stays unresolved, and leaves the bot's queue", async () => {
  const w = await world();
  const { ask, key, thread } = await askOnPage(w);
  assert.equal(queued(w, key), 1);
  const answer = await close(w, "nora", [ask]);
  assert.deepEqual(answer.results, [{ ask, outcome: "closed", ref: ask, told: true }]);
  const held = comments.parseComments(w.textAt(PAGE)).threads.find((each) => each.id === thread);
  assert.deepEqual(held.events.map((event) => [event.kind, event.author, event.text]).at(-1), ["comment", "@nora", "Closed this ask: Not needed now"]);
  assert.equal(queued(w, key), 0);
  assert.deepEqual(receipts(w).map((each) => [each.by, each.for_whom, each.kind, each.line_at]), [["unora", "atlas", "close", null]]);
});

test("a bot closing its own ask on a page keeps its reason, though its reply there ends the ask by itself", async () => {
  const w = await world();
  const { ask } = await askOnPage(w);
  const answer = await w.closeAs("nora", "atlas", { asks: [ask], reason: "Found it myself" });
  assert.deepEqual(answer.results?.map((each) => each.outcome), ["closed"], JSON.stringify(answer));
  assert.deepEqual(receipts(w).map((each) => [each.by, each.for_whom, each.kind, each.reason]), [["atlas", null, "close", "Found it myself"]]);
});

test("a line of a page is closed by its receipt alone, and only by someone who may edit the page", async () => {
  const w = await world();
  const noteId = await w.put(PAGE, "# Plan\n\n@atlas check this\n");
  const ask = refAt(w, obligations(w.team.sql).open({ source: "comment", noteId, thread: "labc", owedBy: "atlas", at: 5 }));
  const before = w.textAt(PAGE);
  // Nothing is written in the page, so no save refuses them: the act's own check does, whoever calls it.
  const refused = await w.closeDirect("lee", { asks: [ask], reason: "Old" });
  assert.deepEqual(refused.results.map((each) => [each.outcome, each.problem]), [["refused", "You can read this note but not change it, so you can't close its asks."]]);
  assert.deepEqual(receipts(w), []);
  const answer = await close(w, "kim", [ask]);
  assert.deepEqual(answer.results, [{ ask, outcome: "closed", ref: ask, told: false }]);
  assert.equal(w.textAt(PAGE), before);
});

test("a review and a project's pinned step are refused, and say what clears them", async () => {
  const w = await world();
  const noteId = await w.put(PAGE, "# Plan\n");
  const owed = obligations(w.team.sql);
  const review = refAt(w, owed.open({ source: "review", noteId, thread: "r", owedBy: "pos-1", at: 5 }));
  const step = refAt(w, owed.open({ source: "comment", noteId, thread: "lifecycle:SUPA-1:3", owedBy: "atlas", at: 5 }));
  const answer = await close(w, "nora", [review, step]);
  assert.deepEqual(answer.results.map((each) => each.outcome), ["refused", "refused"]);
  assert.match(answer.results[0].problem, /needs a decision/);
  assert.match(answer.results[1].problem, /next step/);
  assert.deepEqual(receipts(w), []);
});

test("an ask in a note they may not see answers as one that is not there", async () => {
  const w = await world();
  await w.put(HUSH, mailNote("Quiet", [{ at: ago(9), from: "atlas", to: "birch", text: "[topic: Hush] Ok?", mailKind: "ask" }]));
  const hidden = refAt(w, obligations(w.team.sql).open({ source: "mail", noteId: w.idAt(HUSH), thread: threadOf(w, HUSH).id, owedBy: "birch", at: 5 }));
  const [there, missing, wait] = (await close(w, "kim", [hidden, "ob-999", waitOf(w, HUSH)])).results;
  for (const each of [there, wait]) assert.deepEqual({ ...each, ask: null }, { ...missing, ask: null });
  assert.deepEqual(receipts(w), []);
});

test("a bot closes its own ask and anybody else's, signed as itself and never as another bot", async () => {
  const w = await world();
  await askNora(w);
  const answer = await w.closeAs("nora", "birch", { asks: [waitOf(w, PAIR)], reason: "Already paid", acting: { power: "obligations" } });
  assert.deepEqual(answer.results?.map((each) => [each.outcome, each.told]), [["closed", true]], JSON.stringify(answer));
  const line = w.lines(PAIR).at(-1);
  assert.deepEqual([line.from, line.mailKind, line.text], ["birch", "close", "Already paid"]);
  assert.deepEqual(receipts(w).map((each) => [each.by, each.for_whom, each.power, each.reason, each.line_at]), [["birch", "unora", "obligations", "Already paid", Date.parse(line.at)]]);
  // A name this connection is not bound as signs nothing.
  const other = await world();
  await askNora(other);
  const posed = await other.closeAs("nora", "birch", { asks: [waitOf(other, PAIR)], reason: "Mine", acting: { bot: "atlas" } });
  assert.ok(posed.problem);
  assert.deepEqual(receipts(other), []);
});

test("manage asks closes them through the same act, signed as the bot whose login it is", async () => {
  const w = await world();
  await askNora(w);
  await w.bind("nora", "birch");
  const close = (extra) => w.tool("noraAi", "manage", { action: "asks", args: { op: "close", asks: [waitOf(w, PAIR)], reason: "Already paid", ...extra } });
  const posed = await close({ from: "atlas" });
  assert.match(posed.text, /bot/, "a login says only the bots it is");
  const unsaid = await close({ reason: " " });
  assert.deepEqual([posed.isError, unsaid.isError], [true, true]);
  assert.match(unsaid.text, /why/i, "a close says why");
  assert.deepEqual(receipts(w), []);
  const answer = await close({});
  assert.equal(answer.isError, false, answer.text);
  assert.match(answer.text, /"outcome":"closed"/);
  const line = w.lines(PAIR).at(-1);
  assert.deepEqual([line.from, line.mailKind, line.text], ["birch", "close", "Already paid"]);
});

test("manage asks opens one again for the bot that asked: whoever it was on is asked again, and the bot that closed it is woken", async () => {
  const w = await world();
  await askNora(w);
  const { results } = await w.closeAs("nora", "birch", { asks: [waitOf(w, PAIR)], reason: "Already paid" });
  assert.equal(results[0].outcome, "closed", JSON.stringify(results));
  const woken = wakes(w);
  await w.bind("kim", "atlas");
  const reopen = (extra) => w.tool("kimAi", "manage", { action: "asks", args: { op: "reopen", asks: [results[0].ref], reason: "The invoice came back", ...extra } });
  assert.equal((await reopen({ from: "birch" })).isError, true, "a login says only the bots it is");
  assert.equal(threadOf(w, PAIR).state, "closed");
  const answer = await reopen({});
  assert.equal(answer.isError, false, answer.text);
  assert.match(answer.text, /"outcome":"reopened"/);
  const line = w.lines(PAIR).at(-1);
  assert.deepEqual([line.from, line.to, line.text], ["atlas", "role:pos-1", "Opened this ask again: The invoice came back"]);
  assert.deepEqual([threadOf(w, PAIR).state, threadOf(w, PAIR).waitingOn], ["waiting", "role:pos-1"]);
  assert.deepEqual(woken.map((each) => [each.bot, each.from]), [["birch", "atlas"]]);
});

test("a person's own AI app bound to no bot closes one, with what it used on its line", async () => {
  const w = await world();
  await askNora(w);
  const woken = wakes(w);
  const answer = await w.tool("noraAi", "manage", { action: "asks", args: { op: "close", asks: [waitOf(w, PAIR)], reason: "Already paid" } });
  assert.match(answer.text, /"outcome":"closed"/, answer.text);
  const line = w.lines(PAIR).at(-1);
  assert.deepEqual([line.mailKind, line.text], ["close", "Already paid"]);
  assert.equal(threadOf(w, PAIR).state, "closed");
  assert.deepEqual(receipts(w).map((each) => [each.by, each.signed]), [["unora", "@nora"]]);
  assert.deepEqual(woken.map((each) => each.bot), ["atlas"]);
});

test("a rule closes nothing on its caller's word", async () => {
  const w = await world();
  await askNora(w);
  const answer = await w.closeAs("nora", "birch", { asks: [waitOf(w, PAIR)], reason: "By rule", acting: { rule: "rules/spend.md", ruleName: "Spend" } });
  assert.deepEqual(answer.results.map((each) => [each.outcome, each.problem]), [["refused", "That rule doesn't close this ask."]]);
  assert.deepEqual(receipts(w), []);
});

test("a reason is one short line, and nobody says who is acting in the body", async () => {
  const w = await world();
  await askNora(w);
  const ask = waitOf(w, PAIR);
  for (const fields of [{ asks: [ask], reason: " " }, { asks: [ask] }, { asks: [ask], reason: "a\nb" }, { asks: [ask], reason: "x".repeat(201) }, { asks: [], reason: "Old" }, { asks: Array(51).fill(ask), reason: "Old" }, { asks: [ask], reason: "Old", acting: { bot: "atlas" } }]) {
    assert.equal((await w.act("nora", { closeAsks: fields })).status, 400, JSON.stringify(fields).slice(0, 80));
  }
  assert.equal((await w.act("noraAi", { closeAsks: { asks: [ask], reason: "Old" } })).status, 403);
  assert.deepEqual(receipts(w), []);
});

test("an ask is answered where it sits, in mail and on a page, and is settled as a reply", async () => {
  const w = await world();
  await askNora(w);
  const ask = waitOf(w, PAIR);
  const answer = await w.act("nora", { answerAsk: { ask, text: "Yes, up to 200" } });
  assert.deepEqual(answer.results?.map((each) => each.outcome), ["closed"], JSON.stringify(answer));
  assert.deepEqual([w.lines(PAIR).at(-1).to, w.lines(PAIR).at(-1).text], ["role:pos-2", "Yes, up to 200"]);
  assert.notEqual(threadOf(w, PAIR).waitingOn, "role:pos-1");
  const { ask: page } = await askOnPage(w);
  await w.act("nora", { answerAsk: { ask: page, text: "It ships Friday" } });
  assert.match(w.textAt(PAGE), /It ships Friday/);
  assert.deepEqual(receipts(w).map((each) => [each.kind, each.reason, each.for_whom]), [["reply", null, null], ["reply", null, "atlas"]]);
  // A page's own line has no comment to answer in.
  const at = Date.parse(ago(5));
  const id = obligations(w.team.sql).open({ source: "comment", noteId: w.idAt(PAGE), thread: "assignee", owedBy: "atlas", at });
  const onPage = (await w.act("nora", { answerAsk: { ask: refAt(w, id), text: "Yes" } })).results[0];
  assert.deepEqual([onPage.outcome, onPage.problem], ["refused", "Answer this one on its page."]);
});

test("an ask closed in a thread that still waits on somebody leaves the list, and is back when it is asked again or opened again", async () => {
  const w = await world();
  await askNora(w);
  const thread = threadOf(w, PAIR);
  obligations(w.team.sql).open({ source: "mail", noteId: w.idAt(PAIR), thread: thread.id, owedBy: "birch", at: Date.parse(thread.at) });
  const listed = async () => (await w.page("nora", { ask: "asks" })).you.map((each) => each.ask);
  const ask = waitOf(w, PAIR);
  assert.deepEqual(await listed(), [ask]);
  // Birch's own ask there, settled, hides nothing of Nora's.
  const birchs = w.team.sql.exec("SELECT rowid AS ref FROM ws_obligations WHERE owed_by = 'birch'").toArray()[0].ref;
  await w.act("kim", { closeAsks: { asks: [`ob-${birchs}`], reason: "Off this" } });
  assert.deepEqual(await listed(), [ask]);
  w.team.sql.exec("UPDATE ws_obligations SET receipt = NULL WHERE owed_by = 'birch'");
  const [closed] = (await close(w, "nora", [ask])).results;
  assert.equal(threadOf(w, PAIR).state, "waiting");
  assert.deepEqual(await listed(), []);
  assert.equal((await w.page("nora", { ask: "asks" })).counts.you, 0);
  // Opened again it is its obligation; settled again and asked anew, the newer ask is there.
  const kept = w.team.sql.exec("SELECT receipt FROM ws_obligations WHERE rowid = ?", Number(closed.ref.slice(3))).toArray()[0].receipt;
  w.team.sql.exec("UPDATE ws_obligations SET receipt = NULL WHERE rowid = ?", Number(closed.ref.slice(3)));
  assert.deepEqual(await listed(), [closed.ref]);
  w.team.sql.exec("UPDATE ws_obligations SET receipt = ? WHERE rowid = ?", kept, Number(closed.ref.slice(3)));
  w.team.sql.exec("UPDATE ws_mail_threads SET since = since + 60000 WHERE id = ?", ask.slice(5));
  assert.deepEqual(await listed(), [ask]);
});

test("a thread is offered to close to whoever may edit its note, and to nobody once it is closed", async () => {
  const w = await world();
  await askNora(w);
  const may = async (who) => (await w.page(who, { ask: "thread", thread: waitOf(w, PAIR).slice(5) })).thread.may_close;
  assert.deepEqual([await may("nora"), await may("kim"), await may("lee")], [true, true, false]);
  await close(w, "kim", [waitOf(w, PAIR)]);
  assert.equal(await may("nora"), false);
});

test("a reached lead resolves the same waiting turn once, with their own signature", async () => {
  const w = await world();
  w.env.CONTEXT_FOUR_MESSAGES = "on";
  const { seedSeats } = await import("./orgSeats.mjs");
  const chair = (id, kind, actor, parent, title) => ({ id, kind, actor, parent, title, areas: [], path: `organization/positions/${title}/about.md` });
  seedSeats(w.team.sql, [chair("pos-1", "human", "unora", null, "founder"), chair("pos-2", "bot", "atlas", null, "builder"), chair("pos-3", "bot", "birch", "pos-1", "reviewer")]);
  await w.put(HUSH, mailNote("Quiet", [{ at: ago(1500), from: "atlas", to: "birch", text: "[topic: Launch] Ready?", mailKind: "ask" }]));
  const ask = waitOf(w, HUSH);
  const done = await close(w, "nora", [ask], "Shipped");
  assert.equal(done.results[0].outcome, "closed", JSON.stringify(done));
  assert.equal(threadOf(w, HUSH).state, "closed");
  assert.equal((await close(w, "nora", [ask])).results[0].outcome, "already");
  assert.deepEqual(receipts(w).map(r => [r.by, r.for_whom, r.reason]), [["unora", "birch", "Shipped"]]);
});

test("a lead cannot close a newer turn or the other recipients' turns", async () => {
  const { resolutionOf } = await import("../src/tools/notes/fourMessages.js");
  const at = ago(1500);
  const events = mail.parseMail(mailNote("Quiet", [{ at, from: "atlas", to: "birch", text: "[topic: Launch] Ready?", mailKind: "ask" }])).events;
  const [thread] = threads.threadsOf(events);
  const turn = { waitOnly: true, who: thread.waitingOn, since: Date.parse(thread.since) };
  assert.equal(resolutionOf(events, HUSH, thread.id, turn).mailKind, "close");
  assert.ok(resolutionOf(events, HUSH, thread.id, { ...turn, since: turn.since - 1 }).error);
  assert.ok(resolutionOf(events, HUSH, thread.id, { ...turn, who: "atlas" }).error);
  const group = events.map(event => event.at === at ? { ...event, also: ["oak"] } : event);
  assert.equal(resolutionOf(group, HUSH, thread.id, turn).mailKind, "ack");
  assert.equal(resolutionOf(group, HUSH, thread.id, { ...turn, waitOnly: false }).mailKind, "close");
});
