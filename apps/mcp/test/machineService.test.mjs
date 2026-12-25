/**
 * A computer paired by the runner's own system service, and one that was not
 * (docs/decisions/app-and-console/computers.md, "Paired by the service"). Bots, turns, helpers and logins go to a computer
 * the service paired and to no other. The word is written once, as the computer is paired: no hello, setting or second
 * pairing changes it.
 *
 * Sabotage record (applied, suite run, named test observed failing, reverted):
 *  1. `admit` not asking `pairedByService` → "a bot's run goes only to a computer its service paired".
 *  2. `takesNode` not asking it → "a person's own turn and helper go only there too".
 *  3. `machineOf` taking `service` from a later add → "nothing after the pairing makes a computer one of these".
 *  4. `routes.js` passing `service` on from a sign-in → "only the service's own pairing says so, and it is kept until the claim".
 */
import assert from "node:assert/strict";
import test from "node:test";
import { handleMachines } from "../src/machines/routes.js";
import { opOf } from "../src/texStore/move.js";
import { dedicatedTo } from "../src/workspaceStore/machineRoom.js";
import { serveMachineCall } from "../src/workspaceStore/serveMachines.js";
import { FACTS, keyPair, machineWorld, protocol } from "./machineWorld.mjs";

const NEW = { ...FACTS, whenRule: true, botRuns: true, turnRuns: true, helperRuns: true, messageAcks: true, runChecks: true, loginForwarder: true };
const bot = { ownerId: "user_owner", name: "triage" };
const botAsk = { bot, tool: "claude", folder: "@work" };

async function setup(service) {
  const w = machineWorld({ workspaceId: "ws_a" });
  const server = await w.connect(await w.add("mch_1", { service }), { hello: { facts: NEW } });
  w.machines.set("mch_1", { bots: "mine" });
  return { w, server };
}

test("a bot's run goes only to a computer its service paired", async () => {
  assert.equal((await setup(true)).w.machines.admit("mch_1", botAsk, true), null);
  for (const service of [undefined, false, "true", 1]) {
    const { w } = await setup(service);
    assert.deepEqual(w.machines.admit("mch_1", botAsk, true), { code: "runnerTooOld" }, String(service));
    assert.deepEqual(w.machines.admit("mch_1", { ...botAsk, logins: true, version: "x", environment: "dev" }, true), { code: "needsSecrets" });
    const { machine } = await w.call("ws.machine.get", { id: "mch_1" });
    assert.equal(machine.canBots, false, "the app says its runner needs an update");
  }
});

test("a person's own turn and helper go only there too, and their ordinary jobs still run anywhere", async () => {
  const start = (w, kind) => {
    const { chat: _chat, fromOwner: _from, ...rest } = w.assignment("mch_1", { kind, askerId: "user_owner", runnerJobId: "node_1", attempt: 1, node: "n1", ...(kind === "turn" ? {} : { folder: "@work" }) });
    return w.call("ws.machine.assign", rest);
  };
  for (const kind of ["turn", "helper"]) {
    const { w, server } = await setup(undefined);
    assert.equal((await start(w, kind)).code, "runnerTooOld", kind);
    assert.equal(server.sent.filter(({ type }) => type === "assign").length, 0);
    assert.notEqual((await start((await setup(true)).w, kind)).code, "runnerTooOld", kind);
  }
  const { w } = await setup(undefined);
  assert.equal((await w.call("ws.machine.assign", w.assignment("mch_1"))).ok, true);
});

test("a computer its service did not pair can't be kept for its owner's bots", async () => {
  const { w } = await setup(undefined);
  assert.throws(() => w.machines.set("mch_1", { dedicated: true }), (error) => error.code === "runnerTooOld");
  // A row that says so all the same, as one written before this rule might.
  const [{ row }] = w.sql.exec("SELECT row FROM ws_machines WHERE id = 'mch_1'").toArray();
  const old = { ...JSON.parse(row), dedicated: true, loginEnvironment: "dev" };
  assert.equal(dedicatedTo(old, "user_owner"), false);
  w.sql.exec("UPDATE ws_machines SET row = ? WHERE id = 'mch_1'", JSON.stringify(old));
  assert.deepEqual(w.machines.admit("mch_1", { ...botAsk, dedicated: true }, true), { code: "needsSecrets" });
  const next = w.machines.set("mch_1", { name: "Studio" });
  assert.equal(next.dedicated, undefined);
  assert.equal(next.loginEnvironment, undefined);
});

