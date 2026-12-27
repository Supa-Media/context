// Work one bot can't take goes back to the bot that asked (`src/tools/notes/mailDecline.js`), and an answer sent to
// everyone still reaches it (`src/workspaceStore/botMail.js`). SUPA-473: a refusal closed the ask, told nobody, and the
// work was lost. Every person, bot and word is made up.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `declineOf` answering `{}` always → "a declined ask", "a plain refusal" and "a decline needs" fail.
//  2. `answersAskOf` always false in `botMail.js` → "an answer to everyone wakes" fails.
//  3. `answersAskOf` always true → "only the first answer" fails.
//  4. the `!group` check dropped → "a group's line to everyone" fails.
import test from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import { declineOf, owedAskIn } from "../src/tools/notes/mailDecline.js";
import { botMailWatch } from "../src/workspaceStore/botMail.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { actWorld, mailNote } from "./mailActWorld.mjs";

const CHAT = "inbox/mail/direct/pos-2--pos-3.md";
const MINUTE = 60_000;
const T0 = Date.now() - 60 * MINUTE;
const at = (minutes) => new Date(T0 + minutes * MINUTE).toISOString();
const ASK = { at: at(0), from: "atlas", to: "role:pos-3", mailKind: "ask", text: "[topic: Tent size] Please order the tent." };

async function office() {
  const w = await actWorld();
  await w.put("areas/about.md", "---\nrole: areas\n---\n\n# Areas\n");
  await w.put("organization/policies/company/asks.md", "---\npolicy: asks\nbots_answer_within_minutes: 30\n---\n\n# Asks\n");
  await w.bind("nora", "atlas");
  await w.bind("kim", "birch");
  const id = await w.put(CHAT, mailNote("Builder and Reviewer", [ASK]));
  w.team.botMail.noted(`notes/${id}.md`, { changed: true });
  w.team.botMail.drain();
  const owed = () => w.team.sql.exec("SELECT position, owed_by, thread, due_at, opened_at FROM ws_obligations WHERE source = 'mail' AND receipt IS NULL ORDER BY rowid").toArray();
  const [{ thread }] = owed();
  const reply = (who, args) => w.tool(who, "write", { action: "mail", path: CHAT, context: "@team", args: { reply_to: thread, used: 1, ...args } });
  return { ...w, owed, reply };
}

test("a declined ask is owed by the bot that asked, until it writes there again", async () => {
  const w = await office();
  assert.deepEqual(w.owed().map((row) => row.owed_by), ["birch"]);
  const sent = await w.reply("kimAi", { text: "I can't take this: the budget has to be set first, by pos-1.", decline: true });
  assert.equal(sent.isError, false, sent.text);
  assert.match(sent.text, /declined; role:pos-2 has it back and owes the next step/);
  const [row, ...more] = w.owed();
  assert.deepEqual([row.owed_by, row.position, more.length], ["atlas", "pos-2", 0]);
  assert.equal(row.due_at - row.opened_at, 30 * MINUTE, "it is due as any bot's answer is");
  const answered = await w.reply("noraAi", { text: "Sent to pos-1 now." });
  assert.equal(answered.isError, false, answered.text);
  assert.deepEqual(w.owed(), []);
});

test("a plain refusal is not sent until it says which it is, and an answer to a review goes", async () => {
  const w = await office();
  const refused = await w.reply("kimAi", { text: "I can’t take this change until the lead scopes it. Please send it to them." });
  assert.equal(refused.isError, true);
  assert.match(refused.text, /decline: true.*decline: false/);
  assert.deepEqual(w.owed().map((row) => row.owed_by), ["birch"], "nothing was written, so it is still owed");
  const doing = await w.reply("kimAi", { text: "I can't take this today, so it lands tomorrow.", decline: false });
  assert.equal(doing.isError, false, doing.text);
  assert.deepEqual(w.owed(), []);
});

test("only words that turn the work away read as a refusal", () => {
  const { events } = mail.parseMail(mailNote("x", [ASK]));
  const of = (text, more = {}) => declineOf(events, { text, reply_to: ASK.at }, { path: CHAT, from: "birch", bot: true, mailKind: "note", ...more });
  for (const text of ["I can't take this change yet.", "We cannot pick up the order.", "I won’t accept this until it is scoped.", "I'm not able to take that on."]) assert.match(of(text).error ?? "", /^not sent/, text);
  for (const text of ["I can't approve the brief yet: the mock is missing.", "I can't open the picture.", "Done.", "They can't take it."]) assert.deepEqual(of(text), {}, text);
  assert.deepEqual(of("I can't take this.", { bot: false }), {}, "a person writes as they like");
});

