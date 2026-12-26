/**
 * A bot on Tex's system held to its person's own computers (`only_my_computers`; SUPA-367), while its computer is off:
 * its mail and wakes wait and are answered once when the computer is back. The real workspace object, its real machine
 * rows and sockets, and the real gate, with a stand-in for Tex (`texBotsWorld.mjs`). Fake values throughout.
 *
 * Sabotage record (2026-12-25, temporary local edits, reverted): skipping the computer check in `giveToTex` fails five of
 * these; dropping `onTex` from `workspaceStore.js` or its use in `routeMachineEvent` fails the first and third; dropping
 * `onlyOwn` from `ws.machine.forBot`, or the check in `computerMoved`, fails the ATTACK. Asking the object whether a
 * computer has a run of the bot without its owner fails every one that is answered (2026-12-26). Skipping `approvedNow`,
 * or `approved` in `workspaceStore.js`, fails the last.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readForLogins } from "../src/botRunner/computerLogins.js";
import { BOT_COMPUTER_OP } from "../src/botRunner/machineRun.js";
import { serveTexBotMessage } from "../src/botRunner/texBots.js";
import { FACTS, keyPair } from "./machineWorld.mjs";
import { WS, cardText, gateway, objectOf, quiet } from "./texBotsWorld.mjs";

const MINUTE = 60 * 1000;
/** Noon in New York. A wait never passes the Eastern day's end, so on the real clock these failed from 11:45 PM ET to midnight. */
const NOON = Date.parse("2026-12-25T17:00:00Z");
const ON = ["bots.own-computers", "bots.turns-on-computers"];
const LINES = { system: "tex", harness: "claude-code", runs_on: "computer", computer: "srv", only_my_computers: "on" };
const NOTE = (n) => `areas/mail/n${n}.md`;
const line = (n, over = {}) => ({ bot: "ledger", note: NOTE(n), from: "@ada", thread: `t_${n}`, text: `words ${n}`, ...over });

/** One such bot, and the computers of its workspace: `plug` connects one, `report` is its minute's word. */
async function office(t, { lines = {}, at = NOON, ...options } = {}) {
  quiet(t);
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["Date"], now: at });
  t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true, status: 200 }));
  const props = { ...LINES, ...lines };
  const sockets = [];
  const w = gateway({ card: { props }, flags: ON, status: async () => ({ state: "idle" }), ...options });
  w.deps.computers = async (_env, id, fields) => await w.objects.get(id).call(BOT_COMPUTER_OP, fields);
  w.deps.machines = async (_env, id, op, fields) => await w.objects.get(id).call(op, fields);
  const TexBotGate = { fetch: async (_url, init) => await serveTexBotMessage(new Request("https://tex-bots/message", init), w.env, w.deps) };
  const space = await objectOf(WS, { lines: props, exports: { TexBotGate }, env: { TEXTING: w.env.TEXTING }, sockets });
  w.objects.set(WS, space);
  const { store, object } = space;
  const add = async (id, ownerId) => {
    const added = await space.call("ws.machine.add", { machine: { id, name: id, os: "linux", ownerId, publicKey: (await keyPair()).publicKey, folders: ["/srv/code"], service: true } });
    assert.equal(added.ok, true, JSON.stringify(added));
    store.machines.set(id, { bots: "mine" });
    store.machines.seen(id, { facts: { ...FACTS, whenRule: true, botRuns: true, runSettings: true, nodeRuns: true } });
  };
  await add("srv", "u_nora");
  return {
    w, space, store, add, told: w.seen.told,
    plug(id) {
      const ws = { tag: "machine", readyState: 1, sent: [], send: (text) => ws.sent.push(text), close: () => (ws.readyState = 3), deserializeAttachment: () => ({ machine: true, id: `s_${id}` }), serializeAttachment() {} };
      store.sql.exec("INSERT INTO ws_machine_sockets (id, machine, nonce, verified, deadline) VALUES (?, ?, 'n', 1, ?)", `s_${id}`, id, Date.now() + 60 * MINUTE);
      sockets.push(ws);
      return ws;
    },
    async report(ws) {
      await object.webSocketMessage(ws, JSON.stringify({ type: "status", ready: true, busy: 0, freeMemoryMb: 8000 }));
      await space.settle();
    },
    say: async (message) => await store.tellTexAgain(message),
    lost: async (acted) => await w.lost({ workspaceId: WS, botId: space.botId, lost: [{ run: w.seen.told.at(-1).grants[0], acted }] }),
    waiting: () => Number(store.sql.exec("SELECT COUNT(*) AS n FROM ws_tex_waiting").toArray()[0].n),
    due: () => store.texBatch.wake(),
    run: async () => await store.texBatch.run(),
    signs: () => (store.sql.exec("SELECT 1 AS made FROM sqlite_master WHERE name = 'ws_tex_given'").toArray().length === 0 ? [] : store.sql.exec("SELECT state FROM ws_tex_given").toArray().map((row) => row.state)),
  };
}

