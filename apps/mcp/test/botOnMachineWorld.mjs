/**
 * The fixture world of `botOnMachine.test.mjs`: the workspace object's real machine rows, sockets and validator over an
 * in-memory SQLite, a fake runner that records every frame it is sent, and a fake control plane. Fake values throughout.
 */
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { viaRunner } from "../src/botRunner/deliver.js";
import { botComputers, routeMachineEvent } from "../src/botRunner/machineRun.js";
import { endComputerGrant, finishComputerRun, startComputerRun } from "../src/botRunner/machineRunGate.js";
import { noteSavers } from "../src/workspaceStore/noteSavers.js";
import { commentPings } from "../src/workspaceStore/commentPings.js";
import { workspaceMachines } from "../src/workspaceStore/machines.js";
import { MACHINE_HEADER, machineSockets } from "../src/workspaceStore/machineSockets.js";
import { serveMachineCall } from "../src/workspaceStore/serveMachines.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { FACTS, fakeSocket, keyPair, protocol } from "./machineWorld.mjs";

export const WS = "ws_team";
export const TOKEN = "cat_" + "a".repeat(64);
export const SECRET = "sk-live-" + "9".repeat(40);
export const MAIL_TEXT = "the payroll file is wrong, call me";
export const NEW = { ...FACTS, whenRule: true, botRuns: true, runSettings: true };
export const COMPUTER = { runs_on: "computer", harness: "claude-code", billing: "subscription", belongs_to: "@nora", holder: "Ledger" };
export const ENV = { WORKSPACE_STORE: {}, PUBLIC_ORIGIN: "https://mcp.example.invalid" };
export const MINUTE = 60_000;

function sqlite() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*(SELECT|PRAGMA)/i.test(query)) return { toArray: () => statement.all(...binds) };
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
}

