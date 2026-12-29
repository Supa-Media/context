/**
 * The day's limit of a bot on Tex's system (`src/workspaceStore/texLimits.js`; SUPA-367): no run starts past it, its
 * person is told once, what came waits for the day to end or a raise, and nobody else's day is touched. The real object
 * and the real gate, with a stand-in for Tex (`texBotsWorld.mjs`). Fake values throughout.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { runAct } from "../src/botRunner/appRoute.js";
import { serveTexBotMessage } from "../src/botRunner/texBots.js";
import { addSpend, dayEnds } from "../src/workspaceStore/botSpend.js";
import { addToTotal } from "../src/workspaceStore/botsTotal.js";
import { texBatch } from "../src/workspaceStore/texBatch.js";
import { MAX_EXTRA_RUNS, TEX_LIMIT_OP, botDayLimit, texLimits } from "../src/workspaceStore/texLimits.js";
import { OTHER, PATH, WS, cardText, gateway, objectOf, quiet } from "./texBotsWorld.mjs";

/** Noon in New York, so a day has an evening left. */
const NOON = Date.UTC(2026, 11, 28, 17);
const NOTE = (n) => `areas/mail/n${n}.md`;
const line = (n, over = {}) => ({ bot: "ledger", note: NOTE(n), from: "planner", thread: `t_${n}`, text: `words ${n}`, ...over });
/** A person's own line: they are waiting. */
const said = (n) => line(n, { from: "@nora", human: true });
const RUN = (n) => String(n).padStart(64, "0");

/** One bot with a $5 limit, on one clock. `mail` answers the mail step. */
async function office(t, { lines = {}, workspaceId = WS, mail = () => ({}), ...options } = {}) {
  quiet(t);
  t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true, status: 200 }));
  const w = gateway({ status: async () => ({ state: "idle" }), ...options });
  const mails = [];
  w.deps.callTool = async (call, _store, session) => {
    mails.push({ path: call.arguments.path, topic: call.arguments.args.topic, text: call.arguments.args.text, live: w.live.size, by: session.actorClientId });
    return mail(mails.length);
  };
  const TexBotGate = { fetch: async (_url, init) => await serveTexBotMessage(new Request("https://tex-bots/message", init), w.env, w.deps) };
  const space = await objectOf(workspaceId, { lines: { daily_limit: '"$5"', ...lines }, exports: { TexBotGate }, env: { TEXTING: w.env.TEXTING } });
  w.objects.set(workspaceId, space);
  let clock = NOON;
  const { store } = space;
  store.texBatch = texBatch(store, { tell: store.tellTexAgain, now: () => clock });
  store.texLimits = texLimits(store, { now: () => clock });
  return {
    w, space, store, mails, told: w.seen.told,
    ask: async (fields) => await space.call(TEX_LIMIT_OP, { bot: "ledger", ...fields }),
    spend: (usd, botId = space.botId) => addSpend(store.sql, botId, usd * 1e6, clock),
    say: async (message) => await store.tellTexAgain(message),
    waiting: () => Number(store.sql.exec("SELECT COUNT(*) AS n FROM ws_tex_waiting").toArray()[0].n),
    due: () => store.texBatch.wake(),
    at: () => clock,
    tick: (ms) => (clock += ms),
    end: async () => ((clock = Math.max(clock, store.texBatch.wake() ?? clock)), await store.texBatch.run()),
  };
}

test("under its limit a bot runs, and one cent short of it still does", async (t) => {
  const o = await office(t);
  o.spend(4.99);
  await o.say(line(1, { from: "@ada" }));
  assert.deepEqual([o.told.length, o.mails.length], [1, 0]);
});

test("at its limit nothing starts: its person hears once, and what came goes after midnight Eastern as one turn", async (t) => {
  const o = await office(t);
  o.spend(5);
  for (const n of [1, 2, 3]) assert.deepEqual(await o.say(line(n, { from: "@ada" })), { ok: true, status: 200 });
  assert.equal(o.told.length, 0, "Tex is asked for nothing");
  assert.equal(o.w.live.size, 0, "each grant minted to ask is ended");
  assert.equal(o.mails.length, 1);
  assert.deepEqual([o.mails[0].path, o.mails[0].topic, o.mails[0].live], ["bots/nora/ledger/mail/nora.md", "Paused at my daily limit", 1]);
  assert.match(o.mails[0].text, /\$5 of my \$5 limit/);
  assert.deepEqual([o.waiting(), o.due()], [3, dayEnds(NOON)]);
  assert.equal(new Date(o.due()).toISOString(), "2026-12-29T05:00:00.000Z");
  assert.deepEqual(await o.store.texBatch.run(), [], "not before");
  await o.end();
  assert.equal(o.told.length, 1);
  assert.deepEqual([o.told[0].message.note, o.told[0].message.others.map((each) => each.note)], [NOTE(1), [NOTE(2), NOTE(3)]]);
  assert.equal(o.waiting(), 0);
  o.spend(5);
  await o.say(line(4, { from: "@ada" }));
  assert.equal(o.mails.length, 2, "another day is told again");
});

