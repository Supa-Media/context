// Bots as an app with a switch (Seyi, 2027-01-02: "off should never remove the underlying files, but it should remove the UI
// and stop the functionality of the app"; docs/decisions/app-and-console/bots-switch.md). On until somebody turns it off.
// Off, every bot is paused, nobody is called and a run going now is stopped. What arrives waits. Fake values only.
import assert from "node:assert/strict";
import { test } from "node:test";

import mail from "../../../packages/shared/src/mail.cjs";
import { bundledApps } from "../src/apps/catalog.js";
import { orderAct } from "../src/botOrder/order.js";
import { runAct } from "../src/botRunner/appRoute.js";
import { ALERT_WHYS } from "../src/botRunner/alert.js";
import { botsOffHere, unlessOff } from "../src/botRunner/botsOff.js";
import { serveRunnerGate } from "../src/botRunner/gate.js";
import { ownBotCard, texBotCard } from "../src/botRunner/texBotCard.js";
import { toolBotRun } from "../src/botRunner/mcpAct.js";
import { botCheckAnswer, recordCheckInSince } from "../src/orient/botCheck.js";
import { CONTEXT_PLUGINS } from "../src/plugins/catalog.js";
import { ENABLEMENT_KEY } from "../src/plugins/enablement.js";
import { obligations } from "../src/workspaceStore/obligations.js";
import { TEX } from "../src/workspaceStore/texInbox.js";
import { appsOff } from "../src/workspaceStore/appsOff.js";
import { botsSwitch } from "../src/workspaceStore/botsSwitch.js";
import { CARD, NOTES, world } from "./chartApartWorld.mjs";

const APP = "context-app-bots";
const MAIL = "bots/ada/forge/mail/ada.md";
const tell = (w, off) => w.client.facts({ ask: "appsOff", ...(off ? { off: ["bots"], on: [] } : { off: [], on: ["bots"] }) });
const rowsOf = (w, table) => w.db.exec(`SELECT * FROM ${table} ORDER BY 1, 2`).toArray().map((row) => ({ ...row }));
const owed = async (w) => (await w.client.botsCheck({ bot: "forge", scope: "team" }));

