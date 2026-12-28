/**
 * A topic or a chat muted for one person (`src/workspaceStore/mailRows/mute.js`), from the page and from a connected
 * assistant, through the gateway's own session and a real workspace object.
 *
 * ## Sabotage record
 *
 * Each was applied, run, seen to fail the named case, and reverted:
 *  1. `WHERE who = ?` dropped from `keptBy` → "muted for one person";
 *  2. the mute rows not spared in `mailSeen.mark` → "marking everything read";
 *  3. `ctx.sees` dropped from `serveMailMute` → "attack: one they can't open";
 *  4. the chats left out of `unreadOf` → "a whole chat";
 *  5. `endUnread` not called → "muted after it was marked unread".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { actWorld, mailNote } from "./mailActWorld.mjs";

const PAIR = "inbox/mail/direct/pos-1--pos-2.md";
const CHAT = "pos-1--pos-2";
const HUSH = "inbox/mail/direct/bot-atlas--bot-hush.md";
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

const from = (minutes, topic, more = {}) => ({ at: ago(minutes), from: "atlas", to: "role:pos-1", text: `[topic: ${topic}] News.`, ...more });
/** Two topics from Atlas that Nora has not read, and what her page says of them. */
async function world(lines = [from(30, "Slipway"), from(20, "Sails")]) {
  const w = await actWorld();
  assert.equal((await w.act("nora", { seen: "all", at: Date.now() - 60 * 60_000 })).status, 200);
  const id = await w.put(PAIR, mailNote("Mail", lines));
  const ids = w.lines(PAIR).map((line) => `${id}:${line.thread}`);
  const row = async (who = "nora") => (await w.page(who, { ask: "chats", view: "inbox" })).chats.find((each) => each.chat === CHAT);
  const topics = async (who = "nora") => Object.fromEntries((await w.page(who, { ask: "threads", chat: CHAT })).threads.map((each) => [each.topic, [each.unread, each.muted === true]]));
  return { ...w, ids, row, topics };
}

test("a muted topic is not unread and not counted, the others are, and it is heard again when unmuted", async () => {
  const w = await world();
  assert.deepEqual([(await w.row()).unread_count, await w.topics()], [2, { Slipway: [true, false], Sails: [true, false] }]);
  assert.deepEqual(await w.act("nora", { mute: { thread: w.ids[0], on: true } }), { status: 200, ok: true });
  assert.deepEqual([(await w.row()).unread_count, await w.topics()], [1, { Slipway: [false, true], Sails: [true, false] }]);
  assert.equal((await w.act("nora", { mute: { thread: w.ids[0], on: false } })).status, 200);
  assert.deepEqual(await w.topics(), { Slipway: [true, false], Sails: [true, false] });
});

test("a whole chat muted has nothing unread in it, now or later, and says it is muted", async () => {
  const w = await world();
  assert.equal((await w.act("nora", { mute: { chat: CHAT, on: true } })).status, 200);
  const row = await w.row();
  assert.deepEqual([row.unread, row.unread_count, row.muted], [false, 0, true]);
  assert.deepEqual(await w.topics(), { Slipway: [false, false], Sails: [false, false] });
  assert.equal((await w.act("nora", { mute: { chat: CHAT, on: false } })).status, 200);
  assert.deepEqual([(await w.row()).unread_count, (await w.row()).muted], [2, undefined]);
});

test("an ask that waits on them still waits on them, muted or not", async () => {
  const w = await world([from(30, "Slipway", { mailKind: "ask" })]);
  await w.act("nora", { mute: { thread: w.ids[0], on: true } });
  await w.act("nora", { mute: { chat: CHAT, on: true } });
  assert.ok((await w.row()).waiting_on_you > 0);
  assert.equal((await w.page("nora", { ask: "asks" })).you.length, 1);
});

test("one marked unread by hand is unread, muted or not", async () => {
  const w = await world();
  await w.act("nora", { mute: { thread: w.ids[0], on: true } });
  await w.act("nora", { seen: w.ids[0], unread: true });
  assert.deepEqual((await w.topics()).Slipway, [true, true]);
});

