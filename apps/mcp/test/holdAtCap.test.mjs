/**
 * Hold messages at the shared cap (`src/workspaceStore/texGiven.js` cap_stop marker and hold branch order;
 * `src/http/loginOut.js` over_limit record; `src/machines/*` askingRun link; SUPA-367 hold-at-cap gateway lane).
 * The real workspace-side texGiven and texBatch, the real machine store and loginOut, with stand-ins for Tex,
 * the control plane and the network. Fake values throughout.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { beforeEach, test } from "node:test";
import { forgetPlaces } from "../src/botRunner/texBotCard.js";
import { serveBotLost } from "../src/botRunner/texBots.js";
import { sha256Hex } from "../src/controlPlane.js";
import { handleLoginOut } from "../src/http/loginOut.js";
import { dayEnds } from "../src/workspaceStore/botSpend.js";
import { texBatch } from "../src/workspaceStore/texBatch.js";
import { texLimits } from "../src/workspaceStore/texLimits.js";
import { TEX_GIVEN_OP, serveTexBots, texGiven } from "../src/workspaceStore/texGiven.js";
import { serveMachineCall } from "../src/workspaceStore/serveMachines.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { protocol } from "./machineWorld.mjs";
import { approve, bot, NODE_FACTS, onComputer, setup, texts, turnOf } from "./machineBotHelpersWorld.mjs";
import { NORA, WS } from "./texBotWorld.mjs";

const NOON = Date.UTC(2026, 11, 28, 17);
const BOT_ID = "0199a000-0000-7000-8000-0000000000a1";
const CARD_PATH = "bots/nora/ledger/about.md";
const RUN_A = "a".repeat(64);
const RUN_B = "b".repeat(64);
const FRESH = "c".repeat(64);
const sha = (text) => createHash("sha256").update(text).digest("hex");
const messageOf = (n = 1) => ({ type: "mail", from: "@ada", note: `areas/mail/n${n}.md`, thread: `t_${n}`, text: `Please check ${n}.` });

/** A minimal real texGiven + texBatch over SQLite, with a clock and a counted re-delivery. */
function givenWorld({ at = NOON } = {}) {
  const clock = { at };
  const { sql } = durableSqlite();
  const card = { path: CARD_PATH, props: { kind: "agent", holder: "Ledger", mail_name: "ledger", belongs_to: '"@nora"', system: "tex", harness: "pi" } };
  const told = [];
  const handed = [];
  const store = {
    sql,
    rows: {
      home: () => "object",
      byPath: (path) => (path === CARD_PATH ? { noteId: BOT_ID, path, storageKey: `notes/${BOT_ID}.md` } : null),
      byNoteId: (id) => (id === BOT_ID ? { noteId: BOT_ID, path: CARD_PATH, storageKey: `notes/${BOT_ID}.md` } : null),
    },
    areaRoutines: { bots: { cards: () => [card], cardOfMail: (mail) => (mail === "ledger" ? card : null) } },
    botStates: { changed: () => {}, signMoved: () => {} },
    objects: { get: () => null },
    tellTexAgain: async (message) => { told.push(message); return { ok: true }; },
  };
  store.texBatch = texBatch(store, { tell: async (m) => { handed.push(m); return { ok: true }; }, open: () => null, computerFree: () => false, arm: () => {}, now: () => clock.at });
  const given = texGiven(store, { now: () => clock.at });
  store.texGiven = given;
  const call = async (fields) => await serveTexBots(store, TEX_GIVEN_OP, fields);
  const rows = () => sql.exec("SELECT * FROM ws_tex_given ORDER BY at, run").toArray();
  const rowOf = (run) => sql.exec("SELECT * FROM ws_tex_given WHERE run = ?", run).toArray()[0] ?? null;
  const waiting = () => Number(sql.exec("SELECT COUNT(*) AS n FROM ws_tex_waiting").toArray()[0].n);
  return { clock, sql, store, given, call, told, handed, rows, rowOf, waiting };
}

