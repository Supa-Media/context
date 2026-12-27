/**
 * A workspace object with one bot on Tex's system held to its person's computers, those computers' rows and sockets, and
 * the real gate, with a stand-in for Tex: for `texAwayComputer.test.mjs` and `cloudBackup.test.mjs`. Fake values throughout.
 */
import assert from "node:assert/strict";
import { BOT_COMPUTER_OP } from "../src/botRunner/machineRun.js";
import { serveTexBotMessage } from "../src/botRunner/texBots.js";
import { FACTS, keyPair } from "./machineWorld.mjs";
import { WS, cardText, gateway, objectOf, quiet } from "./texBotsWorld.mjs";

export const MINUTE = 60 * 1000;
/** Noon in New York. A wait never passes the Eastern day's end, so on the real clock these failed from 11:45 PM ET to midnight. */
export const NOON = Date.parse("2026-12-25T17:00:00Z");
export const LINES = { system: "tex", harness: "claude-code", runs_on: "computer", computer: "srv", only_my_computers: "on" };
export const NOTE = (n) => `areas/mail/n${n}.md`;
export const line = (n, over = {}) => ({ bot: "ledger", note: NOTE(n), from: "@ada", thread: `t_${n}`, text: `words ${n}`, ...over });

/** One such bot, and the computers of its workspace: `plug` connects one, `report` is its minute's word. */
export async function office(t, { lines = {}, at = NOON, runner = null, ...options } = {}) {
  quiet(t);
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["Date"], now: at });
  t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true, status: 200 }));
  const props = { ...LINES, ...lines };
  const sockets = [];
  const w = gateway({ card: { props }, flags: [], status: async () => ({ state: "idle" }), ...options });
  w.deps.computers = async (_env, id, fields) => await w.objects.get(id).call(BOT_COMPUTER_OP, fields);
  w.deps.readNote = async () => ({ opened: { text: cardText(props), noteId: "card" } });
  w.deps.machines = async (_env, id, op, fields) => await w.objects.get(id).call(op, fields);
  // The bot runner, for a bot whose card may be answered there.
  if (runner !== null) w.env.BOT_RUNNER = runner;
  const TexBotGate = { fetch: async (_url, init) => await serveTexBotMessage(new Request("https://tex-bots/message", init), w.env, w.deps) };
  const space = await objectOf(WS, { lines: props, exports: { TexBotGate }, env: { TEXTING: w.env.TEXTING, ...(runner === null ? {} : { BOT_RUNNER: runner, CONTEXT_BOT_RUNNER: "on" }) }, sockets });
  w.objects.set(WS, space);
  const { store, object } = space;
  const add = async (id, ownerId) => {
    const added = await space.call("ws.machine.add", { machine: { id, name: id, os: "linux", ownerId, publicKey: (await keyPair()).publicKey, folders: ["/srv/code"], service: true } });
    assert.equal(added.ok, true, JSON.stringify(added));
    store.machines.set(id, { bots: "mine" });
    store.machines.seen(id, { facts: { ...FACTS, whenRule: true, botRuns: true, runSettings: true, nodeRuns: true, turnRuns: true, helperRuns: true, messageAcks: true, runChecks: true } });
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
