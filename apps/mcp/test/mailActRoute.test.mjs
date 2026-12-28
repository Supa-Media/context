/**
 * The page's actions on Agent Mail (`src/live/mailActRoute.js`, SUPA-292), against real workspace objects and the
 * gateway's own session, store and mail tool (`mailActWorld.mjs`).
 *
 * ## Sabotage record
 *
 * Each was applied, run, seen to fail the named case, and reverted:
 *  1. the client check in `perform` dropped → "only the app's own client, for a signed-in person";
 *  2. `SCOPE_WRITE` not asked for → "someone who may only read cannot write, and may mark mail read";
 *  3. `row === null` let through in `threadAt` → "a note they may not see answers as one that is not there";
 *  4. the body's own keys accepted in `actOf` → "who is acting is never in the body";
 *  5. `to` left out of a reply → "a reply is to the other side";
 *  6. the switch not read in `handleMailAct` → "with the switch off";
 *  7. `personThreadRefusal` skipped in `mail.js` → "a thread between two bots is not theirs to rename";
 *  9. `kind: "ask"` left out of a new thread → "what a person types reaches the bot as urgent and theirs";
 *  10. the `role:` rows not copied to the holder in `activateUrgency`, or `typed` not asked for in `mailOps.js` → "what
 *     a person types reaches the bot as urgent and theirs";
 *  8. `archivedReply` never asked in `mail.js` → "a reply to a thread in the archive opens a new one".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import threads from "../../../packages/shared/src/texShared/mailThreads.cjs";
import mail from "../../../packages/shared/src/mail.cjs";
import { sayRefusal } from "../src/live/mailActRoute.js";
import { resolveRole } from "../src/tools/notes/mailRoleTo.js";
import { actWorld, mailNote } from "./mailActWorld.mjs";

const PAIR = "inbox/mail/direct/pos-1--pos-2.md";
const BOTS = "inbox/mail/direct/bot-atlas--bot-birch.md";
const HUSH = "inbox/mail/direct/bot-atlas--bot-hush.md";
const NORA_TO_ATLAS = "bots/nora/atlas/mail/nora.md";

const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const standing = (w, path) => threads.threadsOf(mail.parseMail(w.textAt(path)).events);

test("a new thread to a position lands in the two positions' conversation, signed with the person's handle", async () => {
  const w = await actWorld();
  const before = Date.now();
  const sent = await w.act("nora", { start: { to: "pos-2", topic: "Budget", text: "Can you check it?" } });
  assert.equal(sent.status, 200, JSON.stringify(sent));
  const [line] = w.lines(PAIR);
  assert.deepEqual([line.from, line.to, line.topic, line.text], ["@nora", "role:pos-2", "Budget", "[topic: Budget] Can you check it?"]);
  assert.deepEqual(sent, { status: 200, ok: true, thread: `${w.idAt(PAIR)}:${line.thread}`, chat: "pos-1--pos-2", at: Date.parse(line.at) });
  assert.ok(sent.at >= before);
  // The same conversation, named by its key.
  const again = await w.act("nora", { start: { chat: "pos-1--pos-2", topic: "Hiring", text: "Two roles?" } });
  assert.equal(again.chat, "pos-1--pos-2");
  assert.notEqual(again.thread, sent.thread);
  assert.deepEqual(w.lines(PAIR).map((each) => each.topic), ["Budget", "Hiring"]);
});

test("a new thread to a bot goes in the person's own note in that bot's mail, and its note id is its chat", async () => {
  const w = await actWorld();
  for (const who of ["nora", "kim"]) {
    const path = `bots/nora/atlas/mail/${who}.md`;
    const sent = await w.act(who, { start: { to: "atlas", topic: "Tests", text: "Are they green?" } });
    assert.equal(sent.status, 200, JSON.stringify(sent));
    assert.equal(sent.chat, w.idAt(path));
    assert.deepEqual(w.lines(path).map((line) => [line.from, line.to, line.topic]), [[`@${who}`, "atlas", "Tests"]]);
    const more = await w.act(who, { start: { chat: sent.chat, topic: "Docs", text: "And these?" } });
    assert.equal(more.chat, sent.chat);
    assert.equal(w.lines(path).at(-1).to, "atlas");
  }
});

test("a new thread needs a subject and a message, said in plain words, and nothing lands", async () => {
  const w = await actWorld();
  const cases = [
    [{ to: "pos-2", text: "Hi" }, /^Add a subject\.$/],
    [{ to: "pos-2", topic: "  ", text: "Hi" }, /^Add a subject\.$/],
    [{ to: "pos-2", topic: "Budget", text: " \n " }, /^Write a message\.$/],
    [{ to: "pos-2", topic: "Budget" }, /^Write a message\.$/],
    [{ to: "pos-2", topic: "x".repeat(81), text: "Hi" }, /under 80 characters/],
    [{ to: "pos-2", topic: "Budget", text: "x".repeat(4001) }, /under 4000 characters/],
    [{ topic: "Budget", text: "Hi" }, /Pick a position or a bot/],
    [{ to: "nobody-here", topic: "Budget", text: "Hi" }, /Pick a position or a bot/],
  ];
  for (const [start, words] of cases) {
    const answer = await w.act("nora", { start });
    assert.equal(answer.status, 400, JSON.stringify(start));
    assert.match(answer.problem, words);
    assert.equal(answer.ok, undefined);
  }
  assert.equal(w.textAt(PAIR), null);
  await w.act("nora", { start: { to: "pos-2", topic: "Budget", text: "Hi" } });
  const twice = await w.act("nora", { start: { to: "pos-2", topic: "Budget", text: "Again" } });
  assert.deepEqual([twice.status, twice.problem], [409, "There's already an open thread with that subject. Reply there, or pick another subject."]);
});

test("a person starts no thread between two bots, and with no position is pointed to the bot", async () => {
  const w = await actWorld();
  await w.act("nora", { start: { to: "pos-2", topic: "Budget", text: "Hi" } });
  for (const chat of ["bot-atlas--bot-birch", w.idAt(BOTS), "pos-2--pos-3"]) {
    const refused = await w.act("nora", { start: { chat, topic: "Budget", text: "Hi" } });
    assert.deepEqual([refused.status, refused.problem], [403, "You aren't in this conversation. Start one with either side instead."], chat);
  }
  const noSeat = await w.act("kim", { start: { to: "pos-2", topic: "Budget", text: "Hi" } });
  assert.equal(noSeat.status, 403);
  assert.match(noSeat.problem, /You hold no position/);
  assert.equal(w.lines(BOTS).length, 1);
  assert.equal(w.lines(PAIR).length, 1);
});

test("a reply is to the other side, so an ask it answers stops waiting on the person", async () => {
  const w = await actWorld();
  const id = await w.put(NORA_TO_ATLAS, mailNote("Mail with Atlas", [{ at: ago(30), from: "atlas", to: "everyone", text: "[topic: Launch] Ready?" }, { at: ago(20), from: "atlas", to: "birch", text: "[topic: Ship] Now?" }]));
  const [launch] = w.lines(NORA_TO_ATLAS);
  const sent = await w.act("nora", { reply: { thread: `${id}:${launch.thread}`, text: "Yes, go" } });
  assert.equal(sent.status, 200, JSON.stringify(sent));
  assert.equal(sent.thread, `${id}:${launch.thread}`);
  const line = w.lines(NORA_TO_ATLAS).at(-1);
  assert.deepEqual([line.from, line.to, line.replyTo], ["@nora", "atlas", launch.at]);
  assert.equal(standing(w, NORA_TO_ATLAS)[0].waitingOn, "atlas");

  // In a position conversation it goes to the position, whichever bot holds it now.
  const pair = await w.put(PAIR, mailNote("Mail", [{ at: ago(10), from: "atlas", to: "role:pos-1", text: "[topic: Budget] Approve?" }]));
  const ask = w.lines(PAIR)[0];
  const answered = await w.act("nora", { reply: { thread: `${pair}:${ask.thread}`, text: "Approved" } });
  assert.equal(answered.status, 200, JSON.stringify(answered));
  assert.equal(w.lines(PAIR).at(-1).to, "role:pos-2");
  assert.notEqual(standing(w, PAIR)[0].waitingOn, "role:pos-1");
  assert.match((await w.act("nora", { reply: { thread: `${pair}:${ask.thread}`, text: "" } })).problem, /Write a message/);
});

test("a person renames and closes their own thread by its id", async () => {
  const w = await actWorld();
  const { thread } = await w.act("nora", { start: { to: "atlas", topic: "Pricing", text: "What do we charge?" } });
  const renamed = await w.act("nora", { rename: { thread, topic: "Pricing for teams" } });
  assert.deepEqual([renamed.status, renamed.thread], [200, thread]);
  assert.match((await w.act("nora", { rename: { thread, topic: "" } })).problem, /Add a subject/);
  const closed = await w.act("nora", { close: thread });
  assert.deepEqual([closed.status, closed.thread], [200, thread]);
  const [now] = standing(w, NORA_TO_ATLAS);
  assert.deepEqual([now.topic, now.state, now.closedBy], ["Pricing for teams", "closed", "@nora"]);
});

// Until 2026-12-22 closing was refused here too: whoever may edit the note may close a thread in it now (the owner).
test("a thread between two bots is not theirs to rename, and is closed by whoever may edit the note", async () => {
  const w = await actWorld();
  const thread = `${w.idAt(BOTS)}:${w.lines(BOTS)[0].thread}`;
  const before = w.textAt(BOTS);
  const renamed = await w.act("nora", { rename: { thread, topic: "Mine now" } });
  assert.equal(renamed.status, 403);
  assert.match(renamed.problem, /Only the person who started/);
  assert.equal((await w.act("lee", { close: thread })).status, 403);
  assert.equal(w.textAt(BOTS), before);
  assert.equal((await w.act("nora", { close: thread })).status, 200);
  assert.equal(standing(w, BOTS)[0].state, "closed");
});

test("a reply to a thread in the archive opens a new one with its subject, and the answer names it", async () => {
  const w = await actWorld();
  const id = await w.put(NORA_TO_ATLAS, mailNote("Mail with Atlas", [{ at: ago(5), from: "atlas", to: "everyone", text: "[topic: Launch] Ready?" }]));
  const old = mailNote("Earlier mail", [{ at: "2026-12-02T10:00:00.000Z", from: "atlas", to: "everyone", text: "[topic: Invoices] Paid?" }, { at: "2026-12-02T11:00:00.000Z", from: "@nora", to: "everyone", replyTo: "2026-12-02T10:00:00.000Z", mailKind: "close", text: "paid" }]);
  const copy = `archive/mail-2026-12/${NORA_TO_ATLAS}`;
  await w.put(copy, old);
  const gone = `${id}:${mail.parseMail(old).events[0].thread}`;
  const sent = await w.act("nora", { reply: { thread: gone, text: "One is still open" } });
  assert.equal(sent.status, 200, JSON.stringify(sent));
  const line = w.lines(NORA_TO_ATLAS).at(-1);
  assert.deepEqual([line.topic, line.replyTo, line.from], ["Invoices", null, "@nora"]);
  assert.equal(sent.thread, `${id}:${line.thread}`);
  assert.notEqual(sent.thread, gone);
  // A second reply to the old thread joins the one just opened, and the archive is as it was.
  const second = await w.act("nora", { reply: { thread: gone, text: "Found it" } });
  assert.equal(second.thread, sent.thread);
  assert.equal(w.textAt(copy), old);
  assert.equal((await w.act("nora", { close: gone })).status, 404);
  // Beside a live thread with its short id, the archived one is named by its opener's time, and never read as the live one.
  const live = w.lines(NORA_TO_ATLAS)[0].thread;
  const aside = `${id}:${live}~${Date.parse("2026-12-02T10:00:00.000Z")}`;
  assert.equal((await w.act("nora", { reply: { thread: aside, text: "And this one" } })).thread, sent.thread);
  assert.equal((await w.act("nora", { close: aside })).status, 404);
  assert.equal((await w.act("nora", { reply: { thread: `${id}:t_zzzz`, text: "Hello?" } })).status, 404);
  assert.equal(w.lines(NORA_TO_ATLAS).length, 4);
});

test("a note they may not see answers as one that is not there, for every act", async () => {
  const w = await actWorld();
  const hidden = await w.put(HUSH, mailNote("Mail", [{ at: ago(5), from: "atlas", to: "hush", text: "[topic: Quiet] Shh" }]));
  const t = w.lines(HUSH)[0].thread;
  const missing = "0199c000-0000-7000-8000-00000000ffff";
  for (const acts of [(note) => ({ reply: { thread: `${note}:${t}`, text: "Hi" } }), (note) => ({ close: `${note}:${t}` }), (note) => ({ rename: { thread: `${note}:${t}`, topic: "X" } }), (note) => ({ start: { chat: note, topic: "X", text: "Hi" } }), (note) => ({ seen: `${note}:${t}`, at: 5 })]) {
    const [held, absent] = [await w.act("kim", acts(hidden)), await w.act("kim", acts(missing))];
    assert.equal(held.status, 404, JSON.stringify([acts(hidden), held]));
    assert.deepEqual(held, absent);
  }
  assert.equal(w.lines(HUSH).length, 1);
  // A note that is not agent mail, and an archived copy, are no conversation either.
  const card = w.idAt("bots/nora/atlas/about.md");
  assert.equal((await w.act("nora", { start: { chat: card, topic: "X", text: "Hi" } })).status, 404);
});

test("someone who may only read cannot write, and may mark mail read", async () => {
  const w = await actWorld();
  const id = w.idAt(BOTS);
  const t = w.lines(BOTS)[0].thread;
  for (const body of [{ reply: { thread: `${id}:${t}`, text: "Hi" } }, { start: { to: "atlas", topic: "X", text: "Hi" } }, { close: `${id}:${t}` }]) {
    const refused = await w.act("lee", body);
    assert.deepEqual([refused.status, refused.problem], [403, "You can read this mail but not write in it."]);
  }
  assert.equal(w.lines(BOTS).length, 1);
  assert.equal((await w.act("lee", { seen: "all", at: 5 })).status, 200);
});

test("a read mark is kept for the person who made it, and nobody else", async () => {
  const w = await actWorld();
  const thread = `${w.idAt(BOTS)}:${w.lines(BOTS)[0].thread}`;
  assert.deepEqual(await w.act("kim", { seen: thread, at: 500 }), { status: 200, ok: true, thread, chat: "bot-atlas--bot-birch", at: 500 });
  assert.deepEqual(await w.act("nora", { seen: "all", at: 300 }), { status: 200, ok: true, thread: "all", chat: null, at: 300 });
  const kept = w.team.sql.exec("SELECT who, thread, seen_at FROM ws_mail_seen ORDER BY who").toArray().map((row) => ({ ...row }));
  assert.deepEqual(kept, [{ who: "ukim", thread, seen_at: 500 }, { who: "unora", thread: "", seen_at: 300 }]);
  assert.deepEqual(await w.act("kim", { seen: thread, unread: true }), { status: 200, ok: true, thread, chat: "bot-atlas--bot-birch", at: 500 });
  assert.deepEqual(w.team.sql.exec("SELECT who FROM ws_mail_seen WHERE thread = ?", `unread:${thread}`).toArray().map((row) => row.who), ["ukim"]);
  for (const body of [{ seen: thread }, { seen: thread, unread: false, at: 5 }, { seen: thread, unread: true, at: 5 }, { seen: thread, at: "500" }, { seen: thread, at: 1.5 }, { seen: 4, at: 5 }]) assert.equal((await w.act("kim", body)).status, 400);
});

test("who is acting is never in the body, and a malformed act is refused", async () => {
  const w = await actWorld();
  const thread = `${w.idAt(BOTS)}:t_aaaa`;
  const bodies = [
    { seen: "all", at: 5, userId: "ukim" },
    { seen: "all", at: 5, who: "ukim" },
    { start: { to: "atlas", topic: "X", text: "Hi", from: "atlas" } },
    { start: { to: "atlas", topic: "X", text: "Hi", as: "birch" } },
    { reply: { thread, text: "Hi", kind: "interrupt" } },
    { reply: { thread, text: "Hi" }, close: thread },
    { reply: "Hi" },
    { start: null },
  ];
  for (const body of bodies) {
    const refused = await w.act("nora", body);
    assert.equal(refused.status, 400, JSON.stringify(body));
    assert.match(refused.problem, /Reload and try again/);
  }
  assert.deepEqual(w.team.sql.exec("SELECT who FROM ws_mail_seen").toArray(), []);
  assert.equal(w.textAt(NORA_TO_ATLAS), null);
});

test("only the app's own client, for a signed-in person", async () => {
  const w = await actWorld();
  for (const body of [{ start: { to: "atlas", topic: "X", text: "Hi" } }, { seen: "all", at: 5 }]) assert.equal((await w.act("noraAi", body)).status, 403);
  assert.equal(w.textAt(NORA_TO_ATLAS), null);
});

test("the page's reads are left to the reads, and with the switch off nothing is answered here", async () => {
  const on = await actWorld();
  for (const body of [{}, "", "not json", { q: "budget" }, { read: BOTS }, { ask: "chats" }]) assert.equal(await on.act("nora", body), null, JSON.stringify(body));
  const off = await actWorld({ on: false });
  for (const body of [{ start: { to: "atlas", topic: "X", text: "Hi" } }, { seen: "all", at: 5 }]) assert.equal(await off.act("nora", body), null);
  assert.equal(off.textAt(NORA_TO_ATLAS), null);
});

test("a refusal never shows a person the mail tool's own words, which are for an agent", () => {
  for (const said of ['refused: "x" is no role here', "mail.to must be a name", "conflict: this note changed", "", undefined]) {
    const [words, status] = sayRefusal(said);
    assert.doesNotMatch(words, /refused|mail\.|conflict:|reply_to|args/);
    assert.ok(status >= 400);
  }
});

test("a reply caught by an org chart that can't be read now is one to try again, not a position that takes no mail", async () => {
  // 2026-12-24: three of Dev's replies were refused for good this way while the workspace object was restarting.
  const { error } = await resolveRole({ mailPositionChart: async () => { throw new Error("reset"); } }, "pos-2");
  const [words, status] = sayRefusal(error);
  assert.equal(status, 503);
  assert.match(words, /Try again/);
});

/** What the objects tell the control plane while `run` goes, for `/gateway/bots/mail` only. */
async function calls(run) {
  const real = globalThis.fetch;
  const told = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input?.url ?? input);
    if (!url.endsWith("/gateway/bots/mail")) return await real(input, init);
    told.push(JSON.parse(init?.body ?? (await input.clone().text())));
    return Response.json({ ok: true, status: 200 });
  };
  try {
    await run();
    await new Promise((done) => setTimeout(done, 20));
  } finally {
    globalThis.fetch = real;
  }
  return told.filter((call) => call.type === undefined);
}

