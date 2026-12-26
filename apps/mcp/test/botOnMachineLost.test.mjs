/**
 * A bot's run whose computer goes away while it works (Closer's QA of context#1766, item 5): what its status says
 * meanwhile, and that the work is done again when the run is lost, with care and not for ever.
 *
 * Sabotage record (each applied alone, the tests named by it observed failing, reverted): no redo; no `REDO_MAX`; a
 * stopped run done again; the status saying nothing of a computer that is gone; no end at the deadline; the next run
 * not told it was cut off.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { botComputers, REDO_MAX } from "../src/botRunner/machineRun.js";
import { MINUTE, running, TOKEN } from "./botOnMachineWorld.mjs";

const CUT = /last run was cut off when its computer went away/;

test("while its computer is gone a run is not called running there, and it is again if the computer still has it", async () => {
  const { w, machine, server, assign } = await running();
  assert.equal(w.computers.status("ledger").waiting, null);
  const seen = w.clock.at;
  await w.away(server);
  w.clock.at += 2 * MINUTE;
  const gone = w.computers.status("ledger");
  // Still a run to stop, and still that computer's; what changed is that nobody can say it is working.
  assert.equal(gone.state, "running");
  assert.equal(gone.computer.id, "mch_nora");
  assert.deepEqual(gone.waiting, { since: seen, reason: "wentAway", long: false });
  // The alarm leaves it: the network may only have dropped, and the runner carries on by itself.
  await w.computers.run();
  assert.equal(w.row().state, "running");

  const back = await w.connect(machine, undefined, [{ runId: assign.runId, alive: true, lastStep: 0 }]);
  assert.equal(w.computers.status("ledger").waiting, null);
  assert.equal(w.assigns(back).length, 0, "the same run goes on");
  await w.frame(back, { type: "result", runId: assign.runId, outcome: "finished", answer: "done", wallMs: 1000 });
  assert.equal(w.row(), null);
  assert.equal(w.calls.minted.length, 2, "one for the run, one for its transcript: no second run");
});

test("a computer whose power went, its socket still open, is not called working either", async () => {
  const { w, server } = await running();
  w.clock.at += 2 * MINUTE;
  assert.equal(w.computers.status("ledger").waiting, null);
  w.clock.at += 2 * MINUTE;
  assert.equal(w.computers.status("ledger").waiting.reason, "wentAway");
  // It was only slow to say so: its next report puts it right.
  await w.frame(server, { type: "status", ready: true, busy: 1, freeMemoryMb: 4000 });
  assert.equal(w.computers.status("ledger").waiting, null);
});

test("a run the computer comes back without is done again, told it was cut off, on a grant of its own", async () => {
  const { w, machine, server, assign } = await running();
  await w.away(server);
  w.clock.at += 3 * MINUTE;
  const back = await w.connect(machine);
  const [again, ...rest] = w.assigns(back);
  assert.ok(again, "the work was started again with nothing else to wake the bot");
  assert.deepEqual(rest, []);
  assert.notEqual(again.runId, assign.runId);
  assert.doesNotMatch(assign.brief, CUT);
  assert.match(again.brief, CUT);
  assert.match(again.brief, /Never do the same thing twice/);
  assert.match(again.brief, /bots\/nora\/ledger\/mail\/nora\.md/, "it is told what the lost one was for");
  assert.ok(again.grant.token.startsWith(TOKEN));
  // The lost run's transcript was written, and its grant ended, before the next began.
  assert.equal(w.calls.saved.length, 1);
  assert.equal(w.computers.status("ledger").last.outcome, "lost");
  assert.equal(w.computers.status("ledger").waiting, null);
  await w.frame(back, { type: "result", runId: again.runId, outcome: "finished", answer: "", wallMs: 1000 });
  assert.equal(w.row(), null, "once done it is not done again");
});

test("the next run after one that was done again is not told it was cut off", async () => {
  const { w, machine, server } = await running();
  await w.away(server);
  const back = await w.connect(machine);
  await w.deliver();
  await w.frame(back, { type: "result", runId: w.assigns(back)[0].runId, outcome: "finished", answer: "", wallMs: 1000 });
  assert.equal(w.assigns(back).length, 2);
  assert.doesNotMatch(w.assigns(back)[1].brief, CUT);
});

test("a run that keeps taking its computer down is given up on, and a person's next line still starts one", async () => {
  const { w, machine, server } = await running();
  let on = server;
  for (let redo = 1; redo <= REDO_MAX; redo += 1) {
    await w.away(on);
    on = await w.connect(machine);
    assert.equal(w.assigns(on).length, 1, `done again, ${redo}`);
  }
  await w.away(on);
  on = await w.connect(machine);
  assert.equal(w.assigns(on).length, 0);
  assert.equal(w.row(), null);
  await w.deliver();
  assert.equal(w.assigns(on).length, 1);
  assert.doesNotMatch(w.assigns(on)[0].brief, CUT);
});

test("a run its person stopped is not done again, even when the computer goes before it answers", async () => {
  const { w, machine, server } = await running();
  await w.computers.serve({ action: "stop", bot: "ledger", owner: "@nora" });
  assert.equal(server.sent.at(-1).type, "cancel");
  await w.away(server);
  const back = await w.connect(machine);
  assert.equal(w.assigns(back).length, 0);
  assert.equal(w.row(), null);

  // Stopped while the computer is already gone: it ends here.
  const other = await running();
  await other.w.away(other.server);
  await other.w.computers.serve({ action: "stop", bot: "ledger", owner: "@nora" });
  await other.w.settle();
  assert.equal(other.w.row(), null);
  assert.equal(other.w.assigns(await other.w.connect(other.machine)).length, 0);
});

test("a computer that never comes back holds its run only to the deadline, then the work goes where the card allows", async () => {
  const { w, server, assign } = await running();
  const spare = await w.add("mch_spare", "user_nora");
  await w.away(server);
  await w.connect(spare);
  await w.computers.run();
  assert.equal(w.calls.minted.length, 1, "never in two places: the first may still be at it");
  w.clock.at = assign.deadline + 1;
  const other = await w.connect(spare);
  assert.equal(w.assigns(other).length, 0);
  await w.computers.run();
  await w.settle();
  assert.equal(w.machines.run(assign.runId).state, "ended");
  const [again] = w.assigns(other);
  assert.match(again.brief, CUT);
  assert.equal(w.computers.status("ledger").computer.id, "mch_spare");
});

test("lost work is not done again for a card that was paused or left computers meanwhile", async () => {
  const paused = await running();
  await paused.w.away(paused.server);
  paused.w.cards.ledger.props.paused = "true";
  assert.equal(paused.w.assigns(await paused.w.connect(paused.machine)).length, 0);
  assert.equal(paused.w.row().reason, "paused");

  const left = await running();
  await left.w.away(left.server);
  left.w.cards.ledger.props.runs_on = "cloudflare";
  assert.equal(left.w.assigns(await left.w.connect(left.machine)).length, 0);
  assert.equal(left.w.row(), null);
  assert.equal(left.w.calls.retold.length, 1, "told the way its card now says");
});

test("a table made before runs were done again gains the column, once", async () => {
  const { w } = await running();
  w.sql.exec("ALTER TABLE ws_bot_computer DROP COLUMN cut");
  const deps = { machines: w.machines, sockets: w.sockets, cardOf: () => null, workspaceId: () => "ws" };
  botComputers(w.sql, deps);
  botComputers(w.sql, deps);
  assert.equal(w.row().cut, 0);
});
