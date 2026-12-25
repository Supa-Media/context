/**
 * Pinning a chat from the page (`{ pin }`, `src/live/mailActRoute.js`) and from a connected assistant (`manage
 * mail_pins`, `src/tools/mailPins.js`), through the gateway's own session and a real workspace object (SUPA-292).
 *
 * Sabotage, confirmed (applied, run, named case failing, reverted):
 *  1. `SCOPE_WRITE` asked for before `pin` in `perform` → "someone who may only read" fails.
 *  2. the client check in `perform` dropped → "only the app's own client" fails.
 *  3. `...reader.judged` put before a body's own fields in `pinChat` → "whose pins they are" fails.
 *  4. the `groupChat` line dropped from `toolMailPins` → "a group chat" fails.
 *  5. the `canSee` line dropped from it → "a note its session may not read" fails.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { toolMailPins } from "../src/tools/mailPins.js";
import { actWorld } from "./mailActWorld.mjs";

const pinned = async (w, who) => (await w.page(who, { ask: "chats", view: "inbox" })).pinned.map((row) => row.chat);
const tool = async (w, who, args) => {
  const answer = await w.tool(who, "manage", { action: "mail_pins", args });
  return answer.isError ? answer.text : JSON.parse(answer.text).pinned;
};

test("a chat pinned on the page is at the top of that person's list and of nobody else's, and comes off again", async () => {
  const w = await actWorld();
  assert.deepEqual(await w.act("nora", { pin: { chat: "pos-1--pos-2", on: true } }), { status: 200, ok: true });
  assert.deepEqual(await pinned(w, "nora"), ["pos-1--pos-2"]);
  assert.deepEqual(await pinned(w, "kim"), []);
  assert.deepEqual(await w.act("nora", { pin: { chat: "pos-1--pos-2", on: false } }), { status: 200, ok: true });
  assert.deepEqual(await pinned(w, "nora"), []);
});

test("someone who may only read keeps pins of their own", async () => {
  const w = await actWorld();
  assert.equal((await w.act("lee", { pin: { chat: "bot-atlas--bot-birch", on: true } })).status, 200);
  assert.deepEqual(await pinned(w, "lee"), ["pos-2--pos-3"], "the two bots' one chat");
});

test("only the app's own client pins on the page, and whose pins they are is never in the body", async () => {
  const w = await actWorld();
  const pin = { chat: "pos-1--pos-2", on: true };
  assert.equal((await w.act("noraAi", { pin })).status, 403);
  for (const body of [{ pin: { ...pin, userId: "ukim" } }, { pin, userId: "ukim" }, { pin: { chat: pin.chat } }, { pin: { chat: 4, on: true } }, { pin: { ...pin, on: "yes" } }]) assert.equal((await w.act("nora", body)).status, 400, JSON.stringify(body));
  assert.deepEqual([await pinned(w, "nora"), await pinned(w, "kim")], [[], []]);
  const missing = await w.act("nora", { pin: { chat: "pos-2--pos-9", on: true } });
  assert.deepEqual([missing.status, missing.problem], [404, "That conversation isn't here any more, or you can't open it."]);
});

test("a person's assistant pins, lists and unpins for that person, and says what to do when it can't", async () => {
  const w = await actWorld();
  assert.deepEqual(await tool(w, "noraAi", { op: "pin", chat: "pos-2" }), [{ chat: "pos-1--pos-2", name: "atlas", position: "Builder", note: null, waiting_on_you: false, unread: 0 }]);
  assert.deepEqual(await pinned(w, "nora"), ["pos-1--pos-2"], "the same pins as the page's");
  assert.deepEqual(await tool(w, "kimAi", { op: "list" }), []);
  assert.match(await tool(w, "noraAi", { op: "pin", chat: "nobody-here" }), /No chat like that here/);
  assert.match(await tool(w, "noraAi", { op: "pin" }), /pin and unpin take chat/);
  assert.deepEqual(await tool(w, "noraAi", { op: "unpin", chat: "atlas" }), []);
});

test("a group chat has no pins, and an answer from a note its session may not read is refused whole", async () => {
  const env = { CONTEXT_MAIL_ROWS: "on" };
  const answer = { served: true, ok: true, pinned: [{ chat: "x", title: "Secret plan", with: [], note: null, waiting_on_you: 0, unread_count: 0 }], notes: { n1: "hidden/mail.md" } };
  const asked = [];
  const store = (actor) => ({ env, actor, objectReading: { home: "object", names: new Set(), client: { mailRows: { pin: async (fields) => (asked.push(fields), answer) } }, workspaceId: "w1", scope: "team", groups: [], audience: "member", userId: "u1" } });
  const group = await toolMailPins(store({ groupChat: true, userId: "u1" }), "team", [], new Map(), { op: "list" });
  assert.equal(group.isError, true);
  assert.deepEqual(asked, []);
  const hidden = await toolMailPins(store({ userId: "u1" }), "team", [{ prefix: "hidden", visibility: "private" }], new Map(), { op: "list" });
  assert.equal(hidden.isError, true);
  assert.ok(!JSON.stringify(hidden).includes("Secret"));
});

test("a chat goes in a section on the page, which an assistant's list says, and a name that can't be one is refused", async () => {
  const w = await actWorld();
  const chat = "pos-1--pos-2";
  assert.deepEqual(await w.act("nora", { pin: { chat, on: true, section: "Design crew" } }), { status: 200, ok: true });
  assert.deepEqual((await tool(w, "noraAi", { op: "list" })).map((row) => row.section), ["Design crew"]);
  assert.deepEqual(await w.act("nora", { pin: { chat, on: true, section: "Money" } }), { status: 200, ok: true });
  const filed = async () => (await w.page("nora", { ask: "chats", view: "inbox" })).pinned.map((row) => row.filed);
  assert.deepEqual(await filed(), ["Money"]);
  const long = await w.act("nora", { pin: { chat, on: true, section: "x".repeat(41) } });
  assert.deepEqual([long.status, long.problem], [400, "A section's name is one line of up to 40 letters."]);
  for (const pin of [{ chat, on: false, section: "Money" }, { chat, on: true, section: 4 }]) assert.equal((await w.act("nora", { pin })).status, 400);
  assert.deepEqual(await filed(), ["Money"]);
  assert.deepEqual(await w.act("nora", { pin: { chat, on: false } }), { status: 200, ok: true });
  assert.deepEqual(await filed(), []);
});
