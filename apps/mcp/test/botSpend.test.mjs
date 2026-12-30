/**
 * What a bot that runs on Tex spent today, and a deleted bot forgotten by Tex (SUPA-367): the rows in the workspace's own
 * object (`workspaceStore/botSpend.js`, `botStores.js`), the gateway's side (`botRunner/spend.js`), and the two doors that
 * spend (`tools/texModel.js`, `http/planModelDoor.js`). The attacks: another person's bot, a call that names whose
 * spend it is, a count that can't be read taken for nothing spent, and a deletion Tex never heard of.
 *
 * Sabotage (2026-12-24, each undone after): over always false; an unreadable count passed as fine; an unwritten one
 * answered as kept; Tex's `botForget` answer not checked, or never asked; the spend ops let through the control plane's
 * door; a negative count taken; a report's key ignored; any bot found by name alone; the plan door's check removed. Each failed a test here.
 */
import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { savepoints } from "./durableSqlite.mjs";
import { openFlashCharge, openFlashReceipt } from "../src/workspaceStore/flashCharge.js";
import { botSpendOf, botsTotalHere, botSpentHere, countBotSpend, countBoxUse, spendMicroUsd } from "../src/botRunner/spend.js";
import { countedBody } from "../../../packages/shared/src/answerUsage.cjs";
import botRunner from "../../../packages/shared/src/botRunner.cjs";
import { ModelError } from "../src/models/client.js";
import { texObjects } from "../src/texStore/objects.js";
import { texModelAction } from "../src/tools/texModel.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { bindingRows } from "../src/workspaceStore/bindingRows.js";
import { botDirectory } from "../src/workspaceStore/botDirectory.js";
import { totalOf } from "../src/workspaceStore/botsTotal.js";
import { botSpentToday, dayEnds } from "../src/workspaceStore/botSpend.js";
import { erasedBotStores, noteErasedBots, wipeBotStores } from "../src/workspaceStore/botStores.js";
import { handleWorkspaceStoreDoor } from "../src/workspaceStore/door.js";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { workspaceMarks } from "../src/workspaceStore/marks.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { personRows } from "../src/workspaceStore/personRows.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { texLimits } from "../src/workspaceStore/texLimits.js";
import { sha256Hex } from "../src/controlPlane/client.js";
import { projectDays } from "../src/workspaceStore/projectUse.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { card, logged, runOf, sessionOf, world as cardWorld, WS } from "./texBotWorld.mjs";
import { durableSql } from "./texStoreFixture.mjs";

const id = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const [LEDGER, MONEY] = [id(1), id(2)];
const AI = { AI_GATEWAY_ACCOUNT_ID: "0123456789abcdef0123456789abcdef", AI_GATEWAY_ID: "context-gw", AI_GATEWAY_TOKEN: `gw-token-${"a".repeat(20)}` };
const BODY = { model: "claude-sonnet-5-6", max_tokens: 100, messages: [{ role: "user", content: [{ type: "text", text: "hello" }] }] };
/** A round of a million tokens in on Sonnet: two dollars. */
const answer = (tokens = 1_000_000) => ({ status: 200, text: JSON.stringify({ usage: { input_tokens: tokens, output_tokens: 0 } }) });

/** Nora's workspace object, with her bot `ledger` and Kim's `money`, and a run's store reaching it. */
async function spendWorld({ limit = "5" } = {}) {
  const sql = durableSql();
  const objects = texObjects(sql);
  const cards = [
    { path: "bots/nora/ledger/about.md", slug: "ledger", ownerFolder: "nora", props: { daily_limit: limit }, id: LEDGER },
    { path: "bots/kim/money/about.md", slug: "money", ownerFolder: "kim", props: {}, id: MONEY },
  ];
  const store = {
    sql, objects, facts: workspaceFacts(sql, objects), rows: workspaceRows(sql), person: personRows(sql), members: workspaceMembers(sql), binding: bindingRows(sql), marks: workspaceMarks(sql),
    mirror: mirrorOutbox(sql), transact: (fn) => fn(), flushMirror: async () => ({ done: true }), mirrorSoon: async () => {}, areaRoutines: { bots: { cards: () => cards } },
  };
  let down = false;
  const env = { WORKSPACE_STORE: { idFromName: (name) => ({ name, toString: () => name }), get: () => ({ fetch: async (request) => { if (down) throw new Error("object unavailable"); return await serveWorkspaceStore(store, request); } }) } };
  const client = workspaceClient(env, WS);
  await client.setHome("object");
  store.rows.pinWorkspace(WS);
  store.rows.put([{ id: "d", path: "bots", kind: "folder", at: 1 }, ...cards.map((each) => ({ id: `f-${each.id}`, path: each.path, kind: "file", at: 2, storageKey: `notes/${each.id}.md`, noteId: each.id, etag: "e" }))]);
  store.rows.putRules({ etag: "m.1", accessVersion: 1, folders: [{ prefix: "bots", visibility: "team" }], notes: [] });
  store.rows.markBackfilled(1);
  const storeOf = (session, name = "@nora") => ({ actor: { workspaceId: WS, userId: session.actorUserId, name }, objectReading: { client, home: "object", scope: "team", names: [], workspaceId: WS, userId: session.actorUserId } });
  const usd = (bot = LEDGER) => botSpentToday(sql, bot).usd;
  return { sql, store, cards, env, client, storeOf, usd, down: (value) => { down = value; } };
}
/** One `tex_model` call of a bot's run, against a person's meter that always allows. */
async function model(w, args, { session = runOf("ledger"), name, send = async () => answer() } = {}) {
  const asked = [];
  const controlPlane = { startBuiltinTurn: async () => (asked.push("start"), { allowed: true }), recordBuiltinUsage: async () => (asked.push("meter"), true) };
  const result = await texModelAction({ purpose: "bot-run", ...args }, session, { env: AI, controlPlane, store: w.storeOf(session, name), send: async (body) => (asked.push("sent"), await send(body)) });
  return { ...result, asked };
}

