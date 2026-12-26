/**
 * End to end: a bot's work reaches a laptop that has just gone to sleep. After a minute it is taken back, and when the
 * laptop wakes it does the work once (docs/decisions/app-and-console/computers.md, "A computer that does not answer").
 *
 * The real `context-machine` binary, stopped where it stands with its socket open (SIGSTOP), which is what the other end
 * of a sleeping laptop sees, and let go on (SIGCONT). The minute is a real one.
 *
 * Sabotage record (2026-12-25): the object never looking for unanswered runs → "the work to be taken back" times out.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { ACCEPT_WAIT_MS } from "../../src/workspaceStore/acceptWait.js";
import { botAndComputer, HAVE_BIN, MACHINE, until } from "./botComputer.mjs";

test("a laptop asleep when a bot's work reaches it: the work is taken back after a minute, and done once when it wakes", { skip: !HAVE_BIN && "the runner is not built" }, async (t) => {
  const { w, told, status, start, ready, sleep, wake, letGo } = await botAndComputer(t);
  start();
  await ready();

  sleep();
  const sentAt = Date.now();
  await w.deliver();
  const lost = await until("the work to be sent", () => w.row()?.run);
  assert.equal(w.sockets.online(MACHINE), true, "asleep, it still reads as connected");
  assert.equal(w.machines.run(lost).state, "assigned");

  await until("the work to be taken back", () => w.machines.run(lost).state === "ended", ACCEPT_WAIT_MS + 10_000);
  assert.ok(Date.now() - sentAt >= ACCEPT_WAIT_MS - 1000, "not before the minute");
  assert.equal(w.machines.run(lost).result.untaken, true);
  assert.equal(w.sockets.online(MACHINE), false, "nobody sends it more");
  await until("the bot to wait", () => status().state === "waiting" || status().waiting);
  assert.equal(told().length, 0);
  assert.equal(w.live.size, 0, "its grant is over");

  wake();
  // It reads the old work and the stop behind it, connects again, and is given the work anew.
  await until("the bot to be at work on the laptop", () => w.row()?.run && w.row().run !== lost && w.machines.run(w.row().run)?.state === "running", 90_000);
  const again = w.row().run;
  letGo();
  await until("the bot to be done", () => w.row() === null);
  assert.equal(status().last.outcome, "finished");
  assert.equal(w.machines.run(again).result.outcome, "finished");
  assert.equal(w.machines.run(lost).result.untaken, true, "what it says of the old work changes nothing");
  assert.equal(w.calls.saved.length, 1, "one transcript: the work was done once");
});
