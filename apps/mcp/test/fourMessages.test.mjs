/**
 * Ask, Answer, Accept, Update (SUPA-493, `src/tools/notes/fourMessages.js`), through the gateway's own door and the app's
 * route over real workspace objects (`mailActWorld.mjs`). Nora is a person at pos-1, Atlas the bot at pos-2 and Birch
 * the bot at pos-3; Kim is a person with no position.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import mail from "../../../packages/shared/src/mail.cjs";
import threads from "../../../packages/shared/src/texShared/mailThreads.cjs";
import asksOfComments from "../../../packages/shared/src/commentAsks.cjs";
import { groupNoteText } from "../src/mail/botGroups.js";
import { actWorld } from "./mailActWorld.mjs";

const { isThanks } = asksOfComments;

const PAIR = "inbox/mail/direct/pos-1--pos-2.md";
const BOTS = "inbox/mail/direct/pos-2--pos-3.md";
const GROUP = "inbox/mail/groups/launch.md";
const ON = { settings: { CONTEXT_FOUR_MESSAGES: "on", CONTEXT_UNIFIED_INBOX: "on", CONTEXT_POSITION_ACTOR_LINKS: "on", CONTEXT_POSITION_NUMBERS: "on" } };

async function world(settings = ON) {
  const w = await actWorld(settings);
  // The areas folder, which is how the object finds the bots' cards.
  await w.put("areas/people/nora.md", '---\nkind: person\nhandle: "@nora"\n---\n# Nora\n');
  await w.bind("nora", "atlas");
  await w.bind("kim", "birch");
  const say = (who) => async (path, args) => await w.tool(who, "write", { action: "mail", path, context: "@team", args: { used: 0, ...args } });
  const thread = (path, id) => {
    const all = threads.threadsOf(mail.parseMail(w.textAt(path)).events, Date.now(), path);
    return id === undefined ? all.at(-1) : all.find((each) => each.id === id);
  };
  const stands = (path, id) => {
    const at = thread(path, id);
    return [at.state, at.waitingOn, at.answer];
  };
  return { ...w, atlas: say("noraAi"), birch: say("kimAi"), thread, stands };
}
const ok = (result) => assert.equal(result.isError, false, result.text);
const no = (result, words) => {
  assert.equal(result.isError, true, result.text);
  assert.match(result.text, words);
};

test("an answer from a bot goes to whoever asked, even sent to everyone, and stays theirs until they accept it", async () => {
  const w = await world();
  const { thread } = await w.act("nora", { start: { to: "pos-2", topic: "Budget", text: "Can you check it?" } });
  const id = thread.split(":")[1];
  assert.deepEqual(w.stands(PAIR), ["waiting", "role:pos-2", null]);
  ok(await w.atlas(PAIR, { text: "Checked. It adds up.", reply_to: id, to: "everyone" }));
  const line = w.lines(PAIR).at(-1);
  assert.deepEqual([line.to, line.answer, line.text], ["role:pos-1", "done", "[answer] Checked. It adds up."]);
  assert.deepEqual(w.stands(PAIR), ["waiting", "role:pos-1", "done"]);
  // Old, and nobody's clock: it is still there in a month.
  const later = threads.threadsOf(mail.parseMail(w.textAt(PAIR)).events, Date.now() + 30 * 86_400_000, PAIR).at(-1);
  assert.equal(later.state, "waiting");

  // What each side may do to end it, as the page offers it.
  const ends = async (who) => (await w.page(who, { ask: "thread", thread })).thread.ends;
  assert.equal(await ends("nora"), "accept");
  // The bot that answered can't close it.
  no(await w.atlas(PAIR, { close: id, reason: "done" }), /your answer is with @nora, who accepts it/);
  assert.equal(w.stands(PAIR)[0], "waiting");
  const done = await w.act("nora", { accept: { thread } });
  assert.equal(done.status, 200, JSON.stringify(done));
  assert.deepEqual(w.stands(PAIR), ["closed", null, null]);
  assert.equal(w.thread(PAIR).closedBy, "@nora");
});

test("a person's reply to an answer asks the same bot again, and plain thanks accepts it", async () => {
  const w = await world();
  const { thread } = await w.act("nora", { start: { to: "pos-2", topic: "Budget", text: "Can you check it?" } });
  const id = thread.split(":")[1];
  ok(await w.atlas(PAIR, { text: "Done.", reply_to: id, kind: "answer" }));
  await w.act("nora", { reply: { thread, text: "Thanks, but what about March?" } });
  assert.deepEqual([w.lines(PAIR).at(-1).mailKind, ...w.stands(PAIR)], ["ask", "waiting", "role:pos-2", null]);
  ok(await w.atlas(PAIR, { text: "March too.", reply_to: id, kind: "answer" }));
  await w.act("nora", { reply: { thread, text: "Perfect, thanks!" } });
  assert.deepEqual([w.lines(PAIR).at(-1).mailKind, w.stands(PAIR)[0]], ["close", "closed"]);
});

test("a close by the one asked is a can't with its reason, which the asker accepts", async () => {
  const w = await world();
  ok(await w.atlas("inbox/mail/direct", { to: "role:pos-3", kind: "ask", topic: "Review", text: "Review this?" }));
  const { id } = w.thread(BOTS);
  ok(await w.birch(BOTS, { close: id, reason: "no access to it" }));
  const line = w.lines(BOTS).at(-1);
  assert.deepEqual([line.mailKind, line.answer, line.to, line.text], ["note", "cant", "role:pos-2", "[answer: can't] no access to it"]);
  assert.deepEqual(w.stands(BOTS), ["waiting", "role:pos-2", "cant"]);
  no(await w.birch(BOTS, { kind: "accept", reply_to: id }), /your answer is with/);
  ok(await w.atlas(BOTS, { kind: "accept", reply_to: id }));
  assert.equal(w.stands(BOTS)[0], "closed");
});

test("a question back is an ask under the first, and its answer hands the first one back", async () => {
  const w = await world();
  ok(await w.atlas("inbox/mail/direct", { to: "role:pos-3", kind: "ask", topic: "Ship", text: "Ship it?" }));
  const { id } = w.thread(BOTS);
  ok(await w.birch(BOTS, { kind: "ask", reply_to: id, text: "Which version?" }));
  assert.deepEqual(w.stands(BOTS), ["waiting", "role:pos-2", null]);
  ok(await w.atlas(BOTS, { reply_to: id, text: "The second." }));
  assert.equal(w.lines(BOTS).at(-1).answer, "done");
  assert.deepEqual(w.stands(BOTS), ["waiting", "role:pos-3", null]);
  ok(await w.birch(BOTS, { reply_to: id, text: "Shipped." }));
  assert.deepEqual(w.stands(BOTS), ["waiting", "role:pos-2", "done"]);
});

test("whoever asked may take an ask back before its answer; nobody else ends it, and an update changes nothing", async () => {
  const w = await world();
  const { thread } = await w.act("nora", { start: { to: "pos-2", topic: "Budget", text: "Can you check it?" } });
  const id = thread.split(":")[1];
  assert.equal((await w.page("nora", { ask: "thread", thread })).thread.ends, "take_back");
  ok(await w.atlas(PAIR, { kind: "update", reply_to: id, text: "Halfway." }));
  assert.deepEqual([w.lines(PAIR).at(-1).mailKind, ...w.stands(PAIR)], ["ack", "waiting", "role:pos-2", null]);
  const kim = await w.act("kim", { close: thread });
  assert.deepEqual([kim.status, kim.problem], [403, "Only whoever asked can close this."]);
  assert.equal(w.stands(PAIR)[0], "waiting");
  await w.act("nora", { accept: { thread, text: "Found it myself" } });
  assert.deepEqual([w.lines(PAIR).at(-1).text, w.stands(PAIR)[0]], ["Taken back: Found it myself", "closed"]);
  no(await w.atlas(PAIR, { kind: "answer", reply_to: id, text: "Here it is." }), /nothing in this thread is waiting on you/);
});

test("in a group a tag asks one member, a bot or a person, and no tag is an update that wakes nobody", async () => {
  const w = await world();
  const chat = await w.put(GROUP, groupNoteText({ id: "g1", name: "Launch", members: ["@kim", "@nora", "atlas", "birch"] }));
  const made = await w.act("nora", { start: { chat, topic: "Plans", text: "We ship Friday." } });
  assert.equal(made.status, 200, JSON.stringify(made));
  assert.deepEqual([w.lines(GROUP)[0].to, w.stands(GROUP)[0]], ["everyone", "open"]);
  assert.deepEqual(await waits(w), []);
  const two = await w.act("nora", { start: { chat: made.chat, asks: ["atlas", "@kim"], topic: "Notes", text: "Write the notes?" } });
  assert.equal(two.status, 200, JSON.stringify(two));
  const [, first, second] = threads.threadsOf(mail.parseMail(w.textAt(GROUP)).events, Date.now(), GROUP);
  assert.deepEqual([first.topic, first.waitingOn, second.topic, second.waitingOn], ["Notes", "atlas", "Notes · @kim", "@kim"]);
  assert.deepEqual(await waits(w), [["atlas", null]]);
  ok(await w.atlas(GROUP, { reply_to: first.id, text: "Written." }));
  assert.deepEqual(w.stands(GROUP, first.id), ["waiting", "@nora", "done"]);
  const kim = await w.act("kim", { reply: { thread: `${w.idAt(GROUP)}:${second.id}`, text: "Mine too." } });
  assert.equal(kim.status, 200, JSON.stringify(kim));
  assert.deepEqual(w.stands(GROUP, second.id), ["waiting", "@nora", "done"]);
  // A bot tags a person the same way.
  ok(await w.atlas(GROUP, { to: "@nora", topic: "Date", text: "Is Friday final?" }));
  assert.deepEqual([w.lines(GROUP).at(-1).asks, ...w.stands(GROUP)], ["@nora", "waiting", "@nora", null]);
  // Everyone else's line in a thread that waits on nobody of theirs goes to who they replied to, or to nobody.
  await w.act("nora", { reply: { thread: made.thread, text: "Moved to Monday.", update: true } });
  assert.equal(w.lines(GROUP).at(-1).mailKind, "ack");
  await w.act("nora", { reply: { thread: made.thread, text: "Birch, can you?", to: "birch" } });
  assert.deepEqual(w.stands(GROUP, made.thread.split(":")[1]), ["waiting", "birch", null]);
});

/** What waits for a position or a bot in the workspace object: `[who, what it expects]`. */
const settle = () => new Promise((done) => setTimeout(done, 30));
const waits = async (w) => (await settle(), [
  ...w.team.sql.exec("SELECT position AS who, expects FROM ws_position_mail WHERE pending = 1 ORDER BY position").toArray(),
  ...w.team.sql.exec("SELECT bot AS who, expects FROM ws_bot_asks WHERE read_at IS NULL OR 1 ORDER BY bot").toArray(),
].map((row) => [row.who, row.expects]));

