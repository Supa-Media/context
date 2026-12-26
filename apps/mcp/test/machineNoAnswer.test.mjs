/**
 * Work sent to a computer that never says it took it (`src/workspaceStore/acceptWait.js`): a laptop asleep keeps its
 * socket, so nothing else notices. The first tests run the bots' queue on a clock of their own; the last ones run the
 * real workspace object and its real alarm. Fake values throughout.
 *
 * Sabotage record (each applied alone, the tests named by it observed failing, reverted): a late accept not answered; the
 * socket left open; a reconnect not counted as taken; a silent run not ended by a stop; no second try at once; an untaken
 * run given a transcript; the alarm not looking.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ACCEPT_WAIT_MS, SOON_MS } from "../src/workspaceStore/acceptWait.js";
import { NEW, running } from "./botOnMachineWorld.mjs";
import { FACTS, keyPair, machineWorld } from "./machineWorld.mjs";
import { WS, objectOf, quiet } from "./texBotsWorld.mjs";

const lookNow = async (w) => {
  await w.sockets.giveUp();
  await w.settle();
};
const cancels = (server) => server.sent.filter((frame) => frame.type === "cancel").map((frame) => frame.runId);

test("a bot's run its computer never took goes to the next one, a minute on, and its grant ends", async () => {
  const { w, server, assign } = await running({ flags: ["bots.own-computers", "bots.grant-per-run"] });
  const spare = await w.connect(await w.add("mch_spare", "user_nora"));
  w.clock.at += ACCEPT_WAIT_MS - 1;
  await lookNow(w);
  assert.equal(w.machines.run(assign.runId).state, "assigned");
  assert.equal(w.assigns(spare).length, 0);

  w.clock.at += 1;
  assert.equal(w.sockets.wake(), w.clock.at);
  await lookNow(w);
  assert.equal(w.machines.run(assign.runId).state, "ended");
  assert.deepEqual(cancels(server), [assign.runId], "it reads the stop right behind the work, if it wakes");
  assert.equal(server.closed.code, 4401, "a runner reads this as: connect again");
  const [again] = w.assigns(spare);
  assert.notEqual(again.runId, assign.runId);
  assert.doesNotMatch(again.brief, /cut off/, "nothing was begun, so nothing was cut off");
  assert.equal(w.live.size, 1, "only the new run's grant is left");
  assert.equal(w.calls.saved.length, 0, "no transcript of a run that never was");
  assert.equal(w.computers.status("ledger").computer.id, "mch_spare");
});

test("taken a moment before the minute, it is that computer's and is never given up on", async () => {
  const { w, server, assign } = await running();
  w.clock.at += ACCEPT_WAIT_MS - 1;
  await w.frame(server, { type: "accept", runId: assign.runId });
  w.clock.at += 10 * ACCEPT_WAIT_MS;
  await lookNow(w);
  assert.equal(w.machines.run(assign.runId).state, "running");
  assert.equal(server.closed, null);
  assert.equal(w.sockets.wake(), null);
});

test("ATTACK: a laptop that wakes later can't take the job back, on its old socket or a new one", async () => {
  const { w, machine, server, assign } = await running();
  w.cards.ledger.props.paused = "true"; // nothing new is started for it here
  w.clock.at += ACCEPT_WAIT_MS;
  await lookNow(w);
  await w.frame(server, { type: "accept", runId: assign.runId });
  assert.equal(w.machines.run(assign.runId).state, "ended");
  const back = await w.connect(machine, NEW, [{ runId: assign.runId, alive: true, lastStep: 2 }]);
  assert.deepEqual(back.sent.find((frame) => frame.type === "welcome").keepRuns, []);
  await w.frame(back, { type: "accept", runId: assign.runId });
  assert.deepEqual(cancels(back), [assign.runId], "told to stop, never left to do it");
  await w.frame(back, { type: "result", runId: assign.runId, outcome: "finished", answer: "done twice", wallMs: 1 });
  assert.equal(w.machines.run(assign.runId).result.untaken, true);
});

test("with no other computer allowed the bot waits, and goes when the laptop is back", async () => {
  const { w, machine } = await running();
  w.clock.at += ACCEPT_WAIT_MS;
  await lookNow(w);
  assert.equal(w.row().state, "waiting");
  assert.equal(w.row().reason, "offline");
  const back = await w.connect(machine);
  assert.equal(w.assigns(back).length, 1);
  assert.equal(w.row().state, "running");
});

test("a run the runner names on a new socket was taken, though its accept was lost with the old one", async () => {
  const { w, machine, server, assign } = await running();
  await w.away(server);
  await w.connect(machine, NEW, [{ runId: assign.runId, alive: true, lastStep: 0 }]);
  w.clock.at += ACCEPT_WAIT_MS;
  await lookNow(w);
  assert.equal(w.machines.run(assign.runId).state, "running");
});

test("a run stopped while its computer is silent ends at once, and one just sent is left to its runner", async () => {
  const early = await running();
  early.w.clock.at += SOON_MS - 1;
  await early.w.computers.stop("ledger");
  assert.equal(early.w.machines.run(early.assign.runId).state, "assigned");
  assert.equal(early.server.closed, null);
  // Its runner says nothing after all: the minute ends it, as stopped and not to be done again.
  early.w.clock.at += ACCEPT_WAIT_MS;
  await lookNow(early.w);
  assert.equal(early.w.machines.run(early.assign.runId).result.outcome, "cancelled");
  assert.equal(early.w.row(), null);

  const late = await running();
  late.w.clock.at += SOON_MS;
  await late.w.computers.stop("ledger");
  await late.w.settle();
  assert.equal(late.w.machines.run(late.assign.runId).result.untaken, true);
  assert.equal(late.w.row(), null);
  assert.equal(late.w.calls.ended.length, 1);
  assert.equal(late.w.calls.saved.length, 0);
});

test("another run on the same computer is not ended with it", async () => {
  const w = machineWorld();
  const machine = await w.add();
  w.machines.set(machine.id, { limits: { slots: 2 } });
  const server = await w.connect(machine);
  const first = await w.call("ws.machine.assign", w.assignment(machine.id));
  await w.frame(server, { type: "accept", runId: first.runId });
  w.clock.at += ACCEPT_WAIT_MS;
  const second = await w.call("ws.machine.assign", w.assignment(machine.id, { jobId: "job_2" }));
  assert.equal(second.ok, true, JSON.stringify(second));
  w.clock.at += ACCEPT_WAIT_MS;
  await w.sockets.giveUp();
  assert.equal(w.machines.run(second.runId).state, "ended");
  assert.equal(w.machines.run(first.runId).state, "running");
  const back = await w.connect(machine, { runs: [{ runId: first.runId, alive: true, lastStep: 0 }] });
  assert.deepEqual(back.sent.find((frame) => frame.type === "welcome").keepRuns, [first.runId]);
  const heard = w.events.find((event) => event.runId === second.runId && event.kind === "refused");
  assert.equal(heard.code, "offline");
});

/** The real object with one computer and a helper just sent to it; `ago` moves the start back, as time passing would. */
async function office(t) {
  quiet(t);
  t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true, status: 200 }));
  const sockets = [];
  const space = await objectOf(WS, { sockets });
  const { store, object } = space;
  await space.call("ws.machine.add", { machine: { id: "srv", name: "srv", os: "linux", ownerId: "u_nora", publicKey: (await keyPair()).publicKey, folders: ["/srv/code"], service: true } });
  store.machines.seen("srv", { facts: { ...FACTS, whenRule: true, botRuns: true, turnRuns: true, helperRuns: true, messageAcks: true, runChecks: true } });
  const ws = { tag: "machine", readyState: 1, sent: [], send: (text) => ws.sent.push(JSON.parse(text)), close: () => (ws.readyState = 3), deserializeAttachment: () => ({ machine: true, id: "s_srv" }), serializeAttachment() {} };
  store.sql.exec("INSERT INTO ws_machine_sockets (id, machine, nonce, verified, deadline) VALUES ('s_srv', 'srv', 'n', 1, ?)", Date.now() + 60 * ACCEPT_WAIT_MS);
  sockets.push(ws);
  const start = { machineId: "srv", kind: "helper", jobId: "job_1", part: 1, askerId: "u_nora", tool: "claude", permission: "full", brief: "Fix it.", doneWhen: "", grant: { token: "run-grant-0000000000000000", expiresAt: Date.now() + 900_000, mcpUrl: "https://mcp.example.test/mcp" }, grantHash: "a".repeat(64) };
  const sent = await space.call("ws.machine.assign", start);
  assert.equal(sent.ok, true, JSON.stringify(sent));
  return {
    space, store, object, ws, start, runId: sent.runId,
    run: () => store.machines.run(sent.runId),
    ago(ms) {
      store.sql.exec("UPDATE ws_machine_runs SET row = json_set(row, '$.startedAt', ?) WHERE run = ?", Date.now() - ms, sent.runId);
      store.due.touch("acceptwait");
    },
    say: async (frame) => await object.webSocketMessage(ws, JSON.stringify(frame)),
  };
}