test("the prices and weights are the box's, and a model with no price is never free", () => {
  assert.equal(spendMicroUsd("anthropic/claude-opus-5-6", { input: 1e6, output: 1e6 }), 24e6);
  assert.equal(spendMicroUsd("claude-sonnet-5-6-20261201", { input: 0, cacheWrite: 1e6, cacheRead: 1e6 }), 2.7e6);
  assert.equal(spendMicroUsd("somebody/new-model", { input: 1e6 }), 4e6);
  assert.equal(spendMicroUsd(null, null), 0);
});

test("a day is Eastern, and ends at midnight there in summer, in winter and over a clock change", () => {
  for (const [now, end] of [["2026-12-24T21:00:00Z", "2026-12-25T05:00:00Z"], ["2026-07-01T03:59:59Z", "2026-07-01T04:00:00Z"], ["2026-11-01T04:30:00Z", "2026-11-02T05:00:00Z"], ["2026-03-08T05:00:00Z", "2026-03-09T04:00:00Z"]]) {
    assert.equal(new Date(dayEnds(Date.parse(now))).toISOString(), new Date(end).toISOString(), now);
  }
  const sql = durableSql();
  assert.deepEqual(botSpentToday(sql, LEDGER, Date.parse("2026-12-25T04:59:00Z")), { usd: 0, day: "2026-12-24" });
});

test("each round is counted on its own bot, and the one past the card's limit is refused until midnight", async () => {
  const w = await spendWorld({ limit: "3" });
  assert.equal((await model(w, { op: "round", body: BODY })).isError, undefined);
  assert.deepEqual([w.usd(), w.usd(MONEY)], [2, 0]);
  assert.equal((await model(w, { op: "round", body: BODY })).isError, undefined, "under the limit when it was asked");
  const over = await model(w, { op: "round", body: BODY });
  assert.deepEqual([over.isError, over.structuredContent.refused, over.asked], [true, "bot_limit", []], "nothing sent, nothing counted on the person");
  assert.ok(over.structuredContent.until > Date.now());
  const start = await model(w, { op: "start" });
  assert.deepEqual([start.structuredContent.allowed, start.structuredContent.reason, start.asked], [false, "bot_limit", []]);
  w.cards[0].props = { daily_limit: "10" };
  assert.equal((await model(w, { op: "start" })).structuredContent.allowed, true, "a raised limit counts at once");
  // Yesterday's spend is not today's.
  w.sql.exec("UPDATE ws_bot_spend SET day = '2020-01-01', micro_usd = 99000000");
  assert.equal((await model(w, { op: "start" })).structuredContent.allowed, true);
});

test("a count that can't be read runs nothing, and one that can't be written hands nothing back", async () => {
  const w = await spendWorld();
  w.down(true);
  for (const args of [{ op: "start" }, { op: "round", body: BODY }]) {
    const lost = await model(w, args);
    assert.deepEqual([lost.isError, lost.structuredContent, lost.asked], [true, undefined, []], args.op);
  }
  w.down(false);
  const { answer: unwritten } = await logged(() => model(w, { op: "round", body: BODY }, { send: async () => (w.down(true), answer()) }));
  assert.deepEqual([unwritten.isError, unwritten.structuredContent, unwritten.asked], [true, undefined, ["start", "sent"]]);
  const { answer: report } = await logged(() => model(w, { op: "meter", model: "anthropic/claude-sonnet-5-6", usage: { input: 1e6 } }));
  assert.deepEqual([report.isError, report.asked], [true, []], "a helper's report is sent again");
  w.down(false);
  await model(w, { op: "meter", model: "anthropic/claude-sonnet-5-6", usage: { input: 1e6 } });
  assert.equal(w.usd(), 2);
});

test("rounds that were sent and say no cost are counted as an estimate, and reach the bot's limit", async () => {
  const words = { ...BODY, messages: [{ role: "user", content: [{ type: "text", text: "word ".repeat(200_000) }] }] };
  const timedOut = async () => { throw new ModelError("gateway timed out"); };
  const failures = {
    "a timeout": timedOut,
    "a request lost on the way": async () => { throw new ModelError("gateway request failed"); },
    "a server error": async () => ({ status: 500, text: "{}" }),
    "no status": async () => ({ status: null, text: null }),
    "a 200 too large to read": async () => ({ status: 200, text: null }),
    "a 200 with no usage": async () => ({ status: 200, text: "{}" }),
  };
  for (const [kind, send] of Object.entries(failures)) {
    const w = await spendWorld({ limit: "3" });
    let sent = 0;
    let last;
    for (let at = 0; at < 20; at += 1) {
      last = await model(w, { op: "round", body: words }, { send: async () => (sent += 1, await send()) });
      if (last.structuredContent?.refused) break;
    }
    // A million characters is some 370,000 tokens in: about 75 cents a round on Sonnet.
    assert.deepEqual([last.structuredContent?.refused, sent], ["bot_limit", 5], kind);
    assert.equal((await model(w, { op: "start" })).structuredContent.reason, "bot_limit", kind);
  }
  const w = await spendWorld();
  await model(w, { op: "round", body: BODY }, { send: timedOut });
  assert.ok(w.usd() > 0 && w.usd() < 0.001, "a small round is a small estimate");
});

test("a refusal nobody bills counts nothing, a known cost is never an estimate, and the person's meter is told no guess", async () => {
  const w = await spendWorld();
  for (const status of [400, 401, 403, 404, 413, 429, 529]) await model(w, { op: "round", body: BODY }, { send: async () => ({ status, text: "{}" }) });
  assert.equal(w.usd(), 0);
  await model(w, { op: "round", body: BODY }, { send: async () => answer(500_000) });
  assert.equal(w.usd(), 1);
  const told = [];
  const controlPlane = { startBuiltinTurn: async () => ({ allowed: true }), recordBuiltinUsage: async (_token, _workspace, usage) => (told.push(usage), true) };
  const session = runOf("ledger");
  await texModelAction({ purpose: "bot-run", op: "round", body: BODY }, session, { env: AI, controlPlane, store: w.storeOf(session), send: async () => { throw new ModelError("gateway timed out"); } });
  assert.deepEqual([told.length, told[0].input, told[0].failed], [1, 0, true]);
});