test("with its computer off a bot's mail and wakes wait, and are answered once, as one turn, when it is back", async (t) => {
  const o = await office(t);
  const at = Date.now();
  assert.deepEqual(await o.say(line(1)), { ok: true, status: 200 });
  await o.say({ bot: "ledger", type: "wake" });
  await o.say(line(2, { from: "planner" }));
  assert.deepEqual([o.told.length, o.waiting(), o.w.live.size, o.signs()], [0, 3, 0, []], "Tex is asked for nothing, no grant is left, and nothing is called lost");
  assert.ok(o.due() >= at + 14 * MINUTE && o.due() <= Date.now() + 15 * MINUTE);
  const ws = o.plug("srv");
  await o.report(ws);
  assert.ok(o.due() <= Date.now(), "goes the minute it reports, not at the next look");
  await o.run();
  assert.equal(o.told.length, 1);
  assert.deepEqual([o.told[0].message.note, o.told[0].message.others.map((each) => each.type)], [NOTE(1), ["wake", "mail"]]);
  assert.deepEqual([o.waiting(), o.due()], [0, null]);
  await o.report(ws);
  await o.run();
  assert.equal(o.told.length, 1, "once");
});

test("still off at the next look, it waits on, however often, and is never called lost", async (t) => {
  const o = await office(t);
  await o.say(line(1));
  for (let look = 0; look < 5; look += 1) {
    o.store.sql.exec("UPDATE ws_tex_batches SET due = 1");
    await o.run();
    assert.ok(o.due() > Date.now() + 14 * MINUTE);
  }
  assert.deepEqual([o.told.length, o.waiting(), o.w.live.size, o.signs()], [0, 1, 0, []]);
});

test("just before midnight ET the next look is at the day's end, and it waits on from there", async (t) => {
  const midnight = Date.parse("2026-12-26T05:00:00Z");
  const o = await office(t, { at: midnight - 5 * MINUTE });
  await o.say(line(1));
  assert.equal(o.due(), midnight, "sooner than 15 minutes, never later");
  t.mock.timers.setTime(midnight);
  await o.run();
  assert.equal(o.due(), midnight + 15 * MINUTE);
  assert.deepEqual([o.told.length, o.waiting(), o.signs()], [0, 1, []]);
});

test("a computer that went away as the turn started: the message waits for it, unless the turn may have done something", async (t) => {
  const o = await office(t);
  const ws = o.plug("srv");
  await o.say(line(1));
  assert.equal(o.told.length, 1);
  ws.close();
  assert.equal(await o.lost(false), 200);
  assert.deepEqual([o.told.length, o.waiting(), o.signs()], [1, 1, ["again"]]);
  assert.equal(await o.lost(false), 200);
  assert.equal(o.waiting(), 1, "reported twice, kept once");
  ws.readyState = 1;
  await o.report(ws);
  await o.run();
  assert.deepEqual([o.told.length, o.told[1].message.note, o.waiting()], [2, NOTE(1), 0]);
  ws.close();
  assert.equal(await o.lost(true), 200);
  assert.deepEqual([o.told.length, o.waiting(), o.signs().at(-1)], [2, 0, "lost"], "never twice");
});