/** What the object called out with, in this world, while `run` ran. */
async function calls(run) {
  const real = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push({ url: String(url), body: String(init?.body ?? "") });
    return new Response(JSON.stringify({ ok: true, status: 200 }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    await run();
    await new Promise((resolve) => setTimeout(resolve, 30));
  } finally {
    globalThis.fetch = real;
  }
  return sent;
}

async function ask(w, text, said = {}) {
  const was = w.textOf(MAIL) ?? "# Mail\n";
  const made = mail.appendMail(was, { at: new Date().toISOString(), from: "@ada", to: "forge", mailKind: "ask", text, ...said });
  assert.equal(made.error, undefined);
  await w.save(MAIL, made.changes.reduce((body, change) => body.slice(0, change.from) + change.insert + body.slice(change.to), was));
}

const SETTINGS = { CONVEX_SITE_URL: "https://control.example.invalid", CONTROL_PLANE_URL: "https://control.example.invalid", CONTEXT_CONTROL_PLANE_URL: "https://control.example.invalid" };

test("Bots has one switch, on until somebody turns it off, and takes no tool of Context's", () => {
  const [row, ...others] = CONTEXT_PLUGINS.filter(({ id }) => /app-bots/.test(id));
  assert.deepEqual([row.id, row.context.defaultEnabled, row.context.tools, others], [APP, true, [], []]);
  assert.match(bundledApps.find(({ manifest }) => manifest.id === "bots").manifest.ui.offMeans, /Nothing is deleted/);
});

test("off, every card reads paused and its note is untouched; on again, it is as its card says", async () => {
  const w = await world();
  const paused = () => w.raw.areaRoutines.bots.cards().map(({ props }) => props.paused ?? null);
  assert.deepEqual(paused(), [null]);
  await tell(w, true);
  assert.deepEqual(paused(), ["true"]);
  assert.equal(w.textOf(CARD), NOTES[CARD]);
  await tell(w, false);
  assert.deepEqual(paused(), [null]);
});

test("mail that arrives while it is off calls nobody, is kept, and is owed once it is on", async () => {
  const w = await world({ settings: SETTINGS });
  assert.ok((await calls(() => ask(w, "Is the blue one ready?"))).length > 0, "on, the bot is called");
  await tell(w, true);
  const sent = await calls(async () => {
    await ask(w, "And the green one?");
    await w.object.alarm();
  });
  assert.deepEqual(sent, []);
  const off = await owed(w);
  assert.deepEqual([off.off, off.items], [true, []]);
  assert.match(w.textOf(MAIL), /And the green one\?/);
  await tell(w, false);
  const back = await owed(w);
  assert.equal(back.off, undefined);
  assert.equal(back.items.filter(({ note }) => note === MAIL).length > 0, true);
});

/** As if everything here were `ms` ago: what `tables` keep, by the columns that are times. */
const ago = (w, ms, tables) => {
  for (const [table, columns] of Object.entries(tables)) w.db.exec(`UPDATE ${table} SET ${columns.map((each) => `${each} = ${each} - ${ms}`).join(", ")}`);
};
const HOUR = 3_600_000;
const state = (w) => rowsOf(w, "ws_ask_states").find(({ note }) => note === MAIL);

test("an ask is not late for the time it was off, and its bot is called once when it is on", async () => {
  const w = await world({ settings: SETTINGS });
  await calls(() => ask(w, "Is it ready?"));
  w.db.exec("UPDATE ws_ask_states SET seen_at = NULL, seen_by = NULL");
  const left = state(w).limit_at - Date.now();
  await tell(w, true);
  // A look its computer no longer needs, which calls nobody: it is not what calls this bot.
  w.db.exec("INSERT INTO ws_work_wakes (bot, look_at) VALUES ('forge', ?)", Date.now() + HOUR);
  ago(w, 50 * HOUR, { ws_ask_states: ["sent_at", "limit_at"], ws_bots_off: ["at"], ws_bot_asks: ["at"], ws_ask_retry: ["next_at"] });
  w.raw.areaRoutines.run();
  assert.deepEqual([state(w).escalated_at, state(w).dead_at], [null, null], "nobody is told it is late");
  const sent = await calls(async () => {
    await tell(w, false);
    await w.object.alarm();
    await w.object.alarm();
  });
  assert.equal(sent.filter(({ url }) => !/botRunEnd|end/i.test(url)).length, 1, JSON.stringify(sent));
  assert.ok(Math.abs(state(w).limit_at - Date.now() - left) < 5_000, "what was left of its time, and no more");
  assert.deepEqual([state(w).escalated_at, state(w).dead_at], [null, null]);
  const once = state(w).limit_at;
  await tell(w, true);
  await tell(w, false);
  assert.ok(Math.abs(state(w).limit_at - once) < 5_000, "switching again adds nothing");
});

test("an ask seen before, due while it was off, is due later by that time; one due after is due as it said", async () => {
  const w = await world({ settings: SETTINGS });
  await calls(() => ask(w, "Is it ready?"));
  const at = Date.now();
  await tell(w, true);
  for (const [due, moved] of [[at - 2 * HOUR, true], [at + 2 * HOUR, false], [at - 9 * HOUR, false]]) {
    w.db.exec("UPDATE ws_ask_states SET seen_at = ?, due_at = ?, sent_at = ?", at - 10 * HOUR, due, at - 20 * HOUR);
    w.raw.areaRoutines.inbox.states.resume(at - 5 * HOUR, at);
    assert.equal(state(w).due_at, moved ? due + 5 * HOUR : due);
  }
});

test("a bot's own asks stay its own: nobody is offline for the time Bots was off", async () => {
  const w = await world();
  w.db.exec("INSERT INTO ws_bot_checks (bot, at) VALUES ('forge', ?) ON CONFLICT(bot) DO UPDATE SET at = excluded.at", Date.now() - 9 * HOUR);
  const { inbox } = w.raw.areaRoutines;
  assert.ok(Date.now() - inbox.heard("forge") >= 9 * HOUR, "one that left while it was on is missed");
  await tell(w, true);
  await tell(w, false);
  assert.ok(Date.now() - inbox.heard("forge") < 5_000);
  assert.ok(Date.now() - inbox.lastCheck("forge") >= 9 * HOUR, "what it is shown stays true");
  assert.equal(inbox.heard("nobody"), null);
});

test("what a bot handles for a person is not handed back while it is off; what Tex handles still is", async () => {
  const w = await world();
  const owed = obligations(w.db);
  const at = Date.now();
  for (const [noteId, handledBy] of [["n1", "forge"], ["n2", TEX]])
    owed.open({ source: "mail", noteId, thread: "t1", position: "pos-1", owedBy: "acct-ada", handledBy, via: "assistant", power: "mail", at: at - 2, due: at - 1 });
  await tell(w, true);
  assert.deepEqual(w.raw.obligationsDue.run(at).map((row) => row.handled_by), [TEX]);
  await tell(w, false);
  assert.deepEqual(w.raw.obligationsDue.run(Date.now() + 1_000), []);
});

test("the alarm has nothing to do again and again while it is off", async () => {
  const w = await world({ settings: SETTINGS });
  await calls(() => ask(w, "Is it ready?"));
  w.raw.personWake.noted();
  await tell(w, true);
  await calls(() => w.object.alarm());
  w.db.exec("DELETE FROM ws_bots_switched");
  for (const job of ["botsSwitch", "botWake", "personWake", "workWake", "texBatch"]) assert.equal(w.raw[job].wake(), null, job);
  const next = w.raw.areaRoutines.wake();
  assert.ok(next === null || next > Date.now(), String(next));
});

/** The switch over four cards, each running its own way, and what it asks of whom. */
async function four({ answers = {} } = {}) {
  const card = (name, props) => ({ path: `bots/ada/${name}/about.md`, props: { kind: "agent", bot: name, holder: name, mail_name: name, belongs_to: "@ada", ...props } });
  const cards = [
    card("boxy", { runs_on: "cloudflare", harness: "claude-code" }),
    card("lappy", { runs_on: "computer", harness: "claude-code", billing: "subscription" }),
    card("texy", { system: "tex", harness: "pi" }),
    card("hooky", { reach: "webhook" }),
  ];
  const w = await world();
  const said = [];
  const store = {
    sql: w.db,
    rows: { workspaceId: () => "ws1" },
    areaRoutines: { bots: { forget: () => {}, cards: () => cards }, inbox: { counts: (_sees, bot) => [{ bot, count: bot === "hooky" ? 1 : 0 }], states: { resume: () => {}, calledOnce: () => {} } } },
    botComputers: { stop: async (bot) => bot === "lappy" && said.push("computer lappy"), resume: () => said.push("computers resume") },
    machines: { list: () => [{ id: "m1" }], liveRuns: () => [{ runId: "r1", bot: "texy", kind: "turn" }, { runId: "r2", bot: "lappy", kind: "bot" }, { runId: "r3", bot: null, kind: undefined }] },
    botWake: { call: async (bot) => (said.push(`called ${bot}`), { ok: true }) },
  };
  let clock = 1_000_000;
  const made = botsSwitch(store, {
    env: {}, now: () => clock, bound: () => true,
    call: async (_env, path, { bot, all }) => (said.push(`runner ${path} ${bot}${all ? " all" : ""}`), path in answers ? answers[path] : { ok: true }),
    cancel: async (runId) => said.push(`cancel ${runId}`),
    controlPlane: () => ({ botRunEnd: async (_ws, { owner, bot }) => said.push(`end ${owner} ${bot}`) }),
  });
  const heard = () => said.splice(0).sort();
  return { made, heard, switchTo: (on) => (appsOff(w.db).told(on ? [] : ["bots"], on ? ["bots"] : []), made.switched()), later: (ms) => (clock += ms) };
}

const STOPPED = ["cancel r1", "computer lappy", "end @ada boxy", "end @ada lappy", "end @ada texy", "runner /stop boxy", "runner /tex/cancel texy all"];

test("a run going now is stopped where its card runs, once more for one that was starting, and then no more", async () => {
  const w = await four();
  w.switchTo(false);
  await w.made.run();
  assert.deepEqual(w.heard(), STOPPED);
  await w.made.run();
  assert.deepEqual(w.heard(), []);
  w.later(5 * 60_000);
  await w.made.run();
  assert.deepEqual(w.heard(), STOPPED);
  assert.equal(w.made.wake(), null);
});

test("a box that doesn't answer is asked again, and the rest are stopped all the same", async () => {
  const answers = { "/stop": null };
  const w = await four({ answers });
  w.switchTo(false);
  await w.made.run();
  assert.deepEqual(w.heard(), STOPPED);
  w.later(60_000);
  answers["/stop"] = { ok: true };
  await w.made.run();
  assert.deepEqual(w.heard(), ["end @ada boxy", "runner /stop boxy"]);
});

test("on again, only a bot with something waiting is called, and no stop is left over", async () => {
  const w = await four();
  w.switchTo(false);
  w.switchTo(true);
  await w.made.run();
  assert.deepEqual(w.heard(), ["called hooky", "computers resume"]);
  assert.equal(w.made.wake(), null);
  let told = 0;
  const send = w.made.telling(async () => (told += 1));
  await send({});
  w.switchTo(false);
  assert.deepEqual([await send({}), told], [{ ok: false, status: 0, hook: false }, 1]);
});

const settingsText = (on) => JSON.stringify({ version: 1, enabled: [], disabled: on ? [] : [APP] });
/** A store whose settings say Bots is `on`, with one card of ada's. */
const settingsStore = (on) => ({
  env: { CONTEXT_BOT_RUNNER: "on" },
  actor: { workspaceId: "ws1", userId: "u1", name: "@ada" },
  get: async (key) => (key === ENABLEMENT_KEY ? { text: async () => settingsText(on), etag: "e1" } : null),
});
const session = { scopes: ["context:read", "context:write"], actorClientId: "context_console", workspaceId: "ws1" };

test("its doors answer that nothing runs here, and taking a login back still works", async () => {
  const env = { CONTEXT_BOT_RUNNER: "on" };
  for (const op of ["status", "wake", "test", "chat", "live"]) assert.deepEqual(await runAct({ op, bot: "forge" }, settingsStore(false), session, env, { consoleDoor: true }), [{ on: false, off: true }, 200], op);
  for (const ask of [{ op: "logins-withdraw" }, { op: "stop" }, { op: "work-act", id: "t-1", do: "stop" }, { op: "environment-openrouter-share", environment: "lab", recipient: "@bo", allow: false }, { op: "environment-status", bot: "tex", environment: "lab" }]) {
    const [body] = await runAct({ bot: "forge", ...ask }, settingsStore(false), session, env, { consoleDoor: true }).catch(() => [{}]);
    assert.notEqual(body.off, true, ask.op);
  }
  assert.equal((await runAct({ bot: "forge", op: "work-act", id: "t-1", do: "restart" }, settingsStore(false), session, env, { consoleDoor: true }))[0].off, true);
  assert.deepEqual(await orderAct({ op: "order", bot: "forge" }, settingsStore(false), session, env), [{ on: false, off: true }, 200]);
  const said = await toolBotRun(settingsStore(false), { op: "status", bot: "forge" }, session);
  assert.match(said.content[0].text, /Bots is turned off in this workspace/);
});

test("a bot's own check-in says so once, short, and loses nothing", async () => {
  const store = { actor: {}, treeFacts: async () => ({ served: true, verdict: { bot: "forge" } }), objectBots: { check: async () => ({ off: true, items: [], previousAt: null }) } };
  const bound = async () => [{ bot: "forge", name: "Forge" }];
  const answer = await botCheckAnswer(store, "forge", async () => assert.fail("no full answer"), Date.now(), bound);
  assert.match(answer.content[0].text, /^Bots is turned off in this workspace\./);
  const since = await recordCheckInSince(store, "forge", bound);
  assert.match(since.refused ?? "", /turned off/);
});

test("a bot's card read at the gateway is paused too, and settings that can't be read mean on", async () => {
  const card = { path: CARD, props: { system: "tex", mail_name: "forge" }, mine: true };
  assert.deepEqual(await unlessOff(settingsStore(true), card), card);
  const off = await unlessOff(settingsStore(false), card);
  assert.deepEqual([off.off, off.props], [true, { ...card.props, paused: "true" }]);
  assert.equal(await unlessOff(settingsStore(false), null), null);
  assert.equal(await botsOffHere({ get: async () => assert.fail("unread") }), false);
  const text = '---\nkind: agent\nholder: Forge\nbelongs_to: "@ada"\nmail_name: forge\nsystem: tex\nharness: pi\n---\n# Forge\n';
  const deps = { readNote: async () => ({ opened: { text, noteId: "n1" } }), findCard: async () => ({ path: CARD, home: "bots", mine: true }) };
  const at = (on) => ({ ...settingsStore(on), actor: { name: "@ada" } });
  assert.equal((await ownBotCard(at(true), session, "forge", deps)).card?.off, undefined);
  assert.deepEqual(await texBotCard(at(false), session, "forge", deps), { why: "paused" });
});

test("the runner starts nothing and mails no alert while it is off, and ends the grant it was given", async () => {
  const ended = [];
  const deps = {
    controlPlane: { botRunGrant: async () => ({ grant: { accessToken: "cat_" + "a".repeat(64), grantId: "g1", expiresAt: 1 } }), botRunEnd: async () => (ended.push(1), { status: "ended" }) },
    resolve: async () => ({ workspaceId: "workspace1", flags: ["bots.runner"] }),
    openStore: async () => ({}),
    attach: () => {},
    findCard: async () => ({ path: CARD, props: { runs_on: "cloudflare", harness: "claude-code", paused: "true" }, name: "Forge", owner: "@ada", mine: true, off: true }),
    callTool: async () => assert.fail("no mail"),
  };
  const ask = (path, more) => serveRunnerGate(new Request(`https://gate${path}`, { method: "POST", body: JSON.stringify({ workspaceId: "workspace1", bot: "forge", owner: "@ada", botName: "Forge", ...more }) }), { CONTEXT_BOT_RUNNER: "on", PUBLIC_ORIGIN: "https://mcp.example.invalid" }, deps);
  assert.deepEqual(await (await ask("/runner/start", { spentUsd: 0, raisedUsd: 0, inject: true })).json(), { skip: "off" });
  assert.deepEqual(await (await ask("/runner/alert", { why: Object.keys(ALERT_WHYS)[0] })).json(), { skip: "off" });
  assert.equal(ended.length, 2);
});
