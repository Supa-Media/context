/**
 * Opening a closed ask again (`src/asks/reopenAsks.js`, `src/workspaceStore/asks/reopenAsks.js`, SUPA-292), against real
 * workspace objects and the gateway's own session, store and mail tool (`mailActWorld.mjs`). Invented people, bots and
 * mail only.
 *
 * ## Sabotage record
 *
 * Each was applied, run, seen to fail the named case, and reverted:
 *  1. `mayEdit` not asked in `refusalOf` → "attack: a reader who may not edit reopens nothing";
 *  2. an answered ask let through `refusalOf` → "what was answered, reviewed or is a project's own step";
 *  3. `opened_at` not put back in `reopenOne` → "an ask between two bots";
 *  4. `reopened_at` not asked in `obligations.js` `open` → "an ask closed for the reader is put back as it was";
 *  5. nothing put back in the queue (`putWaiting`) → "an ask on a page";
 *  6. the closer not woken → "the bot that asked opens it again";
 *  7. every ask of a thread written as its first → "several at once";
 *  8. the line refused by an unknown position not sent to everyone → "an ask to a position the org chart no longer has";
 *  9. an ask not let ride in `moreMail` (`tools/notes/moreLines.js`) → "thirty closed together open together";
 * 10. `sends` left out of `mailGuard` (`tools/notes/mailGuard.js`) → the same, where nora still writes to them;
 * 11. `SETTLES` not asked in `mailBotGroup.js` → "a bot outside a group";
 * 12. `settles` not passed to `mailGuard` → "someone who wrote twenty lines this hour";
 * 13. `readOnlyFor` left out of either act → "a bot that may only read".
 * 14. `SETTLES` not asked where a group's line names its reader (`mailBotGroup.js`) → "an ask in a group to a position";
 * 15. `SAY.left` taken out of `unreached` → "an ask whose reader is nobody left".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import mail from "../../../packages/shared/src/mail.cjs";
import comments from "../../../packages/shared/src/comments.cjs";
import threads from "../../../packages/shared/src/texShared/mailThreads.cjs";
import { reopenAsks } from "../src/asks/reopenAsks.js";
import { groupNoteText } from "../src/mail/botGroups.js";
import { mailGuard } from "../src/tools/notes/mailGuard.js";
import { obligations } from "../src/workspaceStore/obligations.js";
import { actWorld, mailNote } from "./mailActWorld.mjs";

const PAIR = "inbox/mail/direct/pos-1--pos-2.md";
const BOTS = "inbox/mail/direct/bot-atlas--bot-birch.md";
const HUSH = "inbox/mail/direct/bot-atlas--bot-hush.md";
const PAGE = "areas/launch/plan.md";
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const threadOf = (w, path, index = 0) => threads.threadsOf(mail.parseMail(w.textAt(path)).events)[index];
const waitOf = (w, path, index = 0) => `wait-${w.idAt(path)}:${threadOf(w, path, index).id}`;
const rows = (w) => w.team.sql.exec("SELECT 'ob-' || rowid AS ask, * FROM ws_obligations ORDER BY rowid").toArray();
const receipts = (w) => w.team.sql.exec("SELECT * FROM ws_obligation_receipts").toArray();
const refAt = (w, id) => rows(w).find((row) => row.id === id).ask;

async function world() {
  const w = await actWorld();
  await w.put("areas/about.md", "---\nrole: areas\n---\n\n# Areas\n");
  return w;
}
function wakes(w) {
  const woken = [];
  const wake = w.team.botMail.wake;
  w.team.botMail.wake = (bot, message) => (woken.push(bot), wake(bot, message));
  return woken;
}
const askNora = (w, more = []) => w.put(PAIR, mailNote("Founder and Builder", [{ at: ago(200), from: "atlas", to: "role:pos-1", text: "[topic: Budget] Can I spend it?", mailKind: "ask" }, ...more]));
const close = (w, who, asks) => w.page(who, { closeAsks: { asks, reason: "Stale" } });
const reopen = (w, who, asks, reason) => w.page(who, { reopen: asks, ...(reason === undefined ? {} : { reason }) });
const asksOf = async (w, who) => (await w.page(who, { ask: "asks" })).you;
const closedOf = async (w, who) => (await w.page(who, { ask: "closed" })).closed;

test("an ask closed for the reader is put back as it was: in Asks with its own time, its thread waiting on them, one line saying so", async () => {
  const w = await world();
  await askNora(w);
  const [before] = await asksOf(w, "nora");
  const [{ ref }] = (await close(w, "kim", [before.ask])).results;
  assert.deepEqual(await asksOf(w, "nora"), []);
  const answer = await reopen(w, "nora", [ref], "I want to answer this");
  assert.deepEqual(answer.results, [{ ask: ref, outcome: "reopened", ref, told: true }], JSON.stringify(answer));
  const [after] = await asksOf(w, "nora");
  // The last word is now that it was opened again, so the row says no question until somebody asks one.
  const { excerpt, ...asked } = before;
  assert.equal(excerpt, "Can I spend it?");
  // Reopening replaces the temporary wait reference with the stored obligation.
  // Both views must use the current reference and preserve the original request.
  assert.equal(before.interaction.id, before.ask);
  assert.equal(after.interaction.id, after.ask);
  assert.equal(after.interaction.body, "Can I spend it?");
  assert.deepEqual(after, { ...asked, ask: after.ask, interaction: { ...asked.interaction, id: after.ask } });
  const line = w.lines(PAIR).at(-1);
  assert.deepEqual([line.from, line.to, line.mailKind, line.text], ["@nora", "role:pos-1", "ask", "Opened this ask again: I want to answer this"]);
  assert.deepEqual([threadOf(w, PAIR).state, threadOf(w, PAIR).waitingOn], ["waiting", "role:pos-1"]);
  assert.deepEqual(receipts(w), []);
  const [row] = await closedOf(w, "nora");
  assert.deepEqual([row.ask, row.closed_by, row.reason, row.reopened], [ref, "@kim", "Stale", { by: "@nora", reason: "I want to answer this" }]);
  // The line that said so, read again as mail lines are, is not a newer ask.
  obligations(w.team.sql).open({ source: "mail", noteId: w.idAt(PAIR), thread: threadOf(w, PAIR).id, position: "pos-1", owedBy: "unora", at: Date.parse(line.at) });
  assert.equal((await asksOf(w, "nora"))[0].since, before.since);
  assert.notEqual(rows(w)[0].reopened_at, null);
  // A second press writes nothing.
  assert.deepEqual((await reopen(w, "nora", [ref])).results.map((each) => each.outcome), ["already"]);
  assert.equal(w.lines(PAIR).length, 3);
  // Her answer then clears it, as it would have.
  await w.page("nora", { answerAsk: { ask: ref, text: "Yes." } });
  assert.deepEqual([await asksOf(w, "nora"), await closedOf(w, "nora")], [[], []]);
  // A newer ask in that thread is a new one, which a rule may close again.
  const next = Date.now() + 60_000;
  obligations(w.team.sql).open({ source: "mail", noteId: w.idAt(PAIR), thread: threadOf(w, PAIR).id, position: "pos-1", owedBy: "unora", at: next });
  assert.deepEqual([rows(w)[0].opened_at, rows(w)[0].reopened_at], [next, null]);
});

test("an ask to a position the org chart no longer has is still opened again, on whoever it was on", async () => {
  const w = await world();
  await askNora(w);
  const [before] = await asksOf(w, "nora");
  // Its obligation names her, so it is hers whatever becomes of the position.
  obligations(w.team.sql).open({ source: "mail", noteId: w.idAt(PAIR), thread: threadOf(w, PAIR).id, position: "pos-1", owedBy: "unora", at: Date.parse(before.since) });
  const [ask] = await asksOf(w, "nora");
  const [{ ref }] = (await close(w, "kim", [ask.ask])).results;
  await w.put("organization/positions/founder/about.md", "---\nstatus: retired\n---\n\n# Founder\n");
  const answer = await reopen(w, "nora", [ref], "Still mine");
  assert.deepEqual(answer.results?.map((each) => [each.outcome, each.problem]), [["reopened", undefined]], JSON.stringify(answer));
  const line = w.lines(PAIR).at(-1);
  assert.deepEqual([line.to, line.text], ["everyone", "Opened this ask again: Still mine"]);
  assert.deepEqual((await asksOf(w, "nora")).map((each) => each.since), [before.since]);
});

test("the bot that asked opens it again: whoever closed it is woken, and the reader sees who pushed back and why", async () => {
  const w = await world();
  await askNora(w);
  const [ask] = await asksOf(w, "nora");
  const [{ ref }] = (await w.closeAs("nora", "birch", { asks: [ask.ask], reason: "Old" })).results;
  const woken = wakes(w);
  const answer = await w.closeAs("nora", "atlas", { asks: [ref], reason: "I still need a yes" }, reopenAsks);
  assert.deepEqual(answer.results?.map((each) => [each.outcome, each.told]), [["reopened", false]], JSON.stringify(answer));
  assert.deepEqual(woken, ["birch"]);
  assert.equal(w.lines(PAIR).at(-1).from, "atlas");
  assert.deepEqual([threadOf(w, PAIR).state, threadOf(w, PAIR).waitingOn], ["waiting", "role:pos-1"]);
  const [row] = await closedOf(w, "nora");
  assert.deepEqual([row.closed_by, row.reopened], ["birch", { by: "atlas", reason: "I still need a yes" }]);
  assert.equal((await asksOf(w, "nora"))[0].since, ask.since);
  // Signed as a bot this connection is not, it opens nothing.
  await close(w, "kim", [ref]);
  assert.ok((await w.closeAs("nora", "atlas", { asks: [ref], acting: { bot: "linus" } }, reopenAsks)).problem);
  assert.deepEqual(await asksOf(w, "nora"), []);
});

test("an ask between two bots goes back in the queue of the bot it is on", async () => {
  const w = await world();
  const queue = () => w.team.sql.exec("SELECT bot FROM ws_bot_asks WHERE kind = 'mail' AND ask = 1").toArray().map((row) => row.bot);
  const id = obligations(w.team.sql).open({ source: "mail", noteId: w.idAt(BOTS), thread: threadOf(w, BOTS).id, owedBy: "birch", at: Date.parse(threadOf(w, BOTS).at) });
  await close(w, "nora", [refAt(w, id)]);
  assert.deepEqual(queue(), []);
  const answer = await reopen(w, "nora", [refAt(w, id)]);
  assert.deepEqual(answer.results.map((each) => each.outcome), ["reopened"], JSON.stringify(answer));
  assert.deepEqual(queue(), ["birch"]);
  assert.deepEqual([threadOf(w, BOTS).waitingOn, w.lines(BOTS).at(-1).text], ["birch", "Opened this ask again."]);
  assert.deepEqual(rows(w).map((row) => [row.owed_by, row.opened_at, row.receipt]), [["birch", Date.parse(threadOf(w, BOTS).at), null]]);
});

test("a thread closed with a plain close line, with no obligation, comes back the same way", async () => {
  const w = await world();
  await askNora(w);
  const [before] = await asksOf(w, "nora");
  await w.page("kim", { close: before.thread });
  const [row] = await closedOf(w, "nora");
  assert.equal(row.ask, before.ask);
  const answer = await reopen(w, "nora", [row.ask]);
  assert.equal(answer.results[0].outcome, "reopened", JSON.stringify(answer));
  const [after] = await asksOf(w, "nora");
  assert.deepEqual([after.thread, after.since, after.waiting_on], [before.thread, before.since, "pos-1"]);
  assert.deepEqual((await closedOf(w, "nora")).map((each) => [each.ask, each.closed_by, each.reopened]), [[after.ask, "@kim", { by: "@nora", reason: null }]]);
});

test("an ask on a page: a comment is answered where it is and goes back in the bot's queue; a line of it writes nothing and keeps its due time", async () => {
  const w = await world();
  const text = "# Plan\n\nShip the page.\n";
  const added = comments.addThread(text, { quote: "Ship the page.", author: "@kim", body: "@atlas check this by tomorrow 3 PM", at: ago(10) });
  const noteId = await w.put(PAGE, comments.applyChanges(text, added.changes));
  w.team.onTreeChange({ paths: [PAGE] });
  await new Promise((resolve) => setTimeout(resolve, 5));
  const [before] = rows(w);
  await close(w, "nora", [before.ask]);
  await reopen(w, "nora", [before.ask], "Still needed");
  const held = comments.parseComments(w.textAt(PAGE)).threads.find((each) => each.id === added.id);
  assert.equal(held.events.at(-1).text, "Opened this ask again: Still needed");
  assert.deepEqual(w.team.sql.exec("SELECT bot FROM ws_bot_asks WHERE thread_key = ?", before.thread).toArray().map((row) => row.bot), ["atlas"]);
  const [after] = rows(w);
  assert.deepEqual([after.receipt, after.opened_at, after.due_at], [null, before.opened_at, before.due_at]);

  const due = Date.now() + 1000;
  const id = obligations(w.team.sql).open({ source: "comment", noteId, thread: "labc", owedBy: "atlas", at: 5, due });
  const page = w.textAt(PAGE);
  await close(w, "nora", [refAt(w, id)]);
  assert.deepEqual((await reopen(w, "nora", [refAt(w, id)])).results.map((each) => [each.outcome, each.told]), [["reopened", false]]);
  assert.equal(w.textAt(PAGE), page);
  assert.deepEqual(rows(w).filter((row) => row.id === id).map((row) => [row.receipt, row.opened_at, row.due_at]), [[null, 5, due]]);
});

test("several at once: one line opens a thread two asks share, and a bad one never fails the rest", async () => {
  const w = await world();
  await askNora(w);
  const [ask] = await asksOf(w, "nora");
  const other = obligations(w.team.sql).open({ source: "mail", noteId: w.idAt(PAIR), thread: threadOf(w, PAIR).id, owedBy: "birch", at: Date.parse(threadOf(w, PAIR).at) });
  const refs = (await close(w, "nora", [ask.ask, refAt(w, other)])).results.map((each) => each.ref);
  const answer = await reopen(w, "nora", [refs[0], "ob-999", refs[1], "junk"]);
  assert.deepEqual(answer.results.map((each) => each.outcome), ["reopened", "refused", "reopened", "refused"], JSON.stringify(answer));
  assert.deepEqual(w.lines(PAIR).slice(-2).map((line) => line.mailKind), ["ask", "ack"]);
  assert.equal(threadOf(w, PAIR).waitingOn, "role:pos-1");
  assert.deepEqual(rows(w).map((row) => row.receipt), [null, null]);
});

test("attack: a reader who may not edit reopens nothing, and an ask they may not see answers as a missing one", async () => {
  const w = await world();
  await askNora(w);
  const [ask] = await asksOf(w, "nora");
  const [{ ref }] = (await close(w, "nora", [ask.ask])).results;
  const before = w.textAt(PAIR);
  assert.equal((await reopen(w, "lee", [ref])).status, 403);
  // Past the route's own check, the act's own says no, whoever calls it.
  const refused = await w.closeDirect("lee", { asks: [ref] }, reopenAsks);
  assert.deepEqual(refused.results.map((each) => [each.outcome, each.problem]), [["refused", "You can read this note but not change it, so you can't reopen its asks."]]);
  assert.equal(w.textAt(PAIR), before);
  await w.put(HUSH, mailNote("Quiet", [{ at: ago(9), from: "atlas", to: "birch", text: "[topic: Hush] Ok?", mailKind: "ask" }]));
  const hidden = obligations(w.team.sql).open({ source: "mail", noteId: w.idAt(HUSH), thread: threadOf(w, HUSH).id, owedBy: "birch", at: 5 });
  await close(w, "nora", [refAt(w, hidden)]);
  const kept = receipts(w).length;
  const [there, missing, wait] = (await reopen(w, "kim", [refAt(w, hidden), "ob-999", waitOf(w, HUSH)])).results;
  for (const each of [there, wait]) assert.deepEqual({ ...each, ask: null }, { ...missing, ask: null });
  assert.equal(receipts(w).length, kept);
  // The route is the app's own, and the body never says who is acting.
  assert.equal((await w.page("noraAi", { reopen: [ref] })).status, 403);
  for (const body of [{ reopen: ref }, { reopen: [] }, { reopen: [ref], reason: "a\nb" }, { reopen: [ref], reason: "x".repeat(201) }, { reopen: [ref], by: "ukim" }, { reopen: Array(51).fill(ref) }]) assert.equal((await w.page("nora", body)).status, 400, JSON.stringify(body).slice(0, 60));
  assert.equal(receipts(w).length, kept);
});

test("what was answered, reviewed or is a project's own step is not opened again", async () => {
  const w = await world();
  await askNora(w);
  const [ask] = await asksOf(w, "nora");
  const [{ ref }] = (await w.page("nora", { answerAsk: { ask: ask.ask, text: "Yes." } })).results;
  const noteId = await w.put(PAGE, "# Plan\n");
  const owed = obligations(w.team.sql);
  const review = owed.open({ source: "review", noteId, thread: "r", owedBy: "pos-1", at: 5 });
  owed.settle(review, { by: "pos-1", kind: "decide", at: 6 });
  const step = owed.open({ source: "comment", noteId, thread: "lifecycle:SUPA-1:3", owedBy: "atlas", at: 5 });
  owed.settle(step, { by: "note", kind: "resolve", at: 6 });
  const kept = receipts(w).length;
  const { results } = await reopen(w, "nora", [ref, refAt(w, review), refAt(w, step)]);
  assert.deepEqual(results.map((each) => each.outcome), ["refused", "refused", "refused"]);
  assert.match(results[0].problem, /answered/);
  assert.equal(receipts(w).length, kept);
});

test("thirty closed together open together: one save, each thread waiting again, the asker woken once, and the reader still free to write", async () => {
  const w = await world();
  const lines = Array.from({ length: 30 }, (_, index) => ({ at: ago(100 - index), from: "atlas", to: "role:pos-1", text: `[topic: Item ${index}] Ok?`, mailKind: "ask" }));
  await w.put(PAIR, mailNote("Founder and Builder", lines));
  const before = (await asksOf(w, "nora")).map((each) => each.since).sort();
  const refs = (await close(w, "nora", lines.map((_, index) => waitOf(w, PAIR, index)))).results.map((each) => each.ref);
  const woken = wakes(w);
  let saved = 0;
  const put = w.team.objects.put.bind(w.team.objects);
  w.team.objects.put = (key, ...rest) => (key === `notes/${w.idAt(PAIR)}.md` && (saved += 1), put(key, ...rest));
  const answer = await reopen(w, "kim", refs, "Too soon");
  assert.deepEqual([...new Set(answer.results.map((each) => `${each.outcome} ${each.told}`))], ["reopened true"], JSON.stringify(answer.results.find((each) => each.problem)));
  assert.deepEqual([saved, woken], [1, ["atlas"]]);
  assert.deepEqual([...new Set(threads.threadsOf(mail.parseMail(w.textAt(PAIR)).events).map((each) => `${each.state} ${each.waitingOn}`))], ["waiting role:pos-1"]);
  assert.deepEqual((await asksOf(w, "nora")).map((each) => each.since).sort(), before);
  assert.deepEqual(receipts(w), []);
  // Thirty lines of one save are one message to the limit on how many go to one reader in an hour.
  const { events } = mail.parseMail(w.textAt(PAIR));
  assert.equal(mailGuard({ events, from: "@kim", to: "role:pos-1", mailKind: "note", role: null, now: Date.now() }), null);
  // Twenty sent one by one still reach it.
  const sent = events.slice(-20).map((event, index) => ({ ...event, at: new Date(Date.now() - 1000 * (20 - index)).toISOString() }));
  assert.match(mailGuard({ events: sent, from: "@kim", to: "role:pos-1", mailKind: "note", role: null, now: Date.now() }), /in the last hour/);
});

test("a bot outside a group whose note it may edit closes an ask there and opens it again; its ordinary mail there is still refused", async () => {
  const w = await world();
  const path = "inbox/mail/groups/launch.md";
  await w.put("bots/nora/cedar/about.md", "---\nholder: Cedar\nkind: agent\nbot: cedar\nbelongs_to: \"@nora\"\nreach: webhook\n---\n\n# Cedar\n");
  await w.put(path, groupNoteText({ id: "g_launch", name: "Launch", members: ["atlas", "cedar"] }) + mailNote("x", [{ at: ago(9), from: "atlas", to: "cedar", text: "[topic: Day] Friday?", mailKind: "ask" }]).slice("# x\n".length));
  const [{ outcome, ref, problem }] = (await w.closeAs("nora", "birch", { asks: [waitOf(w, path)], reason: "Settled in a call" })).results;
  assert.deepEqual([outcome, problem], ["closed", undefined]);
  assert.equal(threadOf(w, path).state, "closed");
  const again = await w.closeAs("nora", "birch", { asks: [ref], reason: "It was not" }, reopenAsks);
  assert.deepEqual(again.results.map((each) => [each.outcome, each.problem]), [["reopened", undefined]]);
  assert.deepEqual([threadOf(w, path).state, threadOf(w, path).waitingOn], ["waiting", "cedar"]);
  const count = w.lines(path).length;
  const said = await w.tool("noraAi", "write", { action: "mail", path, args: { text: "Hello", reply_to: threadOf(w, path).id, used: 0, as: "birch" } });
  assert.match(said.text, /not in this group/);
  assert.equal(w.lines(path).length, count);
});

test("an ask in a group to a position that is not one of its bots goes back on that position, and ordinary mail there still may not name it", async () => {
  const w = await world();
  const path = "inbox/mail/groups/launch.md";
  await w.put(path, groupNoteText({ id: "g_launch", name: "Launch", members: ["atlas", "birch"] }) + mailNote("x", [{ at: ago(9), from: "atlas", to: "role:pos-1", text: "[topic: Day] Friday?", mailKind: "ask" }]).slice("# x\n".length));
  const [{ ref }] = (await close(w, "nora", [waitOf(w, path)])).results;
  const again = await w.closeAs("nora", "atlas", { asks: [ref], reason: "I still need a day" }, reopenAsks);
  assert.deepEqual(again.results.map((each) => [each.outcome, each.problem]), [["reopened", undefined]]);
  assert.deepEqual([threadOf(w, path).state, threadOf(w, path).waitingOn], ["waiting", "role:pos-1"]);
  const said = await w.tool("noraAi", "write", { action: "mail", path, args: { text: "Hello", to: "role:pos-1", topic: "Hello", used: 0, as: "atlas" } });
  assert.match(said.text, /is not in this group/);
});

test("an ask whose reader is nobody left to write to is opened again for everyone in its conversation", async () => {
  for (const to of ["linus", "cedar", "role:launch"]) {
    const w = await world();
    await w.put("bots/nora/cedar/about.md", "---\nholder: Cedar\nkind: agent\nbot: cedar\nbelongs_to: \"@nora\"\nreach: webhook\n---\n\n# Cedar\n");
    await w.put(PAIR, mailNote("Founder and Builder", [{ at: ago(9), from: "atlas", to, text: "[topic: Day] Friday?", mailKind: "ask" }]));
    const [{ ref }] = (await w.closeAs("nora", "birch", { asks: [waitOf(w, PAIR)], reason: "Old" })).results;
    const again = await w.closeAs("nora", "atlas", { asks: [ref], reason: "I still need a day" }, reopenAsks);
    assert.deepEqual(again.results.map((each) => [each.outcome, each.problem]), [["reopened", undefined]], to);
    assert.deepEqual([w.lines(PAIR).at(-1).to, w.lines(PAIR).at(-1).text], ["everyone", "Opened this ask again: I still need a day"], to);
  }
});

test("a bot that may only read a note is told so, and whom to mail, for a close and a reopen", async () => {
  const w = await world();
  await askNora(w);
  const ask = waitOf(w, PAIR);
  const [closing] = (await w.closeAs("lee", "birch", { asks: [ask], reason: "Old" })).results;
  assert.equal(closing.problem, "You can read this note but not edit it, so you can't close its asks, and trying again won't change that. Mail atlas, who asked, and ask them to close it.");
  const [{ ref }] = (await close(w, "nora", [ask])).results;
  const [opening] = (await w.closeAs("lee", "birch", { asks: [ref] }, reopenAsks)).results;
  assert.match(opening.problem, /can't reopen its asks.*Mail atlas, who asked, and ask them to reopen it\.$/);
  assert.equal(threadOf(w, PAIR).state, "closed");
});

test("someone who wrote twenty lines this hour can still open an ask again", async () => {
  const w = await world();
  await askNora(w, Array.from({ length: 20 }, (_, index) => ({ at: ago(30 - index), from: "@kim", to: "role:pos-1", text: `[topic: Note ${index}] For you` })));
  const [{ ref }] = (await close(w, "kim", [waitOf(w, PAIR)])).results;
  assert.deepEqual((await reopen(w, "kim", [ref])).results.map((each) => [each.outcome, each.problem]), [["reopened", undefined]]);
});