test("failed turns Tex ran on its own keys and reports with no size reach the limit too", async () => {
  const w = await spendWorld({ limit: "3" });
  const report = () => model(w, { op: "meter", model: "anthropic/claude-sonnet-5-6", usage: null, failed: true });
  await report();
  assert.equal(w.usd(), 0.2);
  for (let at = 0; at < 14; at += 1) await report();
  assert.equal((await model(w, { op: "start" })).structuredContent.reason, "bot_limit");
});

test("a run counts on its own person's bot alone, whatever the call or the bot's name says", async () => {
  const w = await spendWorld();
  await model(w, { op: "round", body: BODY, bot: "money", workspaceId: "ws_other" });
  assert.deepEqual([w.usd(), w.usd(MONEY)], [2, 0]);
  // Nora's run signed as Kim's bot is nobody's, so nothing runs.
  const other = await model(w, { op: "round", body: BODY }, { session: runOf("money") });
  assert.deepEqual([other.isError, other.asked, w.usd(MONEY)], [true, [], 0]);
  await assert.rejects(botSpendOf(w.storeOf(sessionOf()), sessionOf()).add("claude-opus-5-6", { input: 1 }), /no count here/);
  const bad = await w.client.botSpend.add({ scope: "team", groups: [], audience: "member", bot: "ledger", handles: ["@nora"], microUsd: -5 });
  assert.equal(bad.served, false, "a count never goes down");
});

test("what a helper spent in the bot's box joins the same count, each report once", async () => {
  const w = await spendWorld({ limit: "5" });
  await model(w, { op: "round", body: BODY });
  const report = { owner: "nora", bot: "ledger", usd: 2.5, key: "run-1:h-1" };
  assert.deepEqual(await countBotSpend(w.env, WS, report), { usd: 4.5 });
  // A lost answer is asked again, also once the day it was first counted in is over.
  assert.deepEqual(await countBotSpend(w.env, WS, report), { usd: 4.5 });
  w.sql.exec("UPDATE ws_bot_spend SET day = '2020-01-01'");
  assert.deepEqual(await countBotSpend(w.env, WS, report), { usd: 0 });
  w.sql.exec("DELETE FROM ws_bot_spend");
  await countBotSpend(w.env, WS, { ...report, usd: 5, key: "run-1:h-2" });
  assert.equal((await botSpentHere(w.env, WS, { owner: "@nora", bot: "ledger" })).over, true);
  assert.equal((await model(w, { op: "start" })).structuredContent.reason, "bot_limit");
  // The same key on another bot is another report; somebody else's bot, a bad key and no money are none.
  await countBotSpend(w.env, WS, { ...report, owner: "kim", bot: "money" });
  assert.equal(w.usd(MONEY), 2.5);
  for (const bad of [{ owner: "kim" }, { owner: "" }, { key: "" }, { key: "a b" }, { usd: -1 }, { usd: Number.NaN }]) await assert.rejects(countBotSpend(w.env, WS, { ...report, ...bad }), JSON.stringify(bad));
  w.down(true);
  await assert.rejects(botSpentHere(w.env, WS, report));
});

test("one report counts on the bot and on its run's projects once, and only when the gateway itself says so", async () => {
  const w = await spendWorld();
  const use = { projects: ["SUPA-7"], part: "helper", fresh: 90, cacheWrite: 10, cacheRead: 500, output: 7 };
  const report = { owner: "nora", bot: "ledger", usd: 2.5, key: "run-1:h-1", use };
  const kept = () => projectDays(w.sql).map(({ day: _day, ...row }) => row);
  await countBotSpend(w.env, WS, report);
  await countBotSpend(w.env, WS, report);
  assert.deepEqual(kept(), [{ project: "SUPA-7", part: "helper", runs: 0, answers: 1, fresh: 100, cached: 500, output: 7, usd: 2.5 }]);
  // A malformed use is dropped, and the bot's own count stands.
  assert.deepEqual(await countBotSpend(w.env, WS, { ...report, key: "run-1:h-2", use: { ...use, output: -1 } }), { usd: 5 });
  const member = { scope: "private", groups: [], audience: "member", bot: "ledger", handles: ["@nora"] };
  assert.equal((await w.client.botSpend.add({ ...member, microUsd: 1, use })).served, true);
  assert.equal(kept()[0].answers, 1);
});

test("an answer in a bot's box is counted on its projects by folder, with its own dollars, and never on the limit", async () => {
  const w = await spendWorld();
  const use = { part: "helper", run: "r1:t-2", named: ["nowhere"], fresh: 90, cacheWrite: 10, cacheRead: 500, output: 7, microUsd: 30_000 };
  const box = { owner: "@nora", bot: "ledger" };
  const kept = () => projectDays(w.sql).map(({ day: _day, ...row }) => row);
  await countBoxUse(w.env, WS, { ...box, key: "use:1", use });
  await countBoxUse(w.env, WS, { ...box, key: "use:1", use });
  await countBoxUse(w.env, WS, { ...box, key: "use:2", use });
  assert.deepEqual(kept(), [{ project: "?", part: "helper", runs: 1, answers: 2, fresh: 200, cached: 1000, output: 14, usd: 0.06 }]);
  assert.equal(w.usd(), 0, "the box keeps the limit's count itself");
  await countBoxUse(w.env, WS, { ...box, key: "use:3", use: { ...use, part: "turn", run: "r1", named: [] } });
  assert.deepEqual(kept().map(({ project, part, runs }) => [project, part, runs]), [["?", "helper", 1], [`bot:${LEDGER}`, "turn", 1]]);
  for (const bad of [{ microUsd: -1 }, { microUsd: 1.5 }, { run: "a b" }, { run: 7 }, { fresh: "9" }, { part: "x" }]) await countBoxUse(w.env, WS, { ...box, key: `use:${JSON.stringify(bad).replace(/[^\w]/g, "")}`, use: { ...use, ...bad } });
  assert.equal(kept().reduce((sum, row) => sum + row.answers, 0), 3, "a malformed one is dropped");
  await assert.rejects(countBoxUse(w.env, WS, { ...box, owner: "@kim", key: "use:9", use }));
  await assert.rejects(countBoxUse(w.env, WS, { ...box, key: "", use }));
});