/** The world with an area, so the workspace object finds the bots' cards as a real workspace's does. */
async function areaWorld() {
  const w = await actWorld();
  await w.put("areas/ops/about.md", "---\nowner: Atlas\n---\n\n# Ops\n");
  return w;
}

test("what a person types reaches the bot as urgent and theirs, to a position or to the bot, new or a reply", async () => {
  const w = await areaWorld();
  let sent = null;
  const [first] = await calls(async () => {
    sent = await w.act("nora", { start: { to: "pos-2", topic: "Budget", text: "Can you check it?" } });
  });
  assert.deepEqual([first.bot, first.note, first.from, first.topic, first.urgent, first.typed], ["atlas", PAIR, "@nora", "Budget", true, true]);
  assert.equal(sent.thread, `${w.idAt(PAIR)}:${first.thread}`);
  const [reply, ...more] = await calls(() => w.act("nora", { reply: { thread: sent.thread, text: "Any news?" } }));
  assert.deepEqual([reply.bot, reply.thread, reply.urgent, reply.typed, more.length], ["atlas", first.thread, true, true, 0]);
  const [direct] = await calls(() => w.act("nora", { start: { to: "birch", topic: "Tests", text: "Green?" } }));
  assert.deepEqual([direct.bot, direct.from, direct.urgent, direct.typed], ["birch", "@nora", true, true]);
});