test("nothing after the pairing makes a computer one of these", async () => {
  const { w } = await setup(undefined);
  const { publicKey } = w.machines.get("mch_1");
  w.machines.add({ id: "mch_1", ownerId: "user_owner", publicKey, service: true });
  assert.throws(() => w.machines.set("mch_1", { service: true }), (error) => error.code === "bad_setting");
  w.machines.seen("mch_1", { facts: { ...NEW, service: true, pairedByService: true }, service: true, status: { ready: true, service: true } });
  assert.equal(w.machines.get("mch_1").service, undefined);
  assert.deepEqual(w.machines.admit("mch_1", botAsk, true), { code: "runnerTooOld" });
  // And one that is stays so.
  const kept = (await setup(true)).w;
  kept.machines.seen("mch_1", { facts: NEW });
  assert.equal(kept.machines.set("mch_1", { name: "Studio" }).service, true);
});

test("only the service's own pairing says so, and it is kept until the claim", async () => {
  const w = machineWorld({ workspaceId: "ws_a" });
  const env = { WORKSPACE_STORE: { idFromName: (name) => name, get: () => ({ fetch: async (request) => await serveMachineCall({ machines: w.machines, machineSockets: w.sockets }, opOf(request), JSON.parse(await request.text())) }) } };
  // Keeps the facts as the control plane does: as text, and nothing else about how it was paired.
  let held = null;
  let next = 0;
  const controlPlane = {
    async texMachinePairStart({ publicKey, name, os, facts, ...rest }) {
      assert.deepEqual(Object.keys(rest), ["code"]);
      held = { publicKey, name, os, facts: JSON.stringify(facts), status: "approved" };
      return { pairingId: "pair_1", expiresAt: 1 };
    },
    texMachinePairRead: async () => ({ ...held, facts: JSON.parse(held.facts) }),
    texMachinePairClaim: async () => ({ machineId: `mch_${(next += 1)}`, ownerId: "user_owner", workspaceId: "ws_a", workspaceHandle: "nora" }),
    texMachineRegister: async () => ({ machineId: `mch_${(next += 1)}`, ownerId: "user_owner", workspaceId: "ws_a", workspaceHandle: "nora" }),
  };
  const post = (path, body, deps = {}) => handleMachines(new Request(`https://mcp.example.test${path}`, { method: "POST", body: JSON.stringify(body) }), env, { path, origin: "https://mcp.example.test" }, { controlPlane, ...deps });
  const pair = async (more) => {
    const keys = await keyPair();
    const started = await post("/machines/pair", { publicKey: keys.publicKey, name: "server", facts: FACTS, ...more });
    if (started.status !== 200) return started.status;
    const { machineId } = await (await post("/machines/pair/poll", { pairingId: "pair_1", signature: await keys.sign(protocol.pairSigningText("pair_1")) })).json();
    return w.machines.get(machineId);
  };
  const byService = await pair({ service: true });
  assert.equal(byService.service, true);
  assert.deepEqual(byService.facts, FACTS, "the word is not left among the facts");
  assert.equal((await pair({})).service, undefined);
  assert.equal(await pair({ service: false }), 400);
  // The name it is held under is nobody's to send.
  assert.equal(await pair({ facts: { ...FACTS, pairedByService: true } }), 400);
  // A computer the app signed in is the app's own runner, whatever it sends.
  const keys = await keyPair();
  const resolveSession = async () => ({ actorUserId: "user_owner", workspaceId: "ws_a", scopes: ["context:read", "context:write"] });
  const registered = await post("/machines/register", { publicKey: keys.publicKey, name: "Mac", facts: FACTS, service: true }, { resolveSession });
  assert.equal(registered.status, 200);
  assert.equal(w.machines.get((await registered.json()).machineId).service, undefined);
});