test("all the bots share one day's total: a key's answers and a run on Tex count on it, a sign-in's never do", async () => {
  const w = await spendWorld({ limit: "50" });
  const box = { owner: "@nora", bot: "ledger" };
  const kim = { owner: "@kim", bot: "money" };
  const use = (usd) => ({ part: "turn", named: [], fresh: 1, cacheWrite: 0, cacheRead: 0, output: 1, microUsd: usd * 1e6 });
  assert.equal(await botsTotalHere(w.env, WS, box), null, "no line, no total");
  await assert.rejects(botsTotalHere({}, WS, box), "no workspace object is not no total");
  w.store.areaRoutines.bots.agentCacheFloor = () => "50";
  assert.equal((await botSpentHere(w.env, WS, box, { box: true })).agentCacheFloor, "50");
  w.store.areaRoutines.bots.dailyTotal = () => "$10";
  await countBoxUse(w.env, WS, { ...box, key: "use:1", use: use(4) });
  assert.equal((await botsTotalHere(w.env, WS, box)).paidUsd, 0, "a card on a sign-in pays nothing");
  for (const card of w.cards) card.props = { daily_limit: "50", billing: "deepseek-key" };
  await countBoxUse(w.env, WS, { ...box, key: "use:2", use: use(4) });
  await countBoxUse(w.env, WS, { ...box, key: "use:2", use: use(4) });
  await countBoxUse(w.env, WS, { ...kim, key: "use:3", use: use(3) });
  assert.deepEqual(await botsTotalHere(w.env, WS, kim), { totalUsd: 10, paidUsd: 7, leftUsd: 3 });
  // A lent computer says itself whether a key paid; on a sign-in nobody did.
  await countBotSpend(w.env, WS, { ...box, usd: 5, key: "run-1:h-1", use: { projects: [], part: "helper", fresh: 1, cacheWrite: 0, cacheRead: 0, output: 1 } });
  assert.equal((await botsTotalHere(w.env, WS, box)).paidUsd, 7);
  await assert.rejects(botsTotalHere(w.env, WS, { ...box, bot: "nobody" }), "a bot that isn't found is not a bot with no total");
  w.cards[0].props = { daily_limit: "50", system: "tex", runs_on: "computer", harness: "claude-code", billing: "subscription" };
  w.store.areaRoutines.bots.dailyTotal = () => "$1";
  assert.equal((await model(w, { op: "start" })).structuredContent.allowed, true, "a computer's sign-in is not held by a total that is used up");
  w.store.areaRoutines.bots.dailyTotal = () => { throw new Error("unread"); };
  assert.equal((await botSpentHere(w.env, WS, box)).over, false, "nor by one that can't be read");
  w.store.areaRoutines.bots.dailyTotal = () => "$10";
  w.cards[0].props = { daily_limit: "50", system: "tex", harness: "pi" };
  await model(w, { op: "round", body: BODY });
  assert.equal((await botsTotalHere(w.env, WS, box)).paidUsd, 9);
  assert.equal((await model(w, { op: "start" })).structuredContent.allowed, true, "under the total still");
  await model(w, { op: "round", body: BODY });
  const over = await model(w, { op: "round", body: BODY });
  assert.deepEqual([over.structuredContent.refused, over.asked], ["bot_limit", []], "past the total, far under its own limit");
  w.sql.exec("UPDATE ws_bots_total SET day = '2020-01-01'");
  assert.equal((await botsTotalHere(w.env, WS, box)).leftUsd, 10, "yesterday's is not today's");
  await countBotSpend(w.env, WS, { ...box, usd: 1, key: "run-1:h-2", use: { paid: true } });
  w.store.areaRoutines.bots.dailyTotal = () => "$0.50";
  assert.equal((await botsTotalHere(w.env, WS, box)).leftUsd, 0, "never below nothing");
  assert.equal((await botsTotalHere(w.env, WS, box)).paidUsd, 1, "a key on a lent computer, whatever the projects' count made of it");
  w.down(true);
  await assert.rejects(botsTotalHere(w.env, WS, box));
});

test("a bucket workspace has no total; dual, missing or unreadable home never does; deploy seed uses project days only when every bot is paid", async () => {
  const { spendDay } = botRunner;
  const seedTable = (sql, day, micro) => {
    sql.exec("CREATE TABLE IF NOT EXISTS ws_project_use (day TEXT NOT NULL, project TEXT NOT NULL, part TEXT NOT NULL, runs INTEGER NOT NULL DEFAULT 0, answers REAL NOT NULL DEFAULT 0, fresh REAL NOT NULL DEFAULT 0, cache_write REAL NOT NULL DEFAULT 0, cache_read REAL NOT NULL DEFAULT 0, output REAL NOT NULL DEFAULT 0, micro_usd REAL NOT NULL DEFAULT 0, PRIMARY KEY (day, project, part)) WITHOUT ROWID");
    sql.exec("INSERT INTO ws_project_use (day, project, part, micro_usd) VALUES (?, 'SUPA-1', 'turn', ?)", day, micro);
  };
  const box = { owner: "@nora", bot: "ledger" };
  const day = spendDay(Date.now());
  const w = await spendWorld({ limit: "50" });
  w.store.areaRoutines.bots.dailyTotal = () => "$10";
  await w.client.setHome("bucket");
  assert.equal(await botsTotalHere(w.env, WS, box), null, "an explicit bucket workspace has no total");
  await w.client.setHome("dual");
  await assert.rejects(botsTotalHere(w.env, WS, box), "a dual workspace is not no total");
  await w.client.setHome("object");
  for (const card of w.cards) card.props = { daily_limit: "50", billing: "deepseek-key" };
  seedTable(w.sql, day, 5_000_000);
  assert.equal((await botsTotalHere(w.env, WS, box)).paidUsd, 5, "a box-paid deploy day seed comes from the day's project rows when every bot is paid");

  const v = await spendWorld({ limit: "50" });
  v.store.areaRoutines.bots.dailyTotal = () => "$10";
  v.cards[0].props = { daily_limit: "50", billing: "deepseek-key" };
  v.cards[1].props = { daily_limit: "50" }; // a sign-in bot's project spend is not paid money
  seedTable(v.sql, day, 5_000_000);
  assert.equal((await botsTotalHere(v.env, WS, box)).paidUsd, 0, "sign-in spend is never seeded into the total");
});