test("an answer waits for whoever asked, a bot too, until they accept it, and leaves whoever gave it", async () => {
  const w = await world();
  ok(await w.atlas("inbox/mail/direct", { to: "role:pos-3", kind: "ask", topic: "Review", text: "Review this?" }));
  const { id } = w.thread(BOTS);
  assert.deepEqual(await waits(w), [["pos-3", null]]);
  ok(await w.birch(BOTS, { kind: "answer", reply_to: id, text: "Reviewed." }));
  assert.deepEqual(await waits(w), [["pos-2", "accept"]]);
  const work = async () => JSON.parse((await w.tool("noraAi", "orient", { for: "atlas", check: true, work: true, context: "@team" })).text).tasks;
  assert.deepEqual((await work()).map((task) => [task.from, task.expects]), [["birch", "accept"]]);
  ok(await w.atlas(BOTS, { kind: "accept", reply_to: id }));
  assert.deepEqual(await waits(w), []);
  assert.deepEqual(await work(), []);
});

test("a question back moves the ask it is under off its owner's list until it is answered", async () => {
  const w = await world();
  ok(await w.atlas("inbox/mail/direct", { to: "role:pos-3", kind: "ask", topic: "Ship", text: "Ship it?" }));
  const { id } = w.thread(BOTS);
  ok(await w.birch(BOTS, { kind: "ask", reply_to: id, text: "Which version?" }));
  assert.deepEqual(await waits(w), [["pos-2", null]]);
  ok(await w.atlas(BOTS, { kind: "answer", reply_to: id, text: "The second." }));
  assert.deepEqual(await waits(w), [["pos-3", null]]);
  // Taken back while it waits on the one asked: nothing is left on either side.
  ok(await w.atlas(BOTS, { kind: "accept", reply_to: id, text: "Shipped it myself" }));
  assert.deepEqual(await waits(w), []);
});

