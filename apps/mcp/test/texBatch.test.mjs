/**
 * Messages for a bot on Tex's system wait for each other, and such a bot is woken for open work (`src/workspaceStore/
 * texBatch.js`, `workWake.js`, `src/botRunner/deliver.js` `texFirst`; SUPA-367), as the box does both. The real object and
 * the real gate, with a stand-in for Tex (`texBotsWorld.mjs`). Fake values throughout.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import mail from "../../../packages/shared/src/mail.cjs";
import botRun from "../../../packages/shared/src/texContract/botRun.cjs";
import { messageOf, waitOf } from "../src/botRunner/deliver.js";
import { serveTexBotMessage } from "../src/botRunner/texBots.js";
import { addSpend } from "../src/workspaceStore/botSpend.js";
import { MAX_RETRY_MS, MAX_WAITING, texBatch, texBatchHere } from "../src/workspaceStore/texBatch.js";
import { LOOK_MS } from "../src/workspaceStore/workWake.js";
import { PATH, WS, cardText, gateway, objectOf, quiet } from "./texBotsWorld.mjs";

const MIN = 60_000;
const NOTE = (n) => `areas/mail/n${n}.md`;
/** A line from another bot: nobody is waiting on it this minute. */
const line = (n, over = {}) => ({ bot: "ledger", note: NOTE(n), from: "planner", thread: `t_${n}`, text: `words ${n}`, ...over });

const MAIL_ID = "0199a000-0000-7000-8000-0000000000a1";
const MAIL_PATH = "bots/nora/ledger/mail/ada.md";
/** An ask in the bot's own mail and its list, the way a save records one. */
async function ask(space, from = "@ada") {
  const at = Date.now();
  const text = mail.appendMail("", { from, text: "Please check.", at: new Date(at).toISOString() }).changes.map((change) => change.insert).join("");
  await space.call("ws.create", { path: MAIL_PATH, noteId: MAIL_ID, key: `notes/${MAIL_ID}.md`, text, tier: "team", at: 5 });
  await space.settle();
  space.store.areaRoutines.inbox.add({ bot: "ledger", noteId: MAIL_ID, note: MAIL_PATH, kind: "mail", from, at, ask: true, addressed: "one", thread: "t_ask", threadKey: "t_ask" });
}

/** The bot's person owns the workspace, so its list is theirs to read. */
const own = (space) => space.store.members.setMeta("identity", { kind: "personal", slug: "nora" });

/** The workspace's object and the gate, on one clock. `open` stands in for the bot's own list. */
async function office(t, { lines = {}, exports = true, env = {}, open, ...options } = {}) {
  quiet(t);
  const hooked = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url).endsWith("/gateway/bots/mail")) hooked.push(JSON.parse(init.body));
    return Response.json({ ok: true, status: 200 });
  });
  const w = gateway({ status: async () => ({ state: "idle" }), ...options });
  const TexBotGate = { fetch: async (_url, init) => await serveTexBotMessage(new Request("https://tex-bots/message", init), w.env, w.deps) };
  const space = await objectOf(WS, { lines, exports: exports ? { TexBotGate } : undefined, env: { TEXTING: w.env.TEXTING, ...env } });
  w.objects.set(WS, space);
  let clock = 1_000_000;
  const start = () => (space.store.texBatch = texBatch(space.store, { tell: space.store.tellTexAgain, now: () => clock, ...(open ? { open } : {}) }));
  start();
  const count = (table) => Number(space.store.sql.exec(`SELECT COUNT(*) AS n FROM ${table}`).toArray()[0].n);
  return {
    w, space, hooked, start, told: w.seen.told, count,
    say: async (message) => await space.store.tellTexAgain(message),
    waiting: () => count("ws_tex_waiting"),
    due: () => space.store.texBatch.wake(),
    at: () => clock,
    tick: (ms) => (clock += ms),
    /** The wait's end, as the alarm runs it. */
    end: async () => ((clock = Math.max(clock, space.store.texBatch.wake() ?? clock)), await space.store.texBatch.run()),
  };
}