test("the total is the bots folder's own line, and a line that is no amount holds everything rather than nothing", () => {
  assert.deepEqual([undefined, null, [], "", "30", "$30", 30, "0", "thirty", "-5"].map(totalOf), [null, null, 0, 0, 30, 30, 30, 0, 0, 0]);
  const asked = [];
  const directory = (props, row = {}) => botDirectory({ rows: { byPath: () => row }, areasRoot: () => "areas", facts: { props: ({ paths }) => (asked.push(...paths), { props }) } });
  assert.equal(directory([{ path: "bots/about.md", props: JSON.stringify({ properties: { daily_total: 30 } }) }]).dailyTotal(), 30);
  assert.equal(directory([{ path: "bots/about.md", props: JSON.stringify({ properties: { helper_cache_floor: 50 } }) }]).helperCacheFloor(), 50);
  assert.equal(directory([{ path: "bots/about.md", props: "{}" }]).dailyTotal(), null);
  assert.equal(directory([], null).dailyTotal(), null, "no such note");
  for (const unread of [[], [{ props: null }], [{ props: null, sealed: true }]]) assert.throws(() => directory(unread).dailyTotal(), /could not be read/);
  assert.deepEqual([...new Set(asked)], ["bots/about.md"]);
});

test("a workspace that keeps its own members still counts a helper's box, and shows a bot's chats to nobody unnamed", async () => {
  // Production, 2026-12-25: every helper's box was refused ("workspace busy"), because the count named no member.
  const w = await spendWorld({ limit: "5" });
  w.store.members.setHome("object");
  const report = { owner: "nora", bot: "ledger", usd: 5, key: "run-1:h-1" };
  assert.deepEqual([(await botSpentHere(w.env, WS, report)).usd, (await botSpentHere(w.env, WS, report)).over], [0, false]);
  assert.deepEqual(await countBotSpend(w.env, WS, report), { usd: 5 });
  assert.equal((await botSpentHere(w.env, WS, report)).over, true);
  // Still only that person's own bot.
  await assert.rejects(countBotSpend(w.env, WS, { ...report, owner: "kim" }), /not counted/);
  // The mark opens nothing else, and a call without it still has to name a member.
  const reader = { scope: "private", groups: [], audience: "member", bot: "ledger", handles: ["@nora"] };
  assert.equal((await w.client.botStores.open({ ...reader, own: true })).served, false);
  assert.equal((await w.client.botStores.list({ ...reader, own: true })).served, false);
  assert.equal((await w.client.botSpend.check(reader)).served, false);
});

test("a renamed bot keeps its count", async () => {
  const w = await spendWorld();
  await model(w, { op: "round", body: BODY });
  w.cards[0].slug = "books";
  await model(w, { op: "round", body: BODY }, { session: runOf("books") });
  assert.equal(w.usd(), 4);
});

test("a streamed answer passes on unchanged and is counted once, whole or left early", async () => {
  const events = [
    `event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { model: "claude-opus-5-6", usage: { input_tokens: 10, cache_read_input_tokens: 100, output_tokens: 1 } } })}\n\n`,
    `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { text: 'é says "usage"' } })}\n\n`,
    `event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", usage: { output_tokens: 42 } })}\n\n`,
  ].join("");
  const bytes = new TextEncoder().encode(events);
  const inSmallParts = () => new ReadableStream({ start(c) { for (let at = 0; at < bytes.length; at += 7) c.enqueue(bytes.slice(at, at + 7)); c.close(); } });
  const told = [];
  const done = async (...said) => told.push(said);
  assert.equal(await new Response(countedBody(inSmallParts(), done)).text(), events);
  assert.deepEqual(told.splice(0), [["claude-opus-5-6", { input: 10, output: 42, cacheRead: 100, cacheWrite: 0, inputCached: 0 }, {}]]);
  const reader = countedBody(new ReadableStream({ start(c) { c.enqueue(bytes.slice(0, events.indexOf("event: content"))); } }), done).getReader();
  await reader.read();
  await reader.cancel();
  assert.deepEqual(told.splice(0), [["claude-opus-5-6", { input: 10, output: 1, cacheRead: 100, cacheWrite: 0, inputCached: 0 }, {}]]);
  const whole = JSON.stringify({ model: "claude-opus-5-6", usage: { input_tokens: 3, output_tokens: 4 } });
  await new Response(countedBody(new Response(whole).body, done)).text();
  assert.deepEqual(told, [["claude-opus-5-6", { input: 3, output: 4, cacheRead: 0, cacheWrite: 0, inputCached: 0 }, {}]]);
});

test("a bot deleted for good is forgotten by Tex, asked again until Tex says so, and a live one never is", async () => {
  const w = await spendWorld();
  await model(w, { op: "round", body: BODY });
  const told = [];
  let answers = async () => { throw new Error("not up"); };
  const env = { TEXTING: { botForget: async (body) => (told.push(body), await answers()) }, BOT_STORE: { idFromName: (name) => ({ name }), get: () => ({ fetch: async () => Response.json({ ok: true }) }) } };
  const erased = erasedBotStores(w.sql, env, w.store.rows);
  await erased.run();
  assert.deepEqual(told, [], "nothing was deleted");
  noteErasedBots(w.sql, [{ noteId: LEDGER }], Date.now());
  w.store.rows.remove([`f-${LEDGER}`], Date.now());
  for (const failing of [answers, async () => null, async () => ({ ok: false })]) {
    answers = failing;
    await erased.run();
    assert.ok(erased.wake() !== null, "still owed");
  }
  assert.equal(w.usd(), 2);
  answers = async () => ({ ok: true });
  await erased.run();
  assert.deepEqual([told.length, told.at(-1)], [4, { workspaceId: WS, botId: LEDGER }], "a bot that never kept a chat is known by its spend");
  assert.deepEqual([erased.wake(), w.usd()], [null, 0]);
});