test("a decline needs an ask its sender still owes, and goes back to a bot only", () => {
  const events = (...lines) => mail.parseMail(mailNote("x", lines)).events;
  const of = (lines, request, from = "birch") => declineOf(events(...lines), { text: "No.", decline: true, reply_to: ASK.at, ...request }, { path: CHAT, from, bot: true, mailKind: "note" });
  assert.deepEqual(of([ASK]), { to: "role:pos-2" });
  assert.match(of([ASK], { reply_to: undefined }).error, /reply_to/);
  assert.match(of([ASK], { kind: "ack" }).error, /no kind/);
  assert.match(of([ASK], { decline: "yes" }).error, /true or false/);
  assert.match(of([ASK], {}, "atlas").error, /none from another name/, "the asker can't decline its own ask");
  const answered = { at: at(1), from: "birch", to: "everyone", replyTo: ASK.at, text: "Ordered." };
  assert.match(of([ASK, answered]).error, /still owe/);
  const again = { at: at(2), from: "atlas", to: "role:pos-3", mailKind: "ask", replyTo: ASK.at, text: "And a second one?" };
  assert.deepEqual(of([ASK, answered, again]), { to: "role:pos-2" });
  const ack = { at: at(1), from: "birch", to: "everyone", mailKind: "ack", replyTo: ASK.at, text: "Looking." };
  assert.deepEqual(of([ASK, ack]), { to: "role:pos-2" }, "an ack is no answer");
  assert.deepEqual(of([{ ...ASK, from: "@nora" }]), {}, "a person reads the reply itself");
  assert.equal(owedAskIn(events(ASK), { path: CHAT, from: "birch", replyTo: "t_none" }), null);
});

/** A mail note as the workspace object watches it: whom each saved line wakes. */
function watched(path, { members = [] } = {}) {
  let body = members.length ? `---\nmembers: [${members.join(", ")}]\n---\n# Mail\n` : "# Mail\n";
  const told = [];
  const watch = botMailWatch(durableSqlite().sql, {
    rows: { byNoteId: () => ({ path }), filesUnder: () => [] },
    objects: { get: () => ({ body: new TextEncoder().encode(body) }) },
    facts: { props: () => ({ served: true, props: [] }) },
    routines: { bots: { cardOfMail: (name) => ({ path: `bots/nora/${name}/about.md` }), mailOf: (name) => name }, inbox: { add: () => {}, clear: () => {}, closeThread: () => {} }, budget: () => null },
    unified: () => true,
    tell: (message) => told.push(message),
    defer: () => {},
  });
  return (entry) => {
    for (const change of mail.appendMail(body, entry).changes) body = body.slice(0, change.from) + change.insert + body.slice(change.to);
    told.length = 0;
    watch.noted("notes/n1.md", { changed: true });
    watch.drain();
    return told.map((message) => [message.bot, message.awaited === true]);
  };
}
const asked = { at: at(0), from: "atlas", to: "birch", mailKind: "ask", text: "[topic: Tent] Please order it." };
const toAll = (minute, from, text, more = {}) => ({ at: at(minute), from, to: "everyone", replyTo: at(0), text, ...more });

test("an answer to everyone wakes the bot that asked, as one it waits for", () => {
  const send = watched("inbox/mail/direct/bot-atlas--bot-birch.md");
  assert.deepEqual(send(asked), [["birch", true]]);
  assert.deepEqual(send(toAll(1, "birch", "Looking.", { mailKind: "ack" })), []);
  assert.deepEqual(send(toAll(2, "birch", "It is out of stock.")), [["atlas", true]]);
  // The lost ask itself: one position asked another, and the answer named nobody.
  const direct = watched(CHAT);
  direct(ASK);
  assert.deepEqual(direct({ ...toAll(1, "birch", "It is out of stock."), replyTo: ASK.at }), [["atlas", true]]);
});

test("only the first answer wakes it, and what the asker says back to everyone wakes nobody", () => {
  const send = watched("inbox/mail/direct/bot-atlas--bot-birch.md");
  send(asked);
  send(toAll(1, "birch", "It is out of stock."));
  assert.deepEqual(send(toAll(2, "atlas", "Thanks.")), []);
  assert.deepEqual(send(toAll(3, "birch", "Welcome.")), []);
  assert.deepEqual(send({ at: at(4), from: "birch", to: "everyone", text: "[topic: Shop] Closed on Sunday." }), []);
});

test("a group's line to everyone wakes nobody", () => {
  const send = watched("inbox/mail/groups/tent-crew.md", { members: ["atlas", "birch", "cedar"] });
  assert.deepEqual(send(asked), [["birch", true]]);
  assert.deepEqual(send(toAll(1, "birch", "It is out of stock.")), []);
});
