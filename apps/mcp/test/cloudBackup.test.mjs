/**
 * Cloudflare as the backup of a bot held to a server (`src/botRunner/cloudBackup.js`; Seyi, 2026-12-27): its messages go
 * to the bot runner's box once the server has said nothing for five minutes, and to nothing but the server before that,
 * after that, or when the card does not say so. The real workspace object and both real gates, with stand-ins for Tex and
 * for the runner. Fake values throughout.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { backupNow } from "../src/botRunner/cloudBackup.js";
import { serveRunnerGate } from "../src/botRunner/gate.js";
import { backupCardOf } from "../src/botRunner/onTex.js";
import { WS } from "./texBotsWorld.mjs";
import { LINES, MINUTE, NOTE, line, office } from "./texOffice.mjs";

const BACKUP = { computer_backup: "cloudflare", billing: "subscription", model: "claude-sonnet-5-5", daily_limit: "10", warm_minutes: "60" };

/** The bot runner: what it was handed, and the state it says. */
function box({ ok = true } = {}) {
  const runner = {
    state: "idle",
    got: [],
    async fetch(url, init) {
      const body = JSON.parse(init.body);
      if (new URL(url).pathname === "/status") return Response.json({ state: runner.state });
      runner.got.push(body);
      return Response.json({ ok });
    },
  };
  return runner;
}

/** That bot, whose server last said something just now. */
async function backed(t, { lines = {}, runner = box(), ...options } = {}) {
  const o = await office(t, { lines: { ...BACKUP, ...lines }, runner, ...options });
  const start = async (body = {}) => {
    const deps = { ...o.w.deps, openKey: async () => ({ billing: "subscription", token: "sk-ant-oat01-" + "b".repeat(40) }), callTool: async () => ({ content: [] }), extraSecrets: async () => [], botSpent: async () => ({ usd: 0, limitUsd: 10 }), standIn: (env, who) => backupNow(env, who, { machines: o.w.deps.machines }) };
    return await (await serveRunnerGate(new Request("https://gate/runner/start", { method: "POST", body: JSON.stringify({ workspaceId: WS, bot: "ledger", owner: "@nora", spentUsd: 0, raisedUsd: 0, inject: true, ...body }) }), o.w.env, deps)).json();
  };
  return { ...o, runner, start, later: (minutes) => t.mock.timers.setTime(Date.now() + minutes * MINUTE) };
}

test("a server silent for five minutes: what waited goes to the box, with no words, and the box starts on the card's own tool", async (t) => {
  const o = await backed(t);
  await o.say(line(1));
  assert.deepEqual([o.runner.got.length, o.waiting()], [0, 1], "a moment's silence is a reconnection");
  assert.equal(o.due(), Date.now() + 5 * MINUTE, "looked at again when the box would answer");
  assert.equal((await o.start()).skip, "on tex");
  o.later(5);
  await o.run();
  assert.deepEqual([o.told.length, o.waiting(), o.due(), o.w.live.size], [0, 0, null, 0]);
  assert.deepEqual(o.runner.got.map(({ bot, owner, item }) => [bot, owner, item.note]), [["ledger", "@nora", NOTE(1)]]);
  assert.ok(!JSON.stringify(o.runner.got).includes("words 1"));
  const { run } = await o.start();
  assert.deepEqual([run?.harness, run?.model, run?.warmMinutes], ["claude-code", "claude-sonnet-5-5", 0], "and it closes when it is done");
  // The next one goes at once, and joins a run going there.
  o.runner.state = "running";
  assert.deepEqual(await o.say(line(2)), { ok: true, status: 200 });
  assert.equal(o.runner.got.length, 2);
});

test("back again, its messages are the server's, and the box starts nothing new but finishes what it has", async (t) => {
  const o = await backed(t);
  o.later(6);
  await o.say(line(1));
  assert.equal(o.runner.got.length, 1);
  const ws = o.plug("srv");
  await o.report(ws);
  assert.equal((await o.start()).skip, "on tex");
  o.runner.state = "running";
  assert.equal((await o.start()).run?.harness, "claude-code", "a run going asks for its credentials again");
  assert.deepEqual(await o.say(line(2)), { ok: false, status: 0 }, "two systems never answer at once");
  o.runner.state = "idle";
  await o.say(line(3));
  assert.deepEqual([o.told.length, o.runner.got.length], [1, 1]);
});

test("a server that keeps its socket and says nothing is away; one that is full is not", async (t) => {
  const o = await backed(t);
  const ws = o.plug("srv");
  await o.report(ws);
  o.later(4);
  await o.say(line(1));
  assert.deepEqual([o.told.length, o.runner.got.length], [1, 0]);
  o.later(2);
  await o.say(line(2));
  assert.deepEqual([o.told.length, o.runner.got.length], [1, 1]);
  await o.report(ws);
  o.store.machines.set("srv", { when: "never" });
  await o.say(line(3));
  assert.deepEqual([o.told.length, o.runner.got.length, o.waiting()], [1, 1, 1], "it is there, so its work waits for it");
});

test("a box that can't be told keeps nothing: the message waits and is offered again", async (t) => {
  const o = await backed(t, { runner: box({ ok: false }) });
  await o.say(line(1));
  o.later(5);
  await o.run();
  assert.deepEqual([o.waiting(), o.told.length], [1, 0]);
  assert.ok(o.due() > Date.now());
});

test("ATTACK: only the card's own word opens the box: without it, for another word or a tool no box starts, the server is waited for", async (t) => {
  for (const lines of [{ computer_backup: null }, { computer_backup: "on" }, { computer_backup: "Cloudflare" }]) {
    const o = await backed(t, { lines });
    o.later(60);
    await o.say(line(1));
    assert.deepEqual([o.runner.got.length, o.told.length, o.waiting()], [0, 0, 1], JSON.stringify(lines));
    assert.equal((await o.start()).skip, "on tex");
  }
  const card = (lines) => backupCardOf({ props: { ...LINES, ...BACKUP, ...lines } });
  assert.equal(card({}).props.runs_on, "cloudflare");
  for (const lines of [{ only_my_computers: "off" }, { system: "runner" }, { harness: "pi" }, { harness: "codex" }]) assert.equal(card(lines), null, JSON.stringify(lines));
});

test("a server nobody can ask about starts no box: the run waits", async (t) => {
  const o = await backed(t);
  o.later(60);
  o.w.deps.machines = async () => null;
  assert.equal((await o.start()).skip, "workspace busy");
});