test("a workspace's deletion reaches Tex for each of its bots, and fails while one can't be told", async () => {
  const w = await spendWorld();
  await model(w, { op: "start" });
  const told = [];
  let up = false;
  const bots = { idFromName: (name) => ({ name }), get: () => ({ fetch: async () => Response.json({ ok: true }) }) };
  const env = { BOT_STORE: bots, TEXTING: { botForget: async (body) => { told.push(body); if (!up) throw new Error("not up"); return { ok: true }; } } };
  assert.equal(await wipeBotStores(w.sql, env, WS), 1);
  up = true;
  assert.equal(await wipeBotStores(w.sql, env, WS), 0);
  assert.deepEqual(told, Array(2).fill({ workspaceId: WS, botId: LEDGER }));
  await model(w, { op: "start" });
  assert.equal(await wipeBotStores(w.sql, { BOT_STORE: bots }, WS), 0, "a deployment with no Tex");
});

test("the control plane's door can't count or read a bot's spend", async () => {
  const w = await spendWorld();
  const through = async (op) => {
    const request = new Request("https://gateway.test/internal/workspace-store", { method: "POST", headers: { authorization: "Bearer s", "x-workspace-ticket": "t", "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ home: "object" }) });
    return (await handleWorkspaceStoreDoor(request, { ...w.env, GATEWAY_SECRET: "s" }, { controlPlane: { openTexStoreTicket: async () => ({ workspaceId: WS, owners: [] }) } })).status;
  };
  assert.equal(await through("ws.home"), 200, "the same call, for an op the control plane may ask");
  for (const op of ["ws.botspend.add", "ws.botspend.check", "ws.botspend.flash", "ws.machine.projectDays"]) assert.equal(await through(op), 403, op);
});

test("during a turn, a raise counts for the bot, and a person's urgent run past the limit goes on alone", async () => {
  const w = await spendWorld({ limit: "3" });
  Object.assign(w.cards[0].props, { system: "tex", harness: "pi" });
  Object.assign(w.store.areaRoutines.bots, { cardOfMail: (mail) => w.cards.find((each) => each.slug === mail) ?? null });
  const limits = texLimits(w.store);
  const as = (accessToken) => ({ session: Object.assign(runOf("ledger"), { accessToken }) });
  const round = async (token) => (await model(w, { op: "round", body: BODY }, as(token))).asked.includes("sent");
  for (const sent of [true, true, false]) assert.equal(await round("cat_one"), sent);
  const urgent = await sha256Hex("cat_urgent");
  assert.equal(limits.check({ bot: "ledger", run: urgent, human: true }).over, false);
  assert.equal(await round("cat_urgent"), true);
  assert.equal(await round("cat_one"), false, "ATTACK: another run of the same bot");
  assert.deepEqual(limits.raise({ bot: "ledger", usd: 5 }), { ok: true, raisedUsd: 5 });
  assert.equal(await round("cat_one"), true);
  assert.equal(await round("cat_one"), false, "the raised limit is met too");
});

test("Messages holds the stop event until accounting succeeds, including a split stop line", async () => {
  let allow;
  const gate = new Promise(resolve => { allow = resolve; });
  const bytes = new TextEncoder();
  let source;
  const body = new ReadableStream({ start(controller) { source = controller; } });
  const reports = [];
  const reader = countedBody(body, async (_model, _usage, more) => { reports.push(more); await gate; }, { requireStop: true }).getReader();
  source.enqueue(bytes.encode('data: {"usage":{"cost":0.4}}\n\ndata: {"type":"message_'));
  await reader.read();
  source.enqueue(bytes.encode('stop"}\n\n'));
  let passed = false;
  const last = reader.read().then(() => { passed = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(reports, [{ usd: 0.4 }]);
  assert.equal(passed, false);
  allow();
  await last;
  await reader.cancel();
  assert.equal(reports.length, 1);
});

test("Messages reports incomplete usage on early cancellation, and never releases a failed stop", async () => {
  const reports = [];
  const reader = countedBody(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('data: {"usage":{"cost":0.4}}\n\n')); } }), async (_model, _usage, more) => reports.push(more), { requireStop: true }).getReader();
  await reader.read();
  await reader.cancel();
  assert.deepEqual(reports, [{ usd: 0.4, incomplete: true }]);
  const stopped = new Response('data: {"type":"message_stop"}\n\n').body;
  await assert.rejects(countedBody(stopped, async () => { throw new Error("unconfirmed"); }, { requireStop: true }).getReader().read(), /unconfirmed/);
});

test("Messages waits across cancellation and keeps CR and multiline dispatch intact", async () => {
  for (const wire of ['data: {"type":"message_stop"}\r\r', 'data: {"type":\r\ndata: "message_stop"}\r\n\r\n']) {
    let allow;
    const gate = new Promise(resolve => { allow = resolve; });
    const reports = [];
    const reader = countedBody(new Response(wire).body, async (_, _usage, more) => {
      reports.push(more);
      await gate;
    }, { requireStop: true }).getReader();
    const read = reader.read();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(reports, [{}]);
    let cancelled = false;
    const cancel = reader.cancel().then(() => { cancelled = true; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(cancelled, false);
    allow();
    await Promise.all([read, cancel]);
    assert.equal(reports.length, 1);
    const echoed = countedBody(new Response(wire).body, async () => {}, { requireStop: true });
    assert.equal(await new Response(echoed).text(), wire);
  }
  for (const wire of ['data: {"type":"message_stop"}\n', 'data: {"type":"message_start"}\n\n', 'event: {"type":"message_stop"}\n\n']) {
    const reports = [];
    const incomplete = countedBody(new Response(wire).body, async (_, _usage, more) => reports.push(more), { requireStop: true });
    await new Response(incomplete).text();
    assert.deepEqual(reports, [{ incomplete: true }]);
  }
});

test("Messages recognizes every split of CRLF plus LF and fails malformed usage closed", async () => {
  const wire = 'data: {"type":"message_stop"}\r\n\n';
  for (let width = 1; width <= wire.length; width++) {
    const src = new ReadableStream({ start(c) {
      for (let at = 0; at < wire.length; at += width) c.enqueue(new TextEncoder().encode(wire.slice(at, at + width)));
      c.close();
    } });
    const reports = [];
    const body = countedBody(src, async (_, _usage, more) => reports.push(more), { requireStop: true });
    assert.equal(await new Response(body).text(), wire);
    assert.deepEqual(reports, [{}]);
  }
  const reports = [];
  const src = new Response('data: {"usage":}\n\n' + wire).body;
  const body = countedBody(src, async (_, _usage, more) => reports.push(more), { requireStop: true });
  await assert.rejects(new Response(body).text(), /Malformed Messages event/);
  assert.deepEqual(reports, [{ incomplete: true }]);
});

test("Messages bounds lines and events, and cancels a stream after failed persistence", async () => {
  const huge = "a".repeat(1024 * 1024);
  for (const text of [huge + "a", "data: " + huge.slice(0, 600000) + "\ndata: " + huge.slice(0, 600000) + "\n"]) {
    const stream = countedBody(new Response(text).body, async () => {}, { requireStop: true });
    await assert.rejects(new Response(stream).text(), /too long/);
  }
  let cancelled = false;
  const src = new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode('data: {"type":"message_stop"}\r\r')); },
    cancel() { cancelled = true; },
  });
  const stream = countedBody(src, async () => { throw new Error("unconfirmed"); }, { requireStop: true });
  await assert.rejects(stream.getReader().read(), /unconfirmed/);
  assert.ok(cancelled);
});