test("one muted after it was marked unread is quiet, by itself or with its whole chat, and no other chat's marks go", async () => {
  const w = await world();
  await w.act("nora", { seen: w.ids[0], unread: true });
  await w.act("nora", { seen: w.ids[1], unread: true });
  await w.act("nora", { mute: { thread: w.ids[0], on: true } });
  assert.deepEqual(await w.topics(), { Slipway: [false, true], Sails: [true, false] });
  await w.act("nora", { mute: { chat: CHAT, on: true } });
  assert.deepEqual([(await w.row()).unread, (await w.topics()).Sails], [false, [false, false]]);
  await w.act("nora", { seen: w.ids[1], unread: true });
  await w.act("nora", { mute: { thread: w.ids[0], on: true } });
  assert.deepEqual((await w.topics()).Sails, [true, false]);
});

test("marking everything read leaves what is muted muted", async () => {
  const w = await world();
  await w.act("nora", { mute: { thread: w.ids[0], on: true } });
  await w.act("nora", { seen: "all", at: Date.now() });
  assert.deepEqual((await w.topics()).Slipway, [false, true]);
});

test("attack: it is muted for one person, whoever the body names, and only the app's own client may on the page", async () => {
  const w = await world();
  const mute = { thread: w.ids[0], on: true };
  for (const body of [{ mute: { ...mute, userId: "ukim" } }, { mute, userId: "ukim" }, { mute: { thread: w.ids[0] } }, { mute: { ...mute, chat: CHAT } }, { mute: { on: true } }, { mute: { thread: 4, on: true } }]) assert.equal((await w.act("nora", body)).status, 400, JSON.stringify(body));
  assert.equal((await w.act("noraAi", { mute })).status, 403);
  await w.act("nora", { mute });
  const kept = (who) => w.page(who, { ask: "thread", thread: w.ids[0] }).then((answer) => answer.thread?.muted);
  assert.deepEqual([await kept("nora"), await kept("kim")], [true, undefined]);
});

test("attack: one they can't open answers as a missing one", async () => {
  const w = await actWorld();
  const id = await w.put(HUSH, mailNote("Mail", [from(5, "Quiet", { to: "hush" })]));
  const thread = `${id}:${w.lines(HUSH)[0].thread}`;
  assert.deepEqual([(await w.act("kim", { mute: { thread, on: true } })).status, (await w.act("kim", { mute: { thread: `${id}:t_zzzz`, on: true } })).status], [404, 404]);
  assert.equal((await w.act("nora", { mute: { chat: "pos-2--pos-9", on: true } })).status, 404);
});

test("a person's assistant mutes and unmutes for that person alone, and is told what it got wrong", async () => {
  const w = await world();
  const ask = async (args) => await w.tool("noraAi", "manage", { action: "mail_pins", args });
  const thread = w.ids[0].split(":")[1];
  assert.deepEqual(JSON.parse((await ask({ op: "mute", note: PAIR, thread })).text), { note: PAIR, thread, muted: true });
  assert.deepEqual((await w.topics()).Slipway, [false, true]);
  assert.deepEqual(JSON.parse((await ask({ op: "mute", chat: "atlas" })).text), { chat: "atlas", muted: true });
  assert.equal((await w.row()).muted, true);
  assert.deepEqual(JSON.parse((await ask({ op: "unmute", chat: "atlas" })).text), { chat: "atlas", muted: false });
  assert.equal((await w.row()).muted, undefined);
  assert.match((await ask({ op: "mute", chat: "nobody-here" })).text, /No chat like that here/);
  assert.match((await ask({ op: "mute", note: PAIR, thread: "t_0000" })).text, /No thread like that/);
  for (const args of [{ op: "mute" }, { op: "mute", chat: "atlas", note: PAIR, thread }, { op: "mute", chat: "atlas", section: "Money" }]) assert.equal((await ask(args)).isError, true, JSON.stringify(args));
});
