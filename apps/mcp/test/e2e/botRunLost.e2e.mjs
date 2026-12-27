/**
 * End to end: a bot works on somebody's computer, the computer is switched off half way, and the work is done again
 * when it is back (Closer's QA of context#1766, item 5).
 *
 * The real `context-machine` binary, killed outright and started again on the state it left on disk
 * (`botComputer.mjs`).
 *
 * Sabotage record (2026-12-24): `settle` without the redo → "the work is started again" times out.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { botAndComputer, HAVE_BIN, MACHINE, until } from "./botComputer.mjs";

test("a computer switched off during a bot's run: the status says so, and the work is done again when it is back", { skip: !HAVE_BIN && "the runner is not built" }, async (t) => {
  const { w, told, status, start, off, ready, letGo } = await botAndComputer(t);

  start();
  await ready();
  await w.deliver();
  const [first] = await until("the bot to be at work", () => (told().length === 1 && w.machines.run(w.row()?.run)?.state === "running" ? told() : null));
  assert.doesNotMatch(first, /cut off/);
  const lost = w.row().run;
  assert.equal(status().waiting, null);

  await off();
  const gone = await until("the status to say it went away", () => (status().waiting ? status() : null));
  assert.equal(gone.waiting.reason, "wentAway");
  assert.equal(gone.computer.id, MACHINE);
  assert.equal(w.row().run, lost, "nothing is started while it is gone");

  start();
  // Its first status can say "not ready" for up to a minute.
  await until("the work is started again", () => told().length === 2, 80_000);
  assert.ok(told().some((words) => /last run was cut off when its computer went away/.test(words)));
  assert.notEqual(w.row().run, lost);
  assert.equal(w.machines.run(lost).result.outcome, "lost");
  assert.equal(status().waiting, null);

  letGo();
  await until("the bot to be done", () => w.row() === null);
  assert.equal(status().state, "idle");
  assert.equal(status().last.outcome, "finished");
  assert.equal(told().length, 2, "done again once, not for ever");
});
