/** Nora's and Kim's computers and Nora's bots, for the tests of a bot's own starts there (`src/machines/botHelpers.js`). Fake values. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readForLogins } from "../src/botRunner/computerLogins.js";
import { sha256Hex } from "../src/controlPlane.js";
import { handleMachineJob } from "../src/machines/jobRoutes.js";
import { opOf } from "../src/texStore/move.js";
import { readNoteForGateway } from "../src/tools/dispatch.js";
import { serveMachineCall } from "../src/workspaceStore/serveMachines.js";
import { FACTS, machineWorld } from "./machineWorld.mjs";
import { ANYONE, card, KIM, NORA, runOf, sessionOf, world, WS } from "./texBotWorld.mjs";

export const ORIGIN = "https://mcp.example.test";
export const NODE_FACTS = { ...FACTS, whenRule: true, botRuns: true, turnRuns: true, helperRuns: true, messageAcks: true, runChecks: true };
export const NO_RUN = `run_${"0".repeat(24)}`;
export const onComputer = (lines = {}) => card({ runs_on: "computer", ...lines });
export const bot = (name = "ledger", over = {}) => runOf(name, { workspaces: ANYONE, ...over });
export const texts = (over = {}) => sessionOf({ workspaces: ANYONE, ...over });

/** Nora's Mac, lent to her own bots, and Kim's, lent to nobody unless `kim` says otherwise. */
/** What Nora is asked to approve for one of her bots, and her yes to it: a computer kept for them takes none without. */
export const wordsOf = async (s, name) => await readForLogins({ path: `bots/nora/${name}/about.md` }, { store: s.notesWorld.as(bot(name)), session: bot(name), env: s.env, readNote: readNoteForGateway });
export async function approve(s, ...names) {
  for (const name of names) assert.equal(s.w.machines.logins.approve(NORA, name, (await wordsOf(s, name)).version), true);
  return s;
}

export async function setup({ notes = {}, mac = { bots: "mine" }, kim = {}, facts = NODE_FACTS, given = null, sql = {}, objectFacts } = {}) {
  const notesWorld = await world({ notes: { "bots/nora/ledger/about.md": onComputer(), "bots/nora/scout/about.md": onComputer({ name: "scout", holder: "Scout" }), "bots/kim/money/about.md": onComputer({ owner: "kim", name: "money", holder: "Money" }), ...notes } });
  const w = machineWorld({ workspaceId: WS });
  const servers = {};
  for (const [id, ownerId, patch] of [["mac_nora", NORA, mac], ["mac_kim", KIM, kim]]) {
    servers[id] = await w.connect(await w.add(id, { ownerId }), { hello: { facts } });
    if (Object.keys(patch).length > 0) assert.equal((await w.call("ws.machine.set", { id, by: ownerId, patch })).ok, true);
  }
  const ops = [];
  const noted = []; // Each start of a bot's own turn, as the object notes it (`workspaceStore/texGiven.js`).
  const env = {
    WORKSPACE_STORE: {
      idFromName: (name) => name,
      get: () => ({
        fetch: async (request) => {
          ops.push(opOf(request));
          if (given !== null && opOf(request) === "ws.machine.given") return Response.json(given);
          return await serveMachineCall({ machines: w.machines, machineSockets: w.sockets, sql, facts: objectFacts, rows: { home: () => "object", byPath: (path) => ({ noteId: `id of ${path}` }) }, areaRoutines: { bots: { cardOfMail: (mail) => (mail === "" ? null : { path: `bots/${mail}/about.md` }) } }, texGiven: { turnStart: (...said) => noted.push(said) } }, opOf(request), JSON.parse(await request.text()));
        },
      }),
    },
    APP_ORIGIN: "https://app.example.test",
  };
  const live = new Map();
  const calls = [];
  const controlPlane = {
    endAnswers: null,
    /** What the minted grant resolves to, over the bot's own run. */
    minted: {},
    /** What the control plane says of the grant, over the usual. */
    grantSays: {},
    async botRunGrant(workspaceId, body) {
      const accessToken = `cat_helper_${live.size + 1}_0000000000000000`;
      calls.push(["grant", workspaceId, body]);
      live.set(await sha256Hex(accessToken), { accessToken, bot: body.bot, helper: body.helper === true });
      return { grant: { accessToken, grantId: "g", expiresAt: w.clock.at + 60 * 60_000, ...this.grantSays } };
    },
    async botRunEnd(workspaceId, body) {
      calls.push(["end", workspaceId, body]);
      if (this.endAnswers !== null) return this.endAnswers;
      const had = body.grants.filter((hash) => live.delete(hash)).length;
      return { status: had > 0 ? "ended" : "none" };
    },
    async texMachineRunGrant() {
      calls.push(["person grant"]);
      return null;
    },
    async texMachineRunRevoke(runId) {
      calls.push(["person end", runId]);
      return { revoked: 0 };
    },
  };
  const bound = [];
  const deps = {
    openStore: async () => notesWorld.store,
    resolve: async (accessToken) => {
      const grant = [...live.values()].find((each) => each.accessToken === accessToken);
      const run = bot(grant.bot, { accessToken });
      return { ...run, ...(grant.helper ? { actorClientId: `${run.actorClientId}.helper` } : {}), ...controlPlane.minted };
    },
    attach: () => {},
    bind: async (_store, as) => (bound.push(as), { ok: true }),
    listVault: async () => [],
    wait: async () => {},
  };
  const asked = async (path, body, who = bot(), handle = who.actorUserId === KIM ? "@kim" : "@nora") =>
    await handleMachineJob(new Request(`${ORIGIN}/agent/machine/${path}`, { method: "POST", body: JSON.stringify(body) }), env, who, { path: `/agent/machine/${path}`, controlPlane, origin: ORIGIN, store: notesWorld.as(who, handle), now: () => w.clock.at, deps });
  const ask = async (...args) => await (await asked(...args)).json();
  const helper = (fields = {}) => ({ workspaceId: WS, machineId: "mac_nora", kind: "helper", jobId: "thread_1", part: 1, tool: "claude", permission: "full", brief: "Count the receipts.", ...fields });
  const sent = (id = "mac_nora") => servers[id].sent.filter((frame) => ["assign", "message", "interrupt", "cancel", "checkRun"].includes(frame.type));
  /** The runner answers each message as it comes. */
  const answering = (id = "mac_nora") => {
    const server = servers[id];
    const send = server.send;
    server.send = function (raw) {
      send.call(server, raw);
      const frame = JSON.parse(raw);
      if (frame.ack === true) queueMicrotask(() => void w.frame(server, { type: "delivered", runId: frame.runId, messageId: frame.messageId, state: "written" }));
      if (frame.type === "checkRun") queueMicrotask(() => void w.frame(server, { type: "runState", runId: frame.runId, askId: frame.askId, state: "running", idleMs: 1200 }));
    };
  };
  return { w, env, servers, notesWorld, controlPlane, deps, calls, live, bound, ops, noted, ask, asked, helper, sent, answering };
}

export const turnBot = (name = "ledger", over = {}) => bot(name, over);
export const START = { name: "start_thread", description: "Start a thread.", inputSchema: { type: "object", properties: {}, additionalProperties: false } };
export const turnOf = (fields = {}) => ({ workspaceId: WS, machineId: "any", kind: "turn", turnId: "bot_0123456789abcdef", attempt: 1, tool: "claude", permission: "full", system: "Who you are.", brief: "Ana asks for the total.", workTools: [START], ...fields });