const give = async (w, run, { botName = "ledger", again = null } = {}) =>
  await w.call({ act: "given", run, bot: botName, owner: "@nora", again, message: messageOf(run === RUN_B ? 2 : 1) });

beforeEach(forgetPlaces);

test("capStop marks only the asking run and bot while given, with the bot_limit label and the day end; fresh or missing writes nothing", async () => {
  const w = givenWorld();
  await give(w, RUN_A);
  await give(w, RUN_B);
  // Another bot, an invalid run, or a label `texLimits.tell` refuses writes nothing.
  assert.deepEqual(await w.call({ act: "capStop", run: RUN_A, bot: "scout", limit: "bot_limit" }), { ok: true, marked: false });
  assert.deepEqual(await w.call({ act: "capStop", run: "not-a-hash", bot: "ledger", limit: "bot_limit" }), { ok: false });
  assert.deepEqual(await w.call({ act: "capStop", run: "", bot: "ledger", limit: "bot_limit" }), { ok: false });
  assert.deepEqual(await w.call({ act: "capStop", run: RUN_A, bot: "ledger", limit: "daily_total" }), { ok: false });
  assert.equal(w.rowOf(RUN_A).cap_stop, null);
  // A fresh grant (no ws_tex_given row, e.g. Tex's own tex_bot helper grant) is a no-op.
  assert.deepEqual(await w.call({ act: "capStop", run: FRESH, bot: "ledger", limit: "bot_limit" }), { ok: true, marked: false });
  assert.equal(w.rows().length, 2);
  // The asking run and bot: marked with bot_limit and this Eastern day's end.
  assert.deepEqual(await w.call({ act: "capStop", run: RUN_A, bot: "ledger", limit: "bot_limit" }), { ok: true, marked: true });
  const kept = JSON.parse(w.rowOf(RUN_A).cap_stop);
  assert.deepEqual(kept, { limit: "bot_limit", until: dayEnds(NOON) });
  assert.equal(w.rowOf(RUN_B).cap_stop, null, "another run is untouched");
  // A row no longer given is never marked again.
  await w.call({ act: "lost", botId: BOT_ID, run: RUN_A, acted: true });
  assert.equal(w.rowOf(RUN_A).cap_stop, null);
  assert.deepEqual(await w.call({ act: "capStop", run: RUN_A, bot: "ledger", limit: "bot_limit" }), { ok: true, marked: false });
  assert.equal(w.rowOf(RUN_A).cap_stop, null);
  // The stored label is the one texLimits.tell accepts; a daily_total label is refused.
  const limits = texLimits(w.store, { now: () => w.clock.at });
  assert.deepEqual(limits.tell({ bot: "ledger", limit: "daily_total" }), { ok: false });
  assert.deepEqual(limits.tell({ bot: "ledger", limit: "bot_limit" }), { ok: true, first: true, who: `bot:${BOT_ID}` });
});

test("acted:false with a recorded cap stop holds until the day's end and spends no repeat; raise releases it and daily_total text does not", async () => {
  const w = givenWorld();
  await give(w, RUN_A);
  await w.call({ act: "capStop", run: RUN_A, bot: "ledger", limit: "bot_limit" });
  const said = await w.call({ act: "lost", botId: BOT_ID, run: RUN_A, acted: false });
  assert.deepEqual(said, { ok: true, did: "held" });
  assert.equal(w.rowOf(RUN_A).state, "again");
  assert.equal(w.rowOf(RUN_A).cap_stop, null, "settled with the row");
  assert.deepEqual([w.told.length, w.waiting(), w.store.texBatch.wake()], [0, 1, dayEnds(NOON)]);
  // Editing the daily_total note alone releases nothing.
  w.store.areaRoutines.bots.dailyTotal = () => 1000;
  assert.equal(w.store.texBatch.wake(), dayEnds(NOON));
  // The existing Raise for today press releases the held messages.
  const limits = texLimits(w.store, { now: () => w.clock.at });
  assert.deepEqual(limits.raise({ bot: "ledger", usd: 5 }), { ok: true, raisedUsd: 5 });
  assert.ok(w.store.texBatch.wake() <= w.clock.at, "due now");
  // A duplicate report of the same chain is before, never a second queue entry.
  assert.deepEqual(await w.call({ act: "lost", botId: BOT_ID, run: RUN_A, acted: false }), { ok: true, did: "before" });
  assert.equal(w.waiting(), 1);
});