/** One workspace object's machine side and its bots' queue, with the gate's outside world faked. */
export function world({ cards: given = {}, users = { nora: "user_nora", ade: "user_ade" }, environmentNote = null, members = new Set(Object.values(users)), vault = [], vaultThrows = false, env = ENV, botsOn = () => true, flags = [], deps = {}, etagNow = undefined, clock = { at: 1_793_770_000_000 }, pair = () => [fakeSocket(), fakeSocket()], upgraded = (client) => ({ status: 101, webSocket: client }) } = {}) {
  const now = () => clock.at;
  const sql = sqlite();
  const accepted = [];
  const tex = [];
  const live = new Set();
  const calls = { minted: [], ended: [], saved: [], bound: [], retold: [], armed: 0 };
  const cards = { ledger: { path: "bots/nora/ledger/about.md", slug: "ledger", ownerFolder: "nora", props: { ...COMPUTER } }, ...given };
  const state = { acceptWebSocket: (ws) => accepted.push(ws), getWebSockets: () => accepted.filter((ws) => ws.readyState === 1) };
  const savers = noteSavers(sql, now, etagNow);
  const machines = workspaceMachines(sql, { now, savers, isMember: (id) => members.has(id) });
  const pending = [];
  let computers = null;
  const sockets = machineSockets(state, sql, machines, {
    now,
    pair,
    upgraded,
    notify: (event) => routeMachineEvent(event, { machines, computers, tex: (forTex) => void tex.push(forTex) }),
  });
  // Who a name is, as the real object keeps it: with an `@`, or it reads as a bot's (Billy, 2026-12-26).
  const pings = commentPings(durableSqlite().sql);
  for (const [handle, userId] of Object.entries(users)) assert.ok(pings.learn(`@${handle}`, userId), handle);
  const store = { machines, machineSockets: sockets, savers, commentPings: pings };
  // The gate's dependencies: the control plane mints a grant only for a known handle, and the session is that person's.
  const gate = {
    now,
    controlPlane: {
      botRunGrant: async (workspaceId, { owner, bot, long }) => {
        const handle = owner.replace(/^@/, "");
        if (!users[handle]) return null;
        calls.minted.push({ workspaceId, owner, bot, ...(long === true ? { long } : {}) });
        // As the control plane keeps them: one a run.
        const accessToken = `${TOKEN}${handle}.${calls.minted.length}`;
        live.add(createHash("sha256").update(accessToken).digest("hex"));
        return { grant: { accessToken, workspaceId, expiresAt: clock.at + (long === true ? 120 : 60) * MINUTE, userId: users[handle] } };
      },
      botRunEnd: async (workspaceId, where) => {
        calls.ended.push({ workspaceId, ...where });
        if (where.grants) for (const each of where.grants) live.delete(each);
        else live.clear();
        return { status: "ended" };
      },
    },
    resolve: async (token) => ({ workspaceId: WS, actorUserId: users[token.slice(TOKEN.length).split(".")[0]], scope: "team", flags }),
    openStore: async (session) => ({ userId: session.actorUserId }),
    attach: (opened, session) => {
      opened.actor = { userId: session.actorUserId, workspaceId: WS, name: null };
    },
    findCard: async (opened, bot) => {
      const card = cards[bot];
      if (!card) return null;
      const owner = String(card.props.belongs_to ?? "").replace(/^@/, "");
      return { path: card.path, props: card.props, name: card.props.holder ?? bot, owner, mine: users[owner] === opened.userId, home: "bots" };
    },
    bind: async (_store, what) => {
      calls.bound.push(what);
      return { ok: true };
    },
    callTool: async (params) => {
      calls.saved.push(params.arguments.args);
      return { content: [] };
    },
    readNote: async (_store, _scope, path) => {
      const card = Object.values(cards).find((each) => each.path === path);
      if (card) return { opened: { text: `---\n${Object.entries(card.props).filter(([, value]) => value !== null && value !== undefined).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join("\n")}\n---\nKeeps the books.\n`, noteId: path.replace(/[^a-z0-9]/gi, "-") }, content: [] };
      return environmentNote === null ? { isError: true } : { opened: { text: environmentNote, noteId: "environment" }, content: [] };
    },
    listVault: async () => {
      if (vaultThrows) throw new Error("vault unavailable");
      return vault;
    },
  };
  computers = botComputers(sql, {
    now,
    ...deps,
    machines,
    sockets,
    cardOf: (bot) => cards[bot] ?? null,
    workspaceId: () => WS,
    start: (ask, place, steps) => startComputerRun(env, ask, place, { ...gate, ...steps }),
    finish: (done) => finishComputerRun(env, done, gate),
    endGrant: (where) => endComputerGrant(env, where, gate),
    retell: (message) => void calls.retold.push(message),
    botsOn,
    arm: () => void (calls.armed += 1),
    later: (work) => void pending.push(work),
  });
  const w = {
    clock,
    savers,
    sql,
    machines,
    sockets,
    computers,
    cards,
    calls,
    tex,
    gate,
    live,
    /** Everything the queue started in the background, run to its end. */
    async settle() {
      while (pending.length > 0) await pending.shift();
    },
    async add(id, ownerId, settings = {}, held = null) {
      const keys = held ?? (await keyPair());
      await serveMachineCall(store, "ws.machine.add", { machine: { id, name: `${id} name`, os: "linux", ownerId, publicKey: keys.publicKey, folders: ["/srv/code"], service: true } });
      machines.set(id, { bots: "mine", ...settings });
      return { id, keys };
    },
    async connect(machine, facts = NEW, runs = []) {
      const response = sockets.accept({ headers: new Headers({ [MACHINE_HEADER]: JSON.stringify({ machineId: machine.id, workspaceId: WS }) }) });
      assert.equal(response.status, 101);
      const server = accepted[accepted.length - 1];
      const signature = await machine.keys.sign(protocol.helloSigningText(machine.id, server.sent[0].nonce));
      await sockets.message(server, JSON.stringify({ type: "hello", protocol: 1, machineId: machine.id, signature, runner: "0.2.0", facts, slots: protocol.slotCounts(facts.memoryMb, facts.cores), runs }));
      await w.settle();
      return server;
    },
    /** The computer goes away: its socket is gone, and nothing says why. */
    async away(server) {
      server.readyState = 3;
      await w.settle();
    },
    async frame(server, message) {
      await sockets.message(server, JSON.stringify(message));
      await w.settle();
    },
    /** An item as the workspace object hands it over: through `viaRunner`, with the mail's own words on it. */
    async deliver(message = {}, env = ENV) {
      const answer = await viaRunner(env, WS, { bot: "ledger", note: "bots/nora/ledger/mail/nora.md", from: "@nora", text: MAIL_TEXT, ...message }, (bot) => cards[bot] ?? null, "team", computers);
      await w.settle();
      return answer;
    },
    assigns: (server) => server.sent.filter((frame) => frame.type === "assign"),
    row: (bot = "ledger") => computers.rows().find((row) => row.bot === bot) ?? null,
  };
  return w;
}

export async function running(options) {
  const w = world(options);
  const machine = await w.add("mch_nora", "user_nora");
  const server = await w.connect(machine);
  await w.deliver();
  const [assign] = w.assigns(server);
  return { w, machine, server, assign };
}