test("a burst waits the card's minutes, then starts one turn that names each message and none of its words", async (t) => {
  const o = await office(t, { lines: { batch_minutes: "5" } });
  for (const n of [1, 2, 3, 2]) assert.deepEqual(await o.say(line(n)), { ok: true, status: 200 });
  assert.equal(o.told.length, 0);
  assert.equal(o.w.live.size, 0, "a grant minted to ask is ended");
  assert.equal(o.w.seen.asked.length, 1, "only the first of a wait asks");
  assert.equal(o.due(), o.at() + 5 * MIN);
  assert.deepEqual(await o.space.store.texBatch.run(), [], "not before");
  await o.end();
  assert.equal(o.told.length, 1);
  assert.deepEqual(o.told[0].message, { type: "mail", note: NOTE(1), from: "planner", thread: "t_1", urgent: false, others: [2, 3].map((n) => ({ type: "mail", note: NOTE(n), from: "planner", thread: `t_${n}` })) });
  assert.deepEqual([o.waiting(), o.due()], [0, null]);
  await o.end();
  assert.equal(o.told.length, 1);
});

test("the object's own alarm ends a wait", async (t) => {
  const o = await office(t);
  const { store, object } = o.space;
  let clock = Date.now() - 16 * MIN;
  store.texBatch = texBatch(store, { tell: store.tellTexAgain, arm: () => object.armFor("texbatch"), now: () => clock });
  await o.say(line(1));
  assert.equal(o.told.length, 0);
  clock = Date.now();
  await object.alarm();
  assert.equal(o.told.length, 1);
  assert.equal(store.due.isDue("texbatch"), false);
});

test("a person's line starts a turn now and takes the waiting ones along", async (t) => {
  const o = await office(t);
  await o.say(line(1));
  await o.say(line(2, { from: "@ada", text: "now please" }));
  assert.equal(o.told.length, 1);
  assert.equal(o.told[0].message.urgent, true);
  assert.equal(o.told[0].message.note, NOTE(2));
  assert.deepEqual(o.told[0].message.others.map((each) => each.note), [NOTE(1)]);
  assert.deepEqual([o.waiting(), o.due()], [0, null]);
});

test("what waits and what goes now are the box's own rules", () => {
  const card = { props: { runs_on: "cloudflare" } };
  for (const now of [{ from: "@ada" }, { type: "interrupt" }, { type: "comment", from: "@ada" }, { type: "routine" }, { type: "work" }, { from: "planner", urgent: true }]) assert.equal(waitOf(now, card), 0, JSON.stringify(now));
  for (const later of [{ from: "planner" }, { type: "wake" }, { type: "form" }, { type: "comment", from: "planner" }]) assert.equal(waitOf(later, card), 15, JSON.stringify(later));
  assert.equal(waitOf({ from: "@ada", hold: "coalesced" }, card), 1);
  assert.equal(waitOf({ from: "planner", awaited: true }, card), 15);
  assert.equal(waitOf({ from: "planner", awaited: true }, { props: { ...card.props, coordinator: "on" } }), 0);
});

test("a bot with a turn going gets each message at once; one Tex can't speak for waits; a Tex that can't be asked takes each", async (t) => {
  const busy = await office(t, { status: async () => ({ state: "running" }) });
  for (const n of [1, 2]) await busy.say(line(n));
  assert.deepEqual([busy.told.length, busy.waiting()], [2, 0]);
  assert.deepEqual(busy.w.seen.statuses[0], { workspaceId: WS, bot: "ledger" });
  for (const status of [async () => { throw new Error("lost"); }, async () => ({ state: "maybe" }), () => new Promise(() => {})]) {
    const unsure = await office(t, { status });
    await unsure.say(line(1));
    assert.deepEqual([unsure.told.length, unsure.waiting(), unsure.w.live.size], [0, 1, 0]);
  }
  const older = await office(t, { status: undefined });
  await older.say(line(1));
  assert.deepEqual([older.told.length, older.waiting()], [1, 0]);
});