test("a cap stop recorded near midnight holds no later than the day's end, and expires after midnight (no next-day hold)", async () => {
  const midnight = Date.parse("2026-12-29T05:00:00Z");
  const near = givenWorld({ at: midnight - 60_000 });
  await give(near, RUN_A);
  await near.call({ act: "capStop", run: RUN_A, bot: "ledger", limit: "bot_limit" });
  assert.deepEqual(JSON.parse(near.rowOf(RUN_A).cap_stop), { limit: "bot_limit", until: midnight });
  assert.deepEqual(await near.call({ act: "lost", botId: BOT_ID, run: RUN_A, acted: false }), { ok: true, did: "held" });
  assert.equal(near.store.texBatch.wake(), midnight);

  // After Eastern midnight the marker is expired: the first delivery is re-delivered as today, and a row.again row marks.
  const after = givenWorld({ at: NOON });
  await give(after, RUN_A);
  await after.call({ act: "capStop", run: RUN_A, bot: "ledger", limit: "bot_limit" });
  after.clock.at = dayEnds(NOON) + 1;
  assert.deepEqual(await after.call({ act: "lost", botId: BOT_ID, run: RUN_A, acted: false }), { ok: true, did: "again" });
  assert.equal(after.told.length, 1);
  assert.equal(after.waiting(), 0);

  const againRow = givenWorld({ at: NOON });
  await give(againRow, RUN_A, { again: RUN_B });
  await againRow.call({ act: "capStop", run: RUN_A, bot: "ledger", limit: "bot_limit" });
  againRow.clock.at = dayEnds(NOON) + 1;
  assert.deepEqual(await againRow.call({ act: "lost", botId: BOT_ID, run: RUN_A, acted: false }), { ok: true, did: "marked" });
  assert.equal(againRow.rowOf(RUN_A).state, "lost");
  assert.equal(againRow.waiting(), 0);
});

test("R7: an old ws_tex_given table without cap_stop is altered in place, old rows still read and can be marked", async () => {
  const { sql } = durableSqlite();
  sql.exec("CREATE TABLE ws_tex_given (run TEXT PRIMARY KEY, bot_id TEXT NOT NULL, bot TEXT NOT NULL, owner TEXT NOT NULL, again TEXT, message TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'given', at INTEGER NOT NULL)");
  sql.exec("INSERT INTO ws_tex_given (run, bot_id, bot, owner, again, message, state, at) VALUES (?, ?, ?, ?, NULL, ?, 'given', ?)", RUN_A, BOT_ID, "ledger", "@nora", JSON.stringify(messageOf(1)), NOON);
  const card = { path: CARD_PATH, props: { kind: "agent", holder: "Ledger", mail_name: "ledger", belongs_to: '"@nora"', system: "tex", harness: "pi" } };
  const store = {
    sql,
    rows: { home: () => "object", byPath: (path) => (path === CARD_PATH ? { noteId: BOT_ID, path, storageKey: `notes/${BOT_ID}.md` } : null), byNoteId: (id) => (id === BOT_ID ? { noteId: BOT_ID, path: CARD_PATH, storageKey: `notes/${BOT_ID}.md` } : null) },
    areaRoutines: { bots: { cards: () => [card], cardOfMail: (mail) => (mail === "ledger" ? card : null) } },
    botStates: { changed: () => {}, signMoved: () => {} },
    objects: { get: () => null },
    tellTexAgain: async () => ({ ok: true }),
  };
  store.texBatch = texBatch(store, { tell: async () => ({ ok: true }), open: () => null, computerFree: () => false, arm: () => {}, now: () => NOON });
  const given = texGiven(store, { now: () => NOON });
  assert.ok(sql.exec("PRAGMA table_info(ws_tex_given)").toArray().some(({ name }) => name === "cap_stop"));
  assert.equal(sql.exec("SELECT run FROM ws_tex_given WHERE run = ?", RUN_A).toArray().length, 1);
  assert.deepEqual(given.capStop({ run: RUN_A, bot: "ledger", limit: "bot_limit" }), { ok: true, marked: true });
  assert.deepEqual(await given.lost({ botId: BOT_ID, run: RUN_A, acted: false }), { ok: true, did: "held" });
});