test("an AI client on the same account never says its person typed it, whatever its send claims", async () => {
  const w = await areaWorld();
  const mailed = async (body) => {
    const [call] = await calls(async () => {
      const answer = await w.tool("noraAi", "write_note", { path: "bots/nora/atlas/mail/nora.md", mail: body });
      assert.notEqual(answer.isError, true, answer.text);
    });
    return call;
  };
  const call = await mailed({ to: "atlas", topic: "Claim", text: "Mine", kind: "ask", used: 1 });
  assert.equal(call.bot, "atlas");
  assert.equal(call.typed, undefined);
});

// What fails if this is undone: a slow reply is one number in the log again, and nobody can say which step was slow.
test("a reply's log line times each step, after what the request had already waited for", async (t) => {
  const w = await actWorld();
  const pair = await w.put(PAIR, mailNote("Mail", [{ at: ago(10), from: "atlas", to: "role:pos-1", text: "[topic: Budget] Approve?" }]));
  const ask = w.lines(PAIR)[0];
  const said = [];
  const log = t.mock.method(console, "log", (line) => said.push(line));
  const answered = await w.act("nora", { reply: { thread: `${pair}:${ask.thread}`, text: "Approved" } });
  log.mock.restore();
  assert.equal(answered.status, 200, JSON.stringify(answered));
  const line = said.map((each) => JSON.parse(each)).find((each) => each.event === "mail_act");
  for (const step of ["open", "find", "note", "ready", "checks", "write", "after", "row"]) assert.equal(typeof line.parts[step], "number", step);
  assert.doesNotMatch(JSON.stringify(line), /Budget|Approved|pos-/);
});