test("with Tex's own switch off, every message goes today's way at once and nothing waits", async (t) => {
  const o = await office(t, { wired: async () => ({ on: false }) });
  for (const n of [1, 2]) await o.say(line(n));
  assert.deepEqual([o.hooked.length, o.told.length, o.waiting(), o.count("ws_tex_batches"), o.due()], [2, 0, 0, 0, null]);
});

test("a restart in the middle of a wait drops nothing", async (t) => {
  const o = await office(t);
  for (const n of [1, 2]) await o.say(line(n));
  o.start();
  await o.end();
  assert.equal(o.told.length, 1);
  assert.equal(o.told[0].message.others.length, 1);
});

test("a hand-over Tex did not take is tried again, later each time, until it is", async (t) => {
  let up = false;
  const o = await office(t, { tex: async () => (up ? { taken: true, keeps: true } : { taken: false, keeps: false, why: "unreachable" }) });
  await o.say(line(1));
  const waits = [];
  for (let i = 0; i < 6; i += 1) {
    await o.end();
    waits.push((o.due() - o.at()) / MIN);
  }
  assert.deepEqual(waits, [1, 2, 4, 8, 15, 15]);
  assert.equal(MAX_RETRY_MS, 15 * MIN);
  assert.equal(o.waiting(), 1);
  up = true;
  // A person's line Tex would take now takes it along, and then nothing is left to try.
  await o.say(line(2, { from: "@ada" }));
  assert.deepEqual([o.waiting(), o.due(), o.told.at(-1).message.others.length], [0, null, 1]);
});

test("a message that comes while the others are handed over goes next, and is not lost or sent twice", async (t) => {
  let release;
  let first = true;
  const o = await office(t, { tex: async () => {
    if (first) {
      first = false;
      await new Promise((resolve) => (release = resolve));
    }
    return { taken: true, keeps: true };
  } });
  o.w.deps.timeoutMs = 5_000;
  await o.say(line(1));
  const ending = o.end();
  while (release === undefined) await new Promise((resolve) => setTimeout(resolve, 0));
  await o.say(line(2));
  await o.say(line(3, { from: "@ada" }));
  assert.equal(o.told.at(-1).message.others, undefined, "the ones already on their way are not taken again");
  release();
  await ending;
  assert.deepEqual([o.waiting(), o.due() <= o.at()], [1, true]);
  await o.end();
  assert.deepEqual(o.told.map((call) => call.message.note), [NOTE(1), NOTE(3), NOTE(2)]);
  assert.equal(o.waiting(), 0);
});

test("mail answered while it waited starts nothing; a line the list never showed still goes", async (t) => {
  let list = [`${NOTE(1)}\nt_1`];
  const o = await office(t, { open: () => list });
  await o.say(line(1));
  list = [];
  assert.equal((await o.end())[0].did, "answered");
  assert.deepEqual([o.told.length, o.waiting()], [0, 0]);
  await o.say(line(2));
  await o.end();
  assert.equal(o.told.length, 1);
  list = [`${NOTE(3)}\nt_3`];
  await o.say(line(3));
  list = null;
  await o.end();
  assert.equal(o.told.length, 2, "a list that can't be read drops nothing");
});

test("the bot's own list says what is still open: answered mail starts nothing", async (t) => {
  const o = await office(t);
  own(o.space);
  await ask(o.space);
  const seen = [];
  const real = texBatchHere(o.space.store, { tell: async (message) => (seen.push(message), { ok: true }), arm: () => {} });
  const card = o.space.store.areaRoutines.bots.cardOfMail("ledger");
  const later = Date.now() + 20 * MIN;
  const wait = () => real.opened(card, { bot: "ledger", note: MAIL_PATH, from: "planner", thread: "t_ask" });
  wait();
  assert.equal(o.count("ws_tex_waiting WHERE listed = 1"), 1);
  assert.equal((await real.run(later))[0].did, "told");
  real.settled({ botId: o.space.botId, upTo: 99 }, true);
  wait();
  o.space.store.sql.exec("DELETE FROM ws_bot_asks");
  assert.equal((await real.run(later))[0].did, "answered");
  assert.equal(seen.length, 1);
  await ask(o.space);
  wait();
  o.space.store.members.setMeta("identity", null);
  assert.equal((await real.run(later))[0].did, "told", "a list nobody can judge is not an empty one");
});