test("acted:true stays marked with a cap stop, never queued or repeated", async () => {
  const w = givenWorld();
  await give(w, RUN_A);
  await w.call({ act: "capStop", run: RUN_A, bot: "ledger", limit: "bot_limit" });
  assert.deepEqual(await w.call({ act: "lost", botId: BOT_ID, run: RUN_A, acted: true }), { ok: true, did: "marked" });
  assert.deepEqual([w.rowOf(RUN_A).state, w.waiting(), w.told.length], ["lost", 0, 0]);
});

test("branch order: row.again holds with a cap stop, stays marked with only a reported limit, and a duplicate is before", async () => {
  const hold = givenWorld();
  await give(hold, RUN_A, { again: RUN_B });
  await hold.call({ act: "capStop", run: RUN_A, bot: "ledger", limit: "bot_limit" });
  assert.deepEqual(await hold.call({ act: "lost", botId: BOT_ID, run: RUN_A, acted: false }), { ok: true, did: "held" });
  assert.deepEqual([hold.rowOf(RUN_A).state, hold.waiting(), hold.told.length], ["again", 1, 0]);
  // No new again row / grant is created for the held row.
  assert.equal(hold.rows().filter((row) => row.again === RUN_A).length, 0);
  assert.deepEqual(await hold.call({ act: "lost", botId: BOT_ID, run: RUN_A, acted: false }), { ok: true, did: "before" });

  // row.again with a reported limit but no recorded cap stop keeps today's marked outcome.
  const limitOnly = givenWorld();
  await give(limitOnly, RUN_A, { again: RUN_B });
  assert.deepEqual(await limitOnly.call({ act: "lost", botId: BOT_ID, run: RUN_A, acted: false, limit: "bot_limit", until: NOON + 60_000 }), { ok: true, did: "marked" });
  assert.deepEqual([limitOnly.rowOf(RUN_A).state, limitOnly.waiting(), limitOnly.told.length], ["lost", 0, 0]);

  // A cap stop plus a reported limit still holds (reported until wins when present).
  const both = givenWorld();
  await give(both, RUN_A, { again: RUN_B });
  await both.call({ act: "capStop", run: RUN_A, bot: "ledger", limit: "bot_limit" });
  const earlier = NOON + 30 * 60_000;
  assert.deepEqual(await both.call({ act: "lost", botId: BOT_ID, run: RUN_A, acted: false, limit: "bot_limit", until: earlier }), { ok: true, did: "held" });
  assert.equal(both.store.texBatch.wake(), earlier);

  // A row with no cap stop keeps today's again and marked paths.
  const plain = givenWorld();
  await give(plain, RUN_A);
  assert.deepEqual(await plain.call({ act: "lost", botId: BOT_ID, run: RUN_A, acted: false }), { ok: true, did: "again" });
  assert.equal(plain.told.length, 1);
});