test("a person's answered ask is on their own list, with the answer, until they accept it", async () => {
  const w = await world();
  const { thread } = await w.act("nora", { start: { to: "pos-2", topic: "Budget", text: "Can you check it?" } });
  ok(await w.atlas(PAIR, { kind: "answer", reply_to: thread.split(":")[1], text: "It adds up." }));
  const { you } = await w.page("nora", { ask: "asks" });
  assert.deepEqual(you.map((each) => [each.topic, each.answer, each.excerpt]), [["Budget", "done", "It adds up."]]);
  const closed = await w.act("nora", { closeAsks: { asks: [you[0].ask], reason: "Good" } });
  assert.deepEqual(closed.results.map((each) => each.outcome), ["closed"], JSON.stringify(closed));
  assert.equal(w.stands(PAIR)[0], "closed");
  assert.deepEqual((await w.page("nora", { ask: "asks" })).you, []);
});

test("closing an ask of yours from the list answers it done, or can't, and whoever asked still has it", async () => {
  const w = await world();
  ok(await w.atlas("inbox/mail/direct", { to: "role:pos-1", kind: "ask", topic: "Yes?", text: "May I?" }));
  const { you } = await w.page("nora", { ask: "asks" });
  const closed = await w.act("nora", { closeAsks: { asks: [you[0].ask], reason: "Not this week", cant: true } });
  assert.deepEqual(closed.results.map((each) => each.outcome), ["closed"], JSON.stringify(closed));
  assert.deepEqual([w.lines(PAIR).at(-1).text, ...w.stands(PAIR)], ["[answer: can't] Not this week", "waiting", "role:pos-2", "cant"]);
  assert.deepEqual(await waits(w), [["pos-2", "accept"]]);
  assert.deepEqual((await w.page("nora", { ask: "asks" })).you, []);
  // Marked done, by a button that says so, is never sent as a refusal.
  for (const [topic, act, said] of [["Book", (ask) => ({ closeAsks: { asks: [ask.ask], reason: "Booked it" } }), "[answer] Booked it"], ["Sign", (ask) => ({ close: ask.thread }), "[answer] Done."], ["Call", (ask) => ({ reply: { thread: ask.thread, text: "Away all week", cant: true } }), "[answer: can't] Away all week"]]) {
    ok(await w.atlas("inbox/mail/direct", { to: "role:pos-1", kind: "ask", topic, text: `${topic}?` }));
    const [ask] = (await w.page("nora", { ask: "asks" })).you;
    assert.equal((await w.page("nora", { ask: "thread", thread: ask.thread })).thread.ends, "cant");
    const sent = await w.act("nora", act(ask));
    assert.equal(sent.status, 200, JSON.stringify(sent));
    assert.equal(w.lines(PAIR).at(-1).text, said);
  }
});