test("a bot moved back in the middle of a wait gets each message the way it went before, once", async (t) => {
  const o = await office(t);
  for (const n of [1, 2]) await o.say(line(n));
  await o.space.put(1, PATH, cardText({ system: "runner" }), 3);
  assert.equal((await o.end())[0].did, "moved");
  assert.deepEqual([o.hooked.length, o.told.length, o.waiting(), o.due()], [2, 0, 0, null]);
  await o.end();
  assert.equal(o.hooked.length, 2);
});

test("the flag turned off in the middle of a wait sends each the way it went before, once", async (t) => {
  let on = true;
  const o = await office(t, { wired: async () => ({ on }) });
  for (const n of [1, 2]) await o.say(line(n));
  on = false;
  await o.end();
  assert.deepEqual([o.hooked.length, o.told.length, o.waiting(), o.due()], [2, 0, 0, null]);
});

test("ATTACK: a bot that takes a freed name gets none of what waited for the one before", async (t) => {
  const o = await office(t);
  await o.say(line(1));
  await o.space.put(1, "bots/nora/books/about.md", cardText({ holder: "Books", mail_name: "books" }), 3);
  await o.space.put(2, PATH, cardText(), 3);
  Object.assign(o.w.current, { path: "bots/nora/ledger/about.md" });
  await o.say(line(2, { from: "@ada" }));
  assert.deepEqual([o.told.length, o.told[0].message.others], [1, undefined]);
  assert.equal(o.waiting(), 1);
  Object.assign(o.w.current, { path: "bots/nora/books/about.md", name: "Books" });
  await o.end();
  assert.deepEqual([o.told[1].bot, o.told[1].message.note], ["books", NOTE(1)]);
});

test("what waits is bounded, and what is handed over fits", async (t) => {
  const o = await office(t);
  for (let n = 0; n < MAX_WAITING + 10; n += 1) await o.say(line(n));
  assert.equal(o.waiting(), MAX_WAITING);
  await o.end();
  assert.equal(o.told[0].message.others.length, 20);
  assert.equal(o.waiting(), 0, "the rest are in the bot's own mail");
  const long = "n".repeat(300);
  const said = messageOf({ note: "a.md", others: Array(30).fill({ type: "work", note: long, area: long, topic: long, thread: long, plan: { secret: 1 }, text: "words" }) });
  assert.equal(JSON.stringify(said).length < 16 * 1024 && said.others.length > 5, true);
  assert.equal(/secret|words/.test(JSON.stringify(said)), false);
});

test("a turn lost with messages beside it is delivered again with them", async (t) => {
  const o = await office(t);
  for (const n of [1, 2]) await o.say(line(n));
  await o.end();
  assert.equal(await o.w.lost({ workspaceId: WS, botId: o.space.botId, lost: [{ run: o.told[0].grants[0], acted: false }] }), 200);
  assert.deepEqual(o.told[1].message.others, o.told[0].message.others);
});

test("Tex's word on a turn going is read strictly", () => {
  for (const state of ["idle", "running"]) assert.equal(botRun.readBotStatus({ state }), state);
  for (const bad of [null, "idle", {}, { state: "waiting" }, { state: ["idle"] }]) assert.equal(botRun.readBotStatus(bad), null);
});