test("cross-run and cross-bot isolation: a marker on one row does not affect another run or bot", async () => {
  const w = givenWorld();
  await give(w, RUN_A);
  await give(w, RUN_B);
  await w.call({ act: "capStop", run: RUN_A, bot: "ledger", limit: "bot_limit" });
  // RUN_B has no marker: today's re-delivery path.
  assert.deepEqual(await w.call({ act: "lost", botId: BOT_ID, run: RUN_B, acted: false }), { ok: true, did: "again" });
  assert.equal(w.told.length, 1);
  // The marked run holds, and another bot's capStop for the same run does not mark it.
  assert.deepEqual(await w.call({ act: "lost", botId: BOT_ID, run: RUN_A, acted: false }), { ok: true, did: "held" });
  assert.equal(w.waiting(), 1);
});

/** A real machine turn/helper assignment linked to a real texGiven row, ready for /machines/out. */
async function linked() {
  const notes = {
    "bots/nora/ledger/about.md": onComputer({ environment: "web" }),
    "bots/nora/environments/web.md": "---\nnetwork: allowlist\nhosts: [api.anthropic.com]\n---\n",
  };
  const s = await setup({ notes, mac: { bots: "mine", dedicated: true }, facts: { ...NODE_FACTS, loginForwarder: true } });
  s.deps.listVault = async () => [{ meta: { createdBy: NORA, runnerNetwork: { environment: "web", host: "api.anthropic.com", header: "x-api-key", scheme: "" } } }];
  await approve(s, "ledger");
  const machine = await s.w.add("mac_cap", { ownerId: NORA });
  assert.equal((await s.w.call("ws.machine.set", { id: "mac_cap", by: NORA, patch: { bots: "mine", dedicated: true } })).ok, true);
  const server = await s.w.connect(machine, { hello: { facts: { ...NODE_FACTS, loginForwarder: true } } });
  s.servers.mac_cap = server;
  const g = givenWorld({ at: s.w.clock.at });
  const baseGet = s.env.WORKSPACE_STORE.get;
  s.env.WORKSPACE_STORE = {
    idFromName: (name) => name,
    get: (...args) => ({
      fetch: async (request) => {
        const op = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call"))).op;
        if (op === TEX_GIVEN_OP) return Response.json(await serveTexBots(g.store, op, JSON.parse(await request.text())));
        return await baseGet(...args).fetch(request);
      },
    }),
  };
  const callWorkspace = async (_env, _ws, op, fields) => {
    if (op === TEX_GIVEN_OP) return await serveTexBots(g.store, op, fields);
    return await (await serveMachineCall({ machines: s.w.machines, machineSockets: s.w.sockets, sql: g.sql }, op, fields)).json();
  };
  const requestFor = async (runId, runGrant, address = "https://api.anthropic.com/v1/messages") => {
    const at = s.w.clock.at;
    const nonce = Buffer.from(randomBytes(16)).toString("base64url");
    const grantHash = sha(runGrant);
    const signature = await machine.keys.sign(protocol.machineOutSigningText({ machineId: "mac_cap", runId, method: "POST", address, at, nonce, grantHash }));
    const headers = {
      Authorization: `Bearer cmg_${"1".repeat(64)}`,
      "x-context-run": runId,
      "x-context-run-token": runGrant,
      "x-context-out-token": Buffer.from(address).toString("base64url"),
      "x-context-at": String(at),
      "x-context-nonce": nonce,
      "x-context-signature": signature,
    };
    return new Request("https://mcp.example.invalid/machines/out", { method: "POST", headers, body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }) });
  };
  const out = async (request) => await handleLoginOut(request, s.env, {
    controlPlane: { texMachineResolve: async (grant) => (grant === `cmg_${"1".repeat(64)}` ? { machineId: "mac_cap", workspaceId: WS } : null) },
    resolve: async (token) => await s.deps.resolve(token),
    openStore: async (session) => s.notesWorld.as(session, "@nora"),
    callWorkspace,
    fetcher: async () => { throw new Error("upstream must not be called at the cap"); },
    spendOf: () => ({ over: async () => true, totalSpent: async () => false, add: async () => {} }),
    now: () => s.w.clock.at,
    againAfterMs: [1, 1],
  });
  const lost = async (run, acted) => await serveBotLost(new Request("https://tex-mcp/tex-mcp/bot-lost", { method: "POST", body: JSON.stringify({ workspaceId: WS, botId: BOT_ID, lost: [{ run, acted }] }) }), s.env, {
    openWorkspace: () => ({ texGiven: async (fields) => await serveTexBots(g.store, TEX_GIVEN_OP, fields) }),
    controlPlane: { botRunEnd: async () => ({ status: "ended" }) },
  });
  return { s, g, server, machine, requestFor, out, lost };
}