test("at all the bots' total nothing starts, whatever the bot has left; a bot on a computer's sign-in goes on", async (t) => {
  const o = await office(t);
  o.store.areaRoutines.bots.dailyTotal = () => 30;
  addToTotal(o.store.sql, 30e6, NOON);
  await o.say(line(1, { from: "@ada" }));
  assert.deepEqual([o.told.length, o.waiting(), o.due()], [0, 1, dayEnds(NOON)]);
  assert.match(o.mails[0].text, /all the bots together reached their \$30 total/);
  await o.say(said(2));
  assert.equal(o.told.length, 1, "a person's own line still starts a run");
  o.store.areaRoutines.bots.dailyTotal = () => { throw new Error("unread"); };
  assert.deepEqual(await o.ask({ act: "today" }), { ok: false });

  const lent = await office(t, { lines: { harness: "claude-code", runs_on: "computer", billing: "subscription" } });
  lent.store.areaRoutines.bots.dailyTotal = () => 30;
  addToTotal(lent.store.sql, 30e6, NOON);
  assert.equal((await lent.ask({ act: "today" })).over, false);
});

test("a wait that ends past the limit is kept, not lost and not tried every minute", async (t) => {
  const o = await office(t);
  await o.say(line(1));
  o.spend(6);
  await o.end();
  assert.deepEqual([o.told.length, o.waiting(), o.due(), o.mails.length], [0, 1, dayEnds(NOON), 1]);
  await o.say(line(2));
  assert.deepEqual([o.waiting(), o.due()], [2, dayEnds(NOON)], "the next joins it");
});

test("a raise starts what was held, and the raised limit is met and told again", async (t) => {
  const o = await office(t);
  o.spend(5);
  await o.say(line(1, { from: "@ada" }));
  assert.deepEqual(await o.ask({ act: "raise", usd: 5 }), { ok: true, raisedUsd: 5 });
  assert.equal(o.due(), o.at());
  await o.end();
  assert.equal(o.told.length, 1);
  o.spend(5);
  await o.say(line(2, { from: "@ada" }));
  assert.deepEqual([o.told.length, o.mails.length], [1, 2]);
  for (const usd of [0, -5, NaN, "5", 1000, undefined]) assert.deepEqual(await o.ask({ act: "raise", usd }), { ok: false });
  o.tick(24 * 60 * 60 * 1000);
  assert.equal((await o.ask({ act: "today" })).limitUsd, 5, "a raise is for its day");
});

test("a person's own line still starts a run past the limit, and only that run is let by", async (t) => {
  const o = await office(t);
  o.spend(7);
  await o.say(line(1, { from: "@ada" }));
  assert.equal(o.told.length, 0);
  await o.say(said(2));
  assert.equal(o.told.length, 1);
  assert.deepEqual(o.told[0].message.others.map((each) => each.note), [NOTE(1)], "what waited goes along");
  const run = o.told[0].grants[0];
  const card = { daily_limit: "$5" };
  assert.equal(botDayLimit(o.store.sql, o.space.botId, card, NOON, run).exempt, true);
  assert.equal(botDayLimit(o.store.sql, o.space.botId, card, NOON, RUN(9)).exempt, false, "ATTACK: another run");
  assert.equal(botDayLimit(o.store.sql, "0199a000-0000-7000-8000-000000000077", card, NOON, run).exempt, false, "ATTACK: another bot");
  assert.equal(botDayLimit(o.store.sql, o.space.botId, card, dayEnds(NOON), run).exempt, false, "another day");
});

test("runs past the limit are counted, and one that never started is given back", async (t) => {
  let taken = false;
  const o = await office(t, { tex: async () => ({ taken, keeps: taken }) });
  o.spend(7);
  await o.say(said(1));
  const extra = () => Number(o.store.sql.exec("SELECT extra FROM ws_tex_limits").toArray()[0].extra);
  assert.equal(extra(), 0);
  taken = true;
  for (let n = 0; n < MAX_EXTRA_RUNS; n += 1) await o.say(said(n));
  assert.equal(extra(), MAX_EXTRA_RUNS);
  const before = o.told.length;
  await o.say(said(99));
  assert.deepEqual([o.told.length, extra(), o.waiting()], [before, MAX_EXTRA_RUNS, 1]);
});