test("an idle bot on Tex with open work is woken; one with a turn going, paused, or that can't say is left alone", async (t) => {
  const look = async ({ paused = false, spent = 0, ...options } = {}) => {
    const boxed = [];
    const o = await office(t, { ...options, env: { BOT_RUNNER: { fetch: async (url) => (boxed.push(String(url)), Response.json({ state: "idle", health: { ok: true } })) } } });
    own(o.space);
    await o.say(line(9, { from: "@ada" }));
    await o.space.settle();
    await ask(o.space);
    if (paused) await o.space.put(1, PATH, cardText({ paused: "true" }), 3);
    if (spent > 0) addSpend(o.space.store.sql, o.space.botId, spent * 1e6, Date.now());
    o.told.length = 0;
    const seen = await o.space.store.workWake.run(Date.now() + LOOK_MS + MIN);
    return { ...seen, told: o.told, boxed };
  };
  const idle = await look();
  assert.equal(idle.woke, true);
  assert.equal(idle.told[0].message.type, "work");
  assert.equal(Object.keys(idle.told[0].message.plan).length > 0, true);
  assert.deepEqual(idle.boxed.filter((url) => url.endsWith("/deliver")), [], "nothing goes to the box");
  for (const [options, why] of [
    [{ status: async () => ({ state: "running" }) }, "running"],
    [{ lines: { daily_limit: '"$5"' }, spent: 5 }, "limit"],
    [{ status: async () => { throw new Error("lost"); } }, "no_answer"],
    [{ status: undefined }, "no_answer"],
    [{ paused: true }, "paused"],
  ]) {
    const left = await look(options);
    assert.deepEqual([left.woke, left.why, left.told.length], [false, why, 0]);
  }
});

test("with Tex's own switch off a bot whose card names Tex is not looked at through Tex", async (t) => {
  const o = await office(t, { wired: async () => ({ on: false }) });
  await o.say(line(1, { from: "@ada" }));
  await o.space.settle();
  assert.equal(o.space.store.texBatch.onTex(o.space.store.areaRoutines.bots.cardOfMail("ledger")), false);
  assert.equal(o.space.store.workWake.wake(Date.now()), null);
  assert.equal(o.w.seen.statuses.length, 0);
});

test("staff mail keeps its identity across a batch and redelivery after a lost turn", async t => {
  const o = await office(t, { lines: { batch_minutes: "5" } });
  const resolve = o.w.deps.resolve;
  o.w.deps.resolve = async token => ({ ...await resolve(token), workspaces: [{ slug: "context-lc", role: "editor" }] });
  const mailOriginId = MAIL_ID + ":1795604400000";
  await o.say(Object.defineProperty(line(1), "mailOriginId", { value: mailOriginId }));
  await o.end();
  assert.equal(o.told[0].mailOriginId, mailOriginId);
  const run = o.told[0].grants[0];
  await o.w.lost({ workspaceId: WS, botId: o.space.botId, lost: [{ run, acted: false }] });
  assert.equal(o.told[1].mailOriginId, mailOriginId);
  assert.equal(o.told[1].originId, run);
  assert.notEqual(o.told[1].grants[0], run);
});

test("mail row IDs do not split legacy queue entries and a restricted note never supplies words", async t => {
  const o = await office(t);
  const mailOriginId = MAIL_ID + ":1795604400000";
  for (const id of [mailOriginId, MAIL_ID + ":1795604412345"]) {
    await o.say(Object.defineProperty(line(1), "mailOriginId", { value: id }));
  }
  assert.equal(o.waiting(), 1);
  await o.end();
  assert.equal(o.told[0].mailOriginId, mailOriginId);
  const resolve = o.w.deps.resolve;
  o.w.deps.resolve = async token => ({ ...await resolve(token), workspaces: [{ slug: "context-lc", role: "editor" }] });
  await o.say(Object.defineProperty(line(2, { from: "@ada" }), "mailOriginId", { value: mailOriginId }));
  assert.equal(o.told[1].message.text, undefined);
  assert.equal(o.told[1].mailOriginId, mailOriginId);
});