test("E2E: a bot turn assigned from its run grant links through the machine run and login use, records over_limit, and holds the original run on bot-lost", async () => {
  const { s, g, machine, requestFor, out, lost } = await linked();
  const asking = bot("ledger");
  const askingRun = await sha256Hex(asking.accessToken);
  assert.equal((await g.call({ act: "given", run: askingRun, bot: "ledger", owner: "@nora", message: messageOf(1) })).ok, true);
  const said = await s.ask("assign", turnOf({ machineId: "mac_cap" }), asking);
  assert.equal(said.ok, true, JSON.stringify(said));
  const frame = s.sent("mac_cap").at(-1);
  const run = s.w.machines.run(said.runId);
  assert.deepEqual([run.logins.askingRun, run.logins.grantHash, said.grant], [askingRun, said.grant, sha(frame.grant.token)]);
  assert.notEqual(run.logins.askingRun, said.grant, "the machine run's own grant hash differs from the asking run");
  // ws.machine.logins use returns the asking run link.
  const address = "https://api.anthropic.com/v1/messages";
  const nonce = Buffer.from(randomBytes(16)).toString("base64url");
  const signature = await machine.keys.sign(protocol.machineOutSigningText({ machineId: "mac_cap", runId: said.runId, method: "POST", address, at: s.w.clock.at, nonce, grantHash: sha(frame.grant.token) }));
  const used = await (await serveMachineCall({ machines: s.w.machines, machineSockets: s.w.sockets }, "ws.machine.logins", { act: "use", machineId: "mac_cap", runId: said.runId, method: "POST", address, at: s.w.clock.at, nonce, grantHash: sha(frame.grant.token), signature })).json();
  assert.equal(used.ok, true, JSON.stringify(used));
  assert.equal(used.run.askingRun, askingRun);
  const signed = await requestFor(said.runId, frame.grant.token);
  assert.equal(signed.headers.get("x-context-run-token"), frame.grant.token);
  // The login use itself carries the askingRun link (the signing above is checked by loginOut's own call).
  const response = await out(signed);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, "over_limit");
  const kept = JSON.parse(g.rowOf(askingRun).cap_stop);
  assert.deepEqual(kept, { limit: "bot_limit", until: dayEnds(s.w.clock.at) });
  // bot-lost with the original run key holds its acted:false messages.
  const lostResponse = await lost(askingRun, false);
  assert.equal(lostResponse.status, 200);
  assert.deepEqual([g.rowOf(askingRun).state, g.waiting(), g.told.length], ["again", 1, 0]);
  // acted:true never queues.
  const second = await linked();
  const runB = await sha256Hex(bot("ledger").accessToken);
  await second.g.call({ act: "given", run: runB, bot: "ledger", owner: "@nora", message: messageOf(2) });
  const saidB = await second.s.ask("assign", turnOf({ machineId: "mac_cap" }), bot("ledger"));
  const frameB = second.s.sent("mac_cap").at(-1);
  assert.equal((await second.out(await second.requestFor(saidB.runId, frameB.grant.token))).status, 409);
  assert.equal((await second.lost(runB, true)).status, 200);
  assert.deepEqual([second.g.rowOf(runB).state, second.g.waiting()], ["lost", 0]);
});