test("an object that slept meanwhile still knows whose computer the bot waits for", async (t) => {
  const o = await office(t);
  await o.say(line(1));
  const { texBatchHere } = await import("../src/workspaceStore/texBatch.js");
  o.store.texBatch = texBatchHere(o.store, { tell: o.store.tellTexAgain, arm: () => {} });
  o.plug("srv");
  o.store.texBatch.computerMoved();
  await o.run();
  assert.equal(o.told.length, 1);
});

test("ATTACK: a colleague's computer, connected or named, neither takes the bot nor ends its wait", async (t) => {
  for (const computer of ["any", "ada"]) {
    const o = await office(t, { lines: { computer } });
    await o.add("ada", "u_ada");
    const theirs = o.plug("ada");
    o.store.machines.set("ada", { bots: "workspace" });
    await o.say(line(1));
    await o.report(theirs);
    assert.ok(o.due() > Date.now() + 14 * MINUTE, computer);
    assert.deepEqual([o.told.length, o.waiting()], [0, 1], computer);
  }
});

test("a bot that may use our own models too is not held, and a computer nobody can ask about loses nothing", async (t) => {
  const free = await office(t, { lines: { only_my_computers: "off" } });
  await free.say(line(1));
  assert.deepEqual([free.told.length, free.waiting()], [1, 0], "Tex answers it, as before");
  const o = await office(t);
  o.w.deps.machines = async () => { throw new Error("busy"); };
  assert.equal((await o.say(line(1))).ok, false, "said as not taken, so it is told again");
  assert.deepEqual([o.told.length, o.w.live.size], [0, 0]);
});

test("a computer that reports does not end another wait early", async (t) => {
  const o = await office(t);
  const ws = o.plug("srv");
  await o.say(line(1, { from: "planner" }));
  const due = o.due();
  assert.ok(due > Date.now());
  await o.report(ws);
  assert.equal(o.due(), due);
});

test("a bot whose logins its person has not approved for that computer waits, untold, until they press Approve", async (t) => {
  const o = await office(t, { flags: [...ON, "bots.dedicated-computers", "bots.computer-logins"] });
  o.store.machines.set("srv", { dedicated: true });
  let text = cardText(LINES);
  const readNote = async () => ({ opened: { text, noteId: o.space.botId } });
  o.w.deps.readNote = readNote;
  const approve = async () => {
    const { version, parts } = await readForLogins(o.w.current, { store: {}, session: { scope: "team" }, env: o.w.env, readNote });
    assert.equal((await o.space.call("ws.machine.logins", { act: "approve", ownerId: "u_nora", bot: "ledger", version, parts })).ok, true);
    assert.equal((await o.space.call(BOT_COMPUTER_OP, { action: "approved", bot: "ledger", owner: "@nora" })).ok, true);
  };
  const ws = o.plug("srv");
  await o.say(line(1));
  assert.deepEqual([o.told.length, o.waiting(), o.w.live.size], [0, 1, 0]);
  await o.report(ws);
  assert.ok(o.due() > Date.now() + 14 * MINUTE, "the computer's minute word does not ask again");
  await approve();
  assert.ok(o.due() <= Date.now(), "Approve lets it go at once");
  await o.run();
  assert.deepEqual([o.told.length, o.waiting()], [1, 0]);
  text = `${text}\nA line somebody added.\n`;
  await o.say(line(2));
  assert.deepEqual([o.told.length, o.waiting()], [1, 1], "a changed card needs a new yes");
  o.w.deps.readNote = async () => { throw new Error("busy"); };
  assert.equal((await o.say(line(3))).ok, false, "one that can't be read is told again later");
  assert.equal(o.told.length, 1);
});