// The app sends each waiting message with its outbox id, so a second send of it lands nothing (SUPA-490).
test("a send repeated with its key lands one line and answers as the first did, for a reply and a new thread", async () => {
  const w = await actWorld();
  const first = { start: { to: "pos-2", topic: "Budget", text: "Can you check it?", key: "one1" } };
  const sent = await w.act("nora", first);
  assert.equal(sent.status, 200, JSON.stringify(sent));
  assert.deepEqual(await w.act("nora", first), sent);
  const reply = { reply: { thread: sent.thread, text: "And the total.", key: "two2" } };
  const answered = await w.act("nora", reply);
  assert.equal(answered.status, 200, JSON.stringify(answered));
  assert.deepEqual(await w.act("nora", reply), answered);
  assert.deepEqual(w.lines(PAIR).map((each) => each.text), ["[topic: Budget] Can you check it?", "And the total."]);
  // The same words under another key, or none, are another message.
  await w.act("nora", { reply: { thread: sent.thread, text: "And the total.", key: "three3" } });
  await w.act("nora", { reply: { thread: sent.thread, text: "And the total." } });
  assert.equal(w.lines(PAIR).length, 4);
});

test("a key that is not one is refused, and nothing lands", async () => {
  const w = await actWorld();
  const answer = await w.act("nora", { start: { to: "pos-2", topic: "Budget", text: "Hi.", key: "no spaces" } });
  assert.notEqual(answer.status, 200);
  assert.equal(typeof answer.problem, "string");
  assert.deepEqual(w.lines(PAIR), []);
});