test("ATTACK: only a person's urgent line goes past the limit, whatever else a message says", async (t) => {
  const o = await office(t);
  o.spend(5);
  await o.say(line(1, { from: "@nora", human: "true" }));
  await o.say(line(2, { from: "planner", urgency: "urgent", interrupt: true }));
  assert.equal(o.told.length, 0);
  assert.equal((await o.w.message({ human: "yes" })).status, 400);
  for (const run of [undefined, "", "x", 7]) assert.deepEqual(await o.ask({ act: "check", run, human: true }), { ok: false });
});

test("spend that can't be read starts nothing, tells nobody and loses nothing", async (t) => {
  const o = await office(t);
  o.store.texLimits = texLimits(o.store, { now: () => NOON, spent: () => { throw new Error("busy"); } });
  assert.equal((await o.say(line(1, { from: "@ada" }))).ok, false, "said as not taken");
  await o.say(line(2));
  await o.end();
  assert.deepEqual([o.told.length, o.mails.length, o.w.live.size, o.waiting()], [0, 0, 0, 1]);
  assert.deepEqual(await o.ask({ act: "today" }), { ok: false });
});

test("a notice that could not be written is tried again by the next, never twice at once", async (t) => {
  const o = await office(t, { mail: (n) => (n === 1 ? { isError: true, content: [{ text: "busy" }] } : {}) });
  o.spend(5);
  for (const n of [1, 2, 3]) await o.say(line(n, { from: "@ada" }));
  assert.equal(o.mails.length, 2);
  const [a, b] = await Promise.all([1, 2].map(() => o.ask({ act: "tell", limit: "daily_cap", userId: "u_nora" })));
  assert.deepEqual([a.first, b.first].sort(), [false, true]);
});