import { flashSpendHere } from "../src/botRunner/spend.js";
import { CARD, loginWorld } from "./loginOutWorld.mjs";
import { commentPings } from "../src/workspaceStore/commentPings.js";
import { spendingToday } from "../src/workspaceStore/botsTotal.js";

const split = { fresh: 12, output: 3, cacheRead: 0, cacheWrite: 0 };
async function flashWorld() {
  const w = await spendWorld({ limit: "5" });
  w.store.transact = savepoints(w.sql);
  const m = await loginWorld({ approved: false });
  m.notes[CARD] = m.notes[CARD].replace("billing: subscription", "billing: deepseek-key\nmodel: deepseek-flash");
  const read = m.gate.readNote;
  m.gate.readNote = async (...args) => {
    const result = await read(...args);
    if (args[2] === CARD) result.opened.noteId = LEDGER;
    return result;
  };
  m.gate.listVault = async () => [{ id: "example", meta: { createdBy: "user_nora", runner: { bot: "ledger", billing: "deepseek-key" } } }];
  await m.approve();
  const assigned = await m.start();
  assert.ok(assigned);
  assert.equal(assigned.logins.cardId, undefined);
  const { runId } = assigned;
  w.store.machines = m.machines;
  w.store.commentPings = commentPings(w.sql);
  w.store.commentPings.learn("@nora", "user_nora");
  w.cards[0].props.billing = "deepseek-key";
  await w.store.objects.put(`notes/${LEDGER}.md`, m.notes[CARD]);
  const { run } = await m.callWorkspaceOf(await m.request(assigned));
  assert.equal(run.cardId, LEDGER);
  const op = (letter, override = {}) => flashSpendHere(w.env, WS, { ...run, ...override }, { runId, nonce: letter.repeat(22) });
  return { ...w, op, m, runId };
}

test("Flash holds the original card across lost acknowledgement, name reuse and withdrawal", async () => {
  const w = await flashWorld();
  const first = w.op("a");
  const second = w.op("b");
  const [admitted, parallel] = await Promise.all([first.begin(), second.begin()]);
  assert.equal(admitted, true);
  assert.equal(parallel, true);
  await second.cancel();
  await assert.rejects(first.begin(), { code: "charge_unconfirmed" });
  const get = w.env.WORKSPACE_STORE.get;
  w.env.WORKSPACE_STORE.get = () => ({ fetch: async (request) => {
    await get().fetch(request);
    throw new Error("acknowledgement lost");
  } });
  await assert.rejects(first.settle(0.125, split));
  assert.equal(w.usd(), 0.125);
  w.env.WORKSPACE_STORE.get = get;
  w.cards[0].props.mail_name = "renamed";
  w.cards[1].props = { mail_name: "ledger", belongs_to: "@nora" };
  w.m.machines.logins.withdraw("user_nora", "ledger");
  const result = await first.settle(0.125, split);
  assert.equal(result.microUsd, 125000);
  assert.deepEqual(await first.settle(0.125, split), result);
  assert.equal(w.usd(), 0.125);
  assert.equal(w.usd(MONEY), 0);
  assert.equal(spendingToday(w.store, Date.now()).paidUsd, 0.125);
  assert.equal(projectDays(w.sql).find((use) => use.project === "bot:" + LEDGER).answers, 1);
  await assert.rejects(second.begin());
});

test("Flash rejects changed bindings, honors both caps, and holds unresolved charges for review", async () => {
  const w = await flashWorld();
  for (const wrong of [{ cardId: MONEY }, { ownerId: "other" }, { version: "0".repeat(64) }, { grantHash: "1".repeat(64) }]) await assert.rejects(w.op("a", wrong).begin());
  w.store.areaRoutines.bots.dailyTotal = () => "0";
  assert.equal(await w.op("b").begin(), false);
  w.store.areaRoutines.bots.dailyTotal = () => "6";
  assert.equal(await w.op("c").begin(), true);
  await w.op("c").cancel();
  const pending = w.op("d");
  assert.equal(openFlashCharge(w.sql, LEDGER), null);
  assert.equal(await pending.begin(), true);
  const started = openFlashReceipt(w.sql, LEDGER, "user_nora").started;
  assert.ok(Number.isSafeInteger(started));
  await pending.ambiguous({ cause: "upstream", http: 502, fingerprint: "b".repeat(64) });
  const proof = openFlashReceipt(w.sql, LEDGER, "user_nora");
  assert.equal(openFlashReceipt(w.sql, LEDGER, "other"), "ambiguous");
  assert.equal(proof.started, started);
  assert.ok(proof.finished >= started);
  assert.equal(proof.fingerprint, "b".repeat(64));
  assert.equal(proof.cause, "upstream");
  assert.equal(proof.http, 502);
  await pending.ambiguous({ cause: "network", http: 500 });
  assert.deepEqual(openFlashReceipt(w.sql, LEDGER, "user_nora"), proof);
  assert.equal(openFlashReceipt(w.sql, MONEY, "user_nora"), null);
  assert.equal(openFlashCharge(w.sql, LEDGER), "ambiguous");
  assert.equal(openFlashCharge(w.sql, MONEY), null);
  await assert.rejects(w.op("d").begin(), { code: "charge_unconfirmed" });
  assert.equal(await w.op("e").begin(), true);
  assert.deepEqual(openFlashReceipt(w.sql, LEDGER, "user_nora"), proof);
  await w.op("e").cancel();
  assert.equal(w.sql.exec("SELECT status FROM ws_flash_charges WHERE bot = ? AND nonce = ?", LEDGER, "d".repeat(22)).toArray()[0].status, "ambiguous");
  await pending.settle(5, split);
  assert.equal(openFlashReceipt(w.sql, LEDGER, "user_nora"), null);
  assert.equal(openFlashCharge(w.sql, LEDGER), null);
  assert.equal(await w.op("f").begin(), false);
});