test("E2E: a helper run started with the bot's run grant holds too; a fresh grant no-op and a person's assignNode writes no marker", async () => {
  const { s, g, requestFor, out, lost } = await linked();
  const helperSession = bot("ledger", { accessToken: `cat_helper_run_${"d".repeat(50)}` });
  const askingRun = await sha256Hex(helperSession.accessToken);
  await g.call({ act: "given", run: askingRun, bot: "ledger", owner: "@nora", message: messageOf(3) });
  const said = await s.ask("assign", s.helper({ machineId: "mac_cap", jobId: "thread_h" }), helperSession);
  assert.equal(said.ok, true, JSON.stringify(said));
  const frame = s.sent("mac_cap").at(-1);
  assert.equal(s.w.machines.run(said.runId).logins.askingRun, askingRun);
  assert.equal((await out(await requestFor(said.runId, frame.grant.token))).status, 409);
  assert.deepEqual(JSON.parse(g.rowOf(askingRun).cap_stop), { limit: "bot_limit", until: dayEnds(s.w.clock.at) });
  assert.equal((await lost(askingRun, false)).status, 200);
  assert.equal(g.rowOf(askingRun).state, "again");
  s.w.machines.end(said.runId, { outcome: "finished" });

  // A fresh tex_bot helper grant with no ws_tex_given row changes nothing, and over_limit stays 409.
  const freshSession = bot("ledger", { accessToken: `cat_fresh_${"e".repeat(54)}` });
  const freshHash = await sha256Hex(freshSession.accessToken);
  await g.call({ act: "given", run: RUN_A, bot: "ledger", owner: "@nora", message: messageOf(4) });
  const fresh = await s.ask("assign", s.helper({ machineId: "mac_cap", jobId: "thread_f" }), freshSession);
  assert.equal(fresh.ok, true, JSON.stringify(fresh));
  const freshFrame = s.sent("mac_cap").at(-1);
  assert.equal(s.w.machines.run(fresh.runId).logins.askingRun, freshHash);
  assert.equal((await out(await requestFor(fresh.runId, freshFrame.grant.token))).status, 409);
  assert.equal(g.rowOf(RUN_A).cap_stop, null, "no row was marked for a fresh grant");
  assert.equal(g.rows().filter((row) => row.cap_stop !== null).length, 0, "no row holds a marker after the held row settled");

  // A person's own assignNode turn has no askingRun and records no marker even if the spend check refuses.
  s.controlPlane.texMachineRunGrant = async () => ({ accessToken: `cat_person_${"f".repeat(54)}`, grantId: "gp", expiresAt: s.w.clock.at + 30 * 60_000, workspaceId: WS });
  const person = await s.ask("assign", turnOf({ machineId: "mac_nora" }), texts());
  assert.equal(person.ok, true, JSON.stringify(person));
  assert.equal(s.w.machines.run(person.runId)?.logins, undefined);
});

test("missing askingRun writes nothing even on over_limit", async () => {
  const { s, g, requestFor, out } = await linked();
  const said = await s.ask("assign", turnOf({ machineId: "mac_cap" }), bot("ledger"));
  const frame = s.sent("mac_cap").at(-1);
  const run = s.w.machines.run(said.runId);
  s.w.machines.update(said.runId, { logins: { ...run.logins, askingRun: undefined } });
  const askingRun = await sha256Hex(bot("ledger").accessToken);
  await g.call({ act: "given", run: askingRun, bot: "ledger", owner: "@nora", message: messageOf(5) });
  const response = await out(await requestFor(said.runId, frame.grant.token));
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, "over_limit");
  assert.equal(g.rowOf(askingRun).cap_stop, null);
});