test("the real object: its alarm is set for the minute, leaves a helper alone before it, and takes it back after", async (t) => {
  const o = await office(t);
  const wake = o.store.machineSockets.wake();
  assert.equal(wake, o.run().startedAt + ACCEPT_WAIT_MS);
  assert.ok(o.store.due.next() <= wake);
  o.ago(ACCEPT_WAIT_MS - 5_000);
  await o.object.alarm();
  assert.equal(o.run().state, "assigned");
  o.ago(ACCEPT_WAIT_MS);
  await o.object.alarm();
  assert.deepEqual([o.run().state, o.run().result.refused], ["ended", "offline"]);
  assert.equal(o.store.machineSockets.wake(), null);
  await o.say({ type: "accept", runId: o.runId });
  assert.equal(o.run().state, "ended", "a moment after is too late");
  assert.equal((await o.space.call("ws.machine.assign", o.start)).code, "offline", "the same computer is not asked again until it is back");
});

test("the real object: accepted just before the minute, the alarm changes nothing", async (t) => {
  const o = await office(t);
  o.ago(ACCEPT_WAIT_MS - 1_000);
  await o.say({ type: "accept", runId: o.runId });
  o.ago(ACCEPT_WAIT_MS);
  await o.object.alarm();
  assert.equal(o.run().state, "running");
  assert.equal(o.ws.readyState, 1);
});