test("the first message into a bot's mail, sent twice with its key, lands once", async () => {
  const w = await actWorld();
  const first = { start: { to: "atlas", topic: "Deploy", text: "Ship it.", key: "bot1" } };
  const sent = await w.act("nora", first);
  assert.equal(sent.status, 200, JSON.stringify(sent));
  assert.deepEqual(await w.act("nora", first), sent);
  assert.equal(w.lines(NORA_TO_ATLAS).length, 1);
});

// Which app sent, and whether it had a key, is what SUPA-490's repeat could not be settled without.
test("a send's log line names the phone app and whether it had a send key, and nothing else from either", async (t) => {
  const w = await actWorld();
  const said = [];
  const log = t.mock.method(console, "log", (line) => said.push(line));
  const stamp = { "x-context-app": "ios/1.4.0+52/1a2b3c4d" };
  const sent = await w.act("nora", { start: { to: "pos-2", topic: "Budget", text: "Can you check it?", key: "secretkey1" } }, stamp);
  await w.act("nora", { reply: { thread: sent.thread, text: "Any news?" } }, { "x-context-app": "android/1.4.0+7/embedded" });
  // No header (the web), and one that is not a version: neither is written down.
  await w.act("nora", { reply: { thread: sent.thread, text: "Once more" } });
  await w.act("nora", { reply: { thread: sent.thread, text: "Again" } }, { "x-context-app": "ios/1.4.0+52/Budget words" });
  // An act that sends no line has neither field.
  await w.act("nora", { rename: { thread: sent.thread, topic: "Costs" } }, stamp);
  log.mock.restore();
  const lines = said.map((each) => JSON.parse(each)).filter((each) => each.event === "mail_act");
  assert.deepEqual(lines.map(({ act, status, app, keyed }) => [act, status, app, keyed]), [
    ["start", 200, "ios/1.4.0+52/1a2b3c4d", true],
    ["reply", 200, "android/1.4.0+7/embedded", false],
    ["reply", 200, null, false],
    ["reply", 200, null, false],
    ["rename", 200, undefined, undefined],
  ]);
  assert.doesNotMatch(JSON.stringify(lines), /secretkey1|Budget|news/);
});