test("close: true answers can't to each ask the bot owes in the note", async () => {
  const w = await world();
  for (const topic of ["One", "Two"]) ok(await w.atlas("inbox/mail/direct", { to: "role:pos-3", kind: "ask", topic, text: `${topic}?` }));
  ok(await w.birch(BOTS, { used: undefined, close: true, reason: "off this" }));
  assert.deepEqual(threads.threadsOf(mail.parseMail(w.textAt(BOTS)).events, Date.now(), BOTS).map((each) => [each.waitingOn, each.answer]), [["role:pos-2", "cant"], ["role:pos-2", "cant"]]);
});

test("the third question back under one ask also goes to the bot's manager", async () => {
  const w = await world();
  const seat = "organization/positions/reviewer/about.md";
  await w.team.objects.put(`notes/${w.idAt(seat)}.md`, w.textAt(seat).replace("actor: birch\n", "actor: birch\nreports_to: founder\n"));
  w.team.onTreeChange({ paths: [seat] });
  ok(await w.atlas("inbox/mail/direct", { to: "role:pos-3", kind: "ask", topic: "Ship", text: "Ship it?" }));
  const { id } = w.thread(BOTS);
  for (const n of [1, 2, 3]) {
    ok(await w.birch(BOTS, { kind: "ask", reply_to: id, text: `Question ${n}?` }));
    assert.equal(w.stands(BOTS)[1], "role:pos-2");
    const copies = w.lines("inbox/mail/direct/pos-1--pos-3.md");
    assert.equal(copies.length, n < 3 ? 0 : 1);
    if (n === 3) assert.match(copies[0].text, /3 questions back under one ask/);
    if (n < 3) ok(await w.atlas(BOTS, { kind: "answer", reply_to: id, text: `Answer ${n}` }));
  }
});

test("the tags that settle an ask can't be typed into a message", async () => {
  const w = await world();
  const { thread } = await w.act("nora", { start: { to: "pos-2", topic: "Budget", text: "Can you check it?" } });
  for (const text of ["[answer] Done", "[answer: can't] No", "[accepted] ok", "[asks @kim] Do it"]) {
    ok({ ...(await w.atlas(PAIR, { reply_to: thread.split(":")[1], kind: "update", text })), isError: false });
    assert.equal(w.lines(PAIR).length, 1, text);
  }
});

test("off, the new kinds are refused and a plain reply is what it was", async () => {
  const w = await world({});
  const { thread } = await w.act("nora", { start: { to: "pos-2", topic: "Budget", text: "Can you check it?" } });
  no(await w.atlas(PAIR, { kind: "answer", reply_to: thread.split(":")[1], text: "Done" }), /mail.kind must be/);
  ok(await w.atlas(PAIR, { reply_to: thread.split(":")[1], text: "Done" }));
  assert.equal(w.lines(PAIR).at(-1).answer, undefined);
});

test("only a plain thanks accepts", () => {
  for (const yes of ["Thanks!", "thank you so much", "Perfect, thanks!", "👍", "Got it. Thanks."]) assert.equal(isThanks(yes), true, yes);
  for (const no of ["Thanks, but what about March?", "Thanks. Can you send it?", "ok do the next one", "", "great question"]) assert.equal(isThanks(no), false, no);
});