test("a person's own cap, which Tex meets, is told once for all their bots here, and each bot's messages wait", async (t) => {
  const until = NOON + 60 * 60 * 1000;
  const o = await office(t, { tex: async () => ({ taken: false, keeps: false, why: "daily_limit", limit: "daily_cap", until }) });
  const books = "bots/nora/books/about.md";
  await o.space.put(2, books, cardText({ holder: "Books", mail_name: "books" }));
  await o.say(line(1, { from: "@ada" }));
  Object.assign(o.w.current, { path: books, name: "Books" });
  await o.say(line(2, { bot: "books", from: "@ada" }));
  assert.equal(o.told.length, 2);
  assert.equal(o.mails.length, 1);
  assert.match(o.mails[0].topic, /today's use is used up/);
  assert.deepEqual([o.w.live.size, o.w.seen.kept.size, o.waiting(), o.due()], [0, 0, 2, until]);
});

test("Tex's word on when a day ends never holds a message past it", async (t) => {
  for (const until of [NOON + 90 * 24 * 60 * 60 * 1000, 5, undefined]) {
    const o = await office(t, { tex: async () => ({ taken: false, keeps: false, why: "daily_limit", limit: "bot_limit", ...(until === undefined ? {} : { until }) }) });
    await o.say(line(1, { from: "@ada" }));
    assert.deepEqual([o.waiting(), o.due(), o.mails.length], [1, dayEnds(NOON), 1]);
  }
});

test("a turn a limit stopped before it did anything waits for the day, and its person is told on a grant of its own", async (t) => {
  const o = await office(t);
  await o.say(line(1, { from: "@ada" }));
  o.spend(5);
  const lost = { workspaceId: WS, botId: o.space.botId, lost: [{ run: o.told[0].grants[0], acted: false, limit: "bot_limit", until: dayEnds(NOON) }] };
  assert.equal(await o.w.lost(lost), 200);
  assert.deepEqual([o.told.length, o.waiting(), o.due(), o.mails.length], [1, 1, dayEnds(NOON), 1]);
  assert.equal(o.w.live.size, 0, "the telling grant is ended too, by its hash");
  assert.equal(o.w.seen.ended.every((grants) => grants?.length === 1), true, "each end names its one grant");
  assert.equal(await o.w.lost(lost), 200);
  assert.deepEqual([o.waiting(), o.mails.length], [1, 1], "reported twice, held and told once");
  await o.end();
  assert.deepEqual([o.told.length, o.told[1].message.note], [2, NOTE(1)]);
});

test("a turn the person's own cap stopped is not offered to Tex again the same day", async (t) => {
  const o = await office(t);
  await o.say(line(1, { from: "@ada" }));
  const until = NOON + 60 * 60 * 1000;
  assert.equal(await o.w.lost({ workspaceId: WS, botId: o.space.botId, lost: [{ run: o.told[0].grants[0], acted: false, limit: "daily_cap", until }] }), 200);
  assert.deepEqual([o.told.length, o.waiting(), o.due(), o.mails.length], [1, 1, until, 1]);
});

test("a turn a limit stopped after it acted is told, and never run again", async (t) => {
  const o = await office(t);
  await o.say(line(1, { from: "@ada" }));
  o.spend(5);
  assert.equal(await o.w.lost({ workspaceId: WS, botId: o.space.botId, lost: [{ run: o.told[0].grants[0], acted: true, limit: "bot_limit" }] }), 200);
  assert.deepEqual([o.waiting(), o.due(), o.mails.length], [0, null, 1]);
});

test("ATTACK: one bot's spend, raise and run are not another's, nor another workspace's", async (t) => {
  const o = await office(t);
  const books = "bots/nora/books/about.md";
  const booksId = await o.space.put(2, books, cardText({ holder: "Books", mail_name: "books", daily_limit: '"$5"' }));
  const there = await office(t, { workspaceId: OTHER });
  o.spend(5);
  await o.ask({ act: "raise", bot: "books", usd: 5 });
  assert.deepEqual([(await o.ask({ act: "today" })).over, (await o.ask({ act: "today", bot: "books" })).over], [true, false]);
  assert.equal((await o.ask({ act: "today", bot: "books" })).limitUsd, 10);
  assert.deepEqual([(await there.ask({ act: "today" })).spentUsd, (await there.ask({ act: "today" })).limitUsd], [0, 5]);
  assert.deepEqual(await o.ask({ act: "raise", bot: "nobody", usd: 5 }), { ok: false });
  // A bot that takes the freed name starts its own day.
  await o.space.put(2, books, cardText({ holder: "Old", mail_name: "old", daily_limit: '"$5"' }), 3);
  await o.space.put(3, PATH.replace("ledger", "new"), cardText({ holder: "New", mail_name: "books", daily_limit: '"$5"' }), 3);
  assert.equal((await o.ask({ act: "today", bot: "books" })).limitUsd, 5);
  assert.notEqual(booksId, null);
});

test("a bot off Tex's system has no day here, and the box still counts it", async (t) => {
  const o = await office(t, { lines: { system: "runner" } });
  for (const act of ["today", "check", "raise", "tell"]) assert.equal((await o.ask({ act, run: RUN(1), usd: 5, limit: "bot_limit" })).ok, false);
  assert.deepEqual(await o.ask({ act: "constructor" }), { ok: false });
});

test("the panel's status and Raise for today use this count with the flag on, and the box's with it off", async (t) => {
  quiet(t);
  const { withPrivacyAuthority } = await import("../src/store/privacyAuthority.js");
  const { createMemoryStore } = await import("./gmailSync/fixtures.mjs");
  const { withServedTree } = await import("./servedTree.mjs");
  const world = async (system = "tex", name = "@nora") => {
    const base = createMemoryStore();
    await base.put(PATH, cardText({ daily_limit: '"$5"', system }));
    const store = withPrivacyAuthority(withServedTree(base), { rules: { etag: "r", accessVersion: 1, folders: [{ prefix: "bots", visibility: "team" }], notes: [] }, async setAccess() { return { ok: true, version: 2 }; } });
    store.actor = { workspaceId: WS, workspaceKind: "shared", role: "owner", name };
    const asked = [];
    const boxed = [];
    const env = { CONTEXT_BOT_RUNNER: "on", BOT_RUNNER: { fetch: async (url) => (boxed.push(new URL(url).pathname), Response.json({ state: "idle", spentUsd: 0, raisedUsd: 0 })) } };
    const openWorkspace = (_env, id) => ({ texLimit: async (fields) => (asked.push({ id, ...fields }), fields.act === "raise" ? { ok: true, raisedUsd: 5 } : { ok: true, spentUsd: 5, limitUsd: 5, raisedUsd: 0, over: true }) });
    const session = { workspaceId: WS, workspaceSlug: "crew", scopes: ["context:read", "context:write"] };
    const act = async (op) => await runAct({ op, bot: "ledger" }, store, session, env, { openWorkspace });
    return { act, asked, boxed };
  };
  const on = await world();
  assert.deepEqual([(await on.act("status"))[0].run.spentUsd, (await on.act("status"))[0].run.state], [5, "paused"]);
  assert.deepEqual((await on.act("raise"))[0], { ok: true, raisedUsd: 5 });
  assert.deepEqual([on.asked.at(-1).id, on.asked.at(-1).act, on.asked.at(-1).bot, on.boxed.includes("/raise")], [WS, "raise", "ledger", false]);
  const runner = await world("runner");
  await runner.act("status");
  await runner.act("raise");
  assert.deepEqual([runner.asked.length, runner.boxed.includes("/raise")], [0, true]);
  const kim = await world("tex", "@kim");
  assert.equal((await kim.act("raise"))[0].ok, undefined, "ATTACK: somebody else's raise");
  assert.equal(kim.asked.length, 0);
});