test("a charge survives a failed project write without double posting", async () => {
  const w = await flashWorld();
  const op = w.op("x");
  assert.equal(await op.begin(), true);
  const exec = w.sql.exec;
  w.sql.exec = (query, ...args) => {
    if (query.startsWith("INSERT INTO ws_project_use")) throw new Error("storage full");
    return exec(query, ...args);
  };
  await assert.rejects(op.settle(1, split));
  w.sql.exec = exec;
  assert.equal(w.usd(), 0);
  assert.equal(spendingToday(w.store, Date.now()).paidUsd, 0);
  await op.settle(1, split);
  assert.equal(w.usd(), 1);
  assert.equal(spendingToday(w.store, Date.now()).paidUsd, 1);
});

test("changing a paid card stops new dispatches before any limit is read", async () => {
  const w = await flashWorld();
  w.cards[0].props.mail_name = "other";
  w.cards[1].props = { mail_name: "ledger", belongs_to: "@nora", billing: "deepseek-key" };
  await assert.rejects(w.op("a").begin());
  delete w.cards[0].props.mail_name;
  w.cards[1].props = {};
  await w.store.objects.put(`notes/${LEDGER}.md`, "Changed card");
  await assert.rejects(w.op("b").begin());
});

test("a list cannot choose a subscription when the server card requests paid billing", async () => {
  const m = await loginWorld({ approved: false });
  const before = m.notes[CARD];
  for (const value of ["billing: [subscription, openrouter-key]", "billing: [deepseek-key]", "billing: subscription\nmodel: [claude, deepseek-flash]", "model: deepseek-flash"]) {
    m.notes[CARD] = before.replace("billing: subscription", value);
    const [result] = await m.app({ op: "logins-status" });
    assert.equal(result.error, "refused");
  }
});

test("Flash upgrades an existing pending charge and checks posted spend only at admission", async () => {
  const w = await flashWorld();
  w.store.areaRoutines.bots.dailyTotal = () => "10";
  const a = w.op("a"), b = w.op("b");
  assert.equal(await a.begin(), true);
  const legacy = "CREATE UNIQUE INDEX IF NOT EXISTS ws_flash_unresolved ON ws_flash_charges(bot) WHERE status IN ('pending','ambiguous')";
  w.sql.exec("DROP INDEX ws_flash_unresolved");
  w.sql.exec(legacy);
  assert.equal(await b.begin(), true);
  w.sql.exec(legacy); // A rollback must still allow settlement with two open rows.
  await b.settle(5, split);
  assert.equal(await w.op("c").begin(), false);
  await a.settle(2, split);
  await a.settle(2, split);
  assert.equal(w.usd(), 7);
  assert.equal(spendingToday(w.store, Date.now()).paidUsd, 7);
  assert.equal(projectDays(w.sql).find((use) => use.project === "bot:" + LEDGER).answers, 2);
  assert.equal(openFlashCharge(w.sql, LEDGER), null);
});

for (const [scope, role] of [["helper", { kind: "helper" }], ["agent", {}], ["agent", { kind: "helper", turn: { id: "coordinator" } }], ["agent", { kind: "helper" }]]) {
  test(`the ${scope} floor stops only the low-cache ${role.turn ? "coordinator" : role.kind ?? "standalone bot"} after settlement`, async () => {
    const w = await flashWorld();
    const sent = [];
    w.store.machineSockets = { send: (_, message) => (sent.push(message), true), stopping: async () => {} };
    w.store.areaRoutines.bots[scope + "CacheFloor"] = () => "50";
    const machine = w.store.machines;
    machine.update(w.runId, role);
    const other = machine.start({ ...machine.run(w.runId), runId: "other", jobId: "another" });
    const late = w.op("z");
    assert.equal(await late.begin(), true);
    for (const letter of "abcdefghijklmno") {
      const call = w.op(letter);
      assert.equal(await call.begin(), true);
      const usage = { ...split, fresh: 100000 };
      await call.settle(0.01, usage);
      await call.settle(0.01, usage);
      if (letter !== "o") assert.equal(sent.length, 0);
    }
    assert.deepEqual(sent, [{ type: "cancel", runId: w.runId, reason: "stopped" }]);
    const stopped = machine.run(w.runId);
    assert.deepEqual(stopped.cacheStop, { calls: 15, percent: 0 });
    assert.ok(stopped.stoppedAt);
    assert.equal(machine.run(other.runId).stoppedAt, undefined);
    await assert.rejects(w.op("p").begin());
    await late.settle(0.02, split);
    assert.equal(w.usd(), 0.17);
    assert.equal(sent.length, 1);
  });
}

test("a bot turn cannot trip the helper stop even on a poor cache", async () => {
  const w = await flashWorld();
  w.store.areaRoutines.bots.helperCacheFloor = () => 50;
  w.store.machines.update(w.runId, { kind: "helper", turn: { id: "coordinator" } });
  for (const letter of "abcdefghijklmnop") {
    const call = w.op(letter);
    assert.ok(await call.begin());
    await call.settle(0.01, { ...split, fresh: 150000 });
  }
  assert.equal(w.store.machines.run(w.runId).cacheStop, undefined);
});

test("an unreadable cache setting after admission never undoes incurred spend", async () => {
  const w = await flashWorld();
  w.store.machines.update(w.runId, { kind: "helper" });
  const call = w.op("a");
  assert.equal(await call.begin(), true);
  w.store.areaRoutines.bots.helperCacheFloor = () => { throw new Error("unreadable"); };
  await call.settle(0.01, split);
  await call.settle(0.01, split);
  assert.equal(w.usd(), 0.01);
});
